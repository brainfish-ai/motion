//! Proposes scene edits: fallback chain, budget caps, a bounded multi-step tool loop and
//! verify-and-retry.

use crate::assets::{self, AssetPipeline};
use crate::control::TurnControl;
use crate::events::TurnEvent;
use crate::loop_guard::{self, LoopGuard, Verdict};
use crate::memory::{self, History};
use crate::notes::{Notes, WriteMode};
use crate::preview;
use crate::provider::{
    ChatRequest, ChatResponse, DeltaSink, HttpProvider, ImageAttachment, Message, ProviderError,
    ToolResult,
};
use crate::retry::{self, Meter};
use crate::routing::{
    ImageResults, LedgerConfig, ModelRef, RenderPreview, Role, RoleConfig, Routing, ToolMode,
    ViewPreset,
};
use crate::secrets::{self, SecretStore};
use crate::skills::Library as SkillLibrary;
use crate::snapshot;
use crate::svg_gen;
use crate::tooling::{self, Parsed, SideCall};
use crate::vectorize;
use async_trait::async_trait;
use serde_json::{Value, json};
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use studio_cmd::verify::VerifyReport;
use studio_cmd::{
    AssetStatus, AssetStep, Command, PreviewShot, PreviewViewer, Studio, Thinking, Turn, TurnMemory,
};
use studio_db::{Document, SceneStore};

/// What the vision reviewer may judge is held to what a still picture can show.
fn review_system(limits: &RenderPreview) -> String {
    format!(
        "\
You review rendered frames of a 3D studio scene or motion film against the request. The picture is \
one frame, or a contact sheet whose panels read left to right, top to bottom. Judge only what the \
picture shows. Never infer motion, timing or anything that happens between panels.
Check that the request is met; that there is no purple, blue-to-purple or rainbow gradient, neon \
glow, blurred orb or gradient text unless the request asks for it; that text meant to be read has a \
cap height of at least {}% of the panel's short side and is not clipped; and that lit 3D surfaces \
do not look flat or like uniform plastic.
For several panels also check that the first panel is not empty. Only for panels the caption places \
on either side of a cut, check that neither is a blank white or black frame unless the request asks \
for one, and that positions, colour and screen direction carry across the cut.
Reply exactly PASS when there is no P0 or P1 finding. Otherwise list findings, most severe first, \
one short line each: severity | frame | where | problem | exact fix. Severity is P0 (blocker), P1 \
(should fix) or P2 (polish). Never give a score.",
        limits.min_text_percent
    )
}

const CUT_OFF_RETRY: &str = "Your reply was cut off at the output token limit before any edit. \
                             Keep your reasoning short and send a smaller first batch of edits now; \
                             you can continue in later steps.";

const CONTINUE: &str = "Now apply any scene edits the request still needs. If it is complete, \
                        reply with a short summary and no tool calls.";

const STOPPED: &str = "you stopped the turn";

const ASK_OR_ASSUME: &str = "If something is missing, choose a sensible default and say what you \
                             assumed, or end your reply with the one question you need answered.";

fn asks_a_question(said: &str) -> bool {
    said.trim_end_matches(|c: char| c.is_whitespace() || ")]\"'*_`".contains(c))
        .ends_with(['?', '\u{ff1f}'])
}

fn steer_message(steer: &String) -> Message {
    Message::user(format!("While you were working, the user added: {steer}"))
}

/// Why a reply that reached the output limit produced nothing, and what would fix it.
fn cut_off_message(mode: ToolMode, sent: u32, configured: u32) -> String {
    let missing = match mode {
        ToolMode::NativeJson => "calling a tool",
        ToolMode::XmlFallback | ToolMode::CodePatchOnly => "proposing an edit",
    };
    let fix = if sent < configured {
        format!(
            "The turn budget lowered the limit from {configured}; raise the turn budget, or ask \
             for a smaller change."
        )
    } else {
        "Raise `max_tokens` for this role in the model routing, or ask for a smaller change."
            .to_string()
    };
    format!(
        "the model reached its {sent} output token limit before {missing} (reasoning counts \
         toward that limit). {fix}"
    )
}

/// The frame and size a renderer draws.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FrameSpec {
    pub frame: u32,
    pub width: u32,
    pub height: u32,
}

/// Draws the scene a turn has built so far, for the model to look at.
#[async_trait]
pub trait FrameRenderer: Send + Sync {
    /// A still of `document` as a `data:image/...;base64,` URL.
    async fn render(&self, document: Document, spec: FrameSpec) -> Option<String>;
}

/// What a still should show.
#[derive(Debug, Clone, Copy)]
pub struct Shot {
    /// Unset means the middle of the timeline.
    pub frame: Option<u32>,
    /// Unset means the scene camera.
    pub view: Option<ViewPreset>,
    pub width: u32,
    pub height: u32,
}

/// How long the scene's timeline is and whether anything on it moves.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Span {
    /// The last frame of the timeline.
    pub last: u32,
    pub fps: u32,
    pub animated: bool,
    /// The first frame of every shot after the first.
    pub cuts: Vec<u32>,
}

/// What the agent may see and try. It cannot change the scene; only the
/// project notes are written through it.
#[async_trait]
pub trait TurnHost: Send + Sync {
    fn main_script(&self) -> (String, String);
    fn scene_summary(&self) -> String;
    /// Counts, ids and framing, for when the full snapshot does not fit.
    fn compact_summary(&self) -> String {
        self.scene_summary()
    }
    /// Details of parts of the scene, with `commands` applied.
    fn inspect(&self, _commands: &[Command], _query: &Value, _max_chars: usize) -> String {
        "Inspection is not available.".into()
    }
    /// Differs whenever the scene with `commands` applied differs.
    fn fingerprint(&self, _commands: &[Command]) -> Option<String> {
        None
    }
    /// Applies the commands to a throwaway copy and runs the scene checks.
    fn preview(&self, commands: &[Command]) -> Result<VerifyReport, String>;
    /// Called for every billed response, including ones that end in an error.
    fn charge(&self, _usd: f64) {}
    /// Earlier turns of this conversation: the last `keep` in full, the rest
    /// summarised.
    fn history(&self, _keep: usize, _prompt: &str, _config: &LedgerConfig) -> History {
        History::default()
    }
    /// Reported over estimated prompt tokens on the previous turn.
    fn token_ratio(&self) -> Option<f64> {
        None
    }
    /// What the session had already spent before this turn.
    fn session_spent(&self) -> f64 {
        0.0
    }
    /// How the caller cancels or steers this turn.
    fn control(&self) -> TurnControl {
        TurnControl::default()
    }
    /// The open project's folder, where its own skills live.
    fn project_dir(&self) -> Option<&Path> {
        None
    }
    /// The project's notes, when it can keep any.
    fn notes(&self) -> Option<&Notes> {
        None
    }
    /// Whether anything here can draw frames.
    fn can_render(&self) -> bool {
        false
    }
    /// The timeline with `commands` applied, when it can be known.
    fn span(&self, _commands: &[Command]) -> Option<Span> {
        None
    }
    /// A rendered still with `commands` applied, and the frame it shows.
    async fn render(&self, _commands: &[Command], _shot: Shot) -> Result<(String, u32), String> {
        Err("Nothing here can draw the scene.".into())
    }
}

/// A detached copy of the project used while a model is thinking.
pub struct SceneHost {
    scripts: (String, String),
    selection: Option<String>,
    assets: Vec<String>,
    turns: Vec<Turn>,
    fork: SceneStore,
    session_spent: f64,
    renderer: Option<Arc<dyn FrameRenderer>>,
    control: TurnControl,
    notes: Option<Notes>,
    project: Option<PathBuf>,
    spent: Mutex<f64>,
}

impl SceneHost {
    pub fn new(studio: &Studio) -> Self {
        let store = studio.store().clone();
        let main = store.settings.main_script.clone();
        let source = store.script(&main).unwrap_or_default().to_string();
        Self {
            scripts: (main, source),
            selection: studio.selection().map(str::to_string),
            assets: Vec::new(),
            turns: Vec::new(),
            fork: store,
            session_spent: 0.0,
            renderer: None,
            control: TurnControl::default(),
            notes: None,
            project: None,
            spent: Mutex::new(0.0),
        }
    }

    /// Includes the earlier turns of `thread` on the current branch.
    pub fn with_thread(mut self, studio: &Studio, thread: &str) -> Self {
        self.turns = studio
            .turns()
            .iter()
            .filter(|t| t.thread == thread && t.branch == studio.branch())
            .cloned()
            .collect();
        self
    }

    /// The image files already under the project's `assets/` folder.
    pub fn with_assets(mut self, assets: Vec<String>) -> Self {
        self.assets = assets;
        self
    }

    pub fn with_session_spent(mut self, usd: f64) -> Self {
        self.session_spent = usd;
        self
    }

    pub fn with_renderer(mut self, renderer: Arc<dyn FrameRenderer>) -> Self {
        self.renderer = Some(renderer);
        self
    }

    pub fn with_control(mut self, control: TurnControl) -> Self {
        self.control = control;
        self
    }

    /// Reads the project's own skills from `dir`.
    pub fn with_project(mut self, dir: PathBuf) -> Self {
        self.project = Some(dir);
        self
    }

    pub fn with_notes(mut self, notes: Notes) -> Self {
        self.notes = Some(notes);
        self
    }

    pub fn spent(&self) -> f64 {
        *self.spent.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn forked(&self, commands: &[Command]) -> Option<SceneStore> {
        studio_cmd::engine::fork(&self.fork, commands).ok()
    }
}

#[async_trait]
impl TurnHost for SceneHost {
    fn main_script(&self) -> (String, String) {
        self.scripts.clone()
    }

    fn scene_summary(&self) -> String {
        snapshot::scene(&self.fork, self.selection.as_deref(), &self.assets)
    }

    fn compact_summary(&self) -> String {
        snapshot::compact_scene(&self.fork, self.selection.as_deref(), &self.assets)
    }

    fn inspect(&self, commands: &[Command], query: &Value, max_chars: usize) -> String {
        let store = self.forked(commands);
        let store = store.as_ref().unwrap_or(&self.fork);
        snapshot::inspect(store, &self.assets, query, max_chars)
    }

    fn fingerprint(&self, commands: &[Command]) -> Option<String> {
        self.forked(commands).map(|store| store.hash())
    }

    fn preview(&self, commands: &[Command]) -> Result<VerifyReport, String> {
        studio_cmd::engine::preview(&self.fork, commands).map_err(|e| e.to_string())
    }

    fn charge(&self, usd: f64) {
        *self.spent.lock().unwrap_or_else(|e| e.into_inner()) += usd;
    }

    fn history(&self, keep: usize, prompt: &str, config: &LedgerConfig) -> History {
        memory::view(&self.turns, &self.fork, keep, prompt, config)
    }

    fn token_ratio(&self) -> Option<f64> {
        self.turns.last().and_then(|t| t.memory.token_ratio)
    }

    fn session_spent(&self) -> f64 {
        self.session_spent
    }

    fn control(&self) -> TurnControl {
        self.control.clone()
    }

    fn project_dir(&self) -> Option<&Path> {
        self.project.as_deref()
    }

    fn notes(&self) -> Option<&Notes> {
        self.notes.as_ref()
    }

    fn can_render(&self) -> bool {
        self.renderer.is_some()
    }

    fn span(&self, commands: &[Command]) -> Option<Span> {
        let document = self.forked(commands)?.to_document();
        let animated = !document.timeline.tracks.is_empty()
            || !document.shots.is_empty()
            || document.objects.iter().any(|o| {
                o.text
                    .as_ref()
                    .is_some_and(|t| t.animate_in.is_some() || t.dynamic.is_some())
            });
        // `frames` is a count, and drawing that index wraps round to the opening.
        let last = document.timeline.frames.saturating_sub(1);
        let mut seconds = 0.0;
        let mut cuts: Vec<u32> = document
            .shots
            .iter()
            .map(|shot| {
                seconds += shot.duration;
                (seconds * f64::from(document.timeline.fps)).round() as u32
            })
            .filter(|cut| (1..=last).contains(cut))
            .collect();
        cuts.dedup();
        Some(Span {
            last,
            fps: document.timeline.fps,
            animated,
            cuts,
        })
    }

    async fn render(&self, commands: &[Command], shot: Shot) -> Result<(String, u32), String> {
        let renderer = self
            .renderer
            .as_ref()
            .ok_or("Nothing here can draw the scene.")?;
        let mut document = self
            .forked(commands)
            .ok_or("The edits could not be applied.")?
            .to_document();
        if !preview::drawable(&document) {
            return Err(
                "This sample is a pre-made picture with no 3D geometry, so there is nothing to \
                 render."
                    .into(),
            );
        }
        if let Some(view) = shot.view {
            document = preview::framed(document, &view);
        }
        let last = document.timeline.frames.saturating_sub(1);
        let frame = shot.frame.unwrap_or(last / 2).min(last);
        let spec = FrameSpec {
            frame,
            width: shot.width,
            height: shot.height,
        };
        let image = renderer
            .render(document, spec)
            .await
            .ok_or("The frame could not be rendered.")?;
        Ok((image, frame))
    }
}

#[derive(Debug, Clone)]
pub struct Proposal {
    pub commands: Vec<Command>,
    pub reply: String,
    pub title: Option<String>,
    pub target: ModelRef,
    /// Chat, review and image spend together.
    pub cost_usd: f64,
    pub attempts: u32,
    pub assets: Vec<AssetStep>,
    pub memory: TurnMemory,
    pub thinking: Option<Thinking>,
    pub previews: Vec<PreviewShot>,
    /// Why nothing looked at the scene as these edits leave it.
    pub unreviewed: Option<String>,
    /// Project skills whose text the turn read.
    pub project_skills: Vec<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum AgentError {
    /// No model could be used. The caller may fall back to local rules.
    #[error("no model is available: {0}")]
    Unavailable(String),
    /// The active provider has no usable key. The caller may fall back as above.
    #[error("{0}")]
    NotConnected(String),
    #[error("turn budget of ${0:.2} would be exceeded")]
    Budget(f64),
    #[error("{0}")]
    Failed(String),
}

const IMAGE_CHARS: usize = 4000;

/// A rough count: four characters to a token, and a flat charge per image.
fn estimate_tokens(request: &ChatRequest) -> u64 {
    let messages: usize = request
        .messages
        .iter()
        .map(|m| {
            let calls: usize = m
                .tool_calls
                .iter()
                .map(|c| c.name.len() + c.arguments.to_string().len())
                .sum();
            let results: usize = m
                .tool_results
                .iter()
                .map(|r| r.content.len() + r.images.len() * IMAGE_CHARS)
                .sum();
            let native = m.native.as_ref().map_or(0, |n| n.to_string().len());
            m.content.len() + m.images.len() * IMAGE_CHARS + calls + results + native
        })
        .sum();
    let tools: usize = request
        .tools
        .iter()
        .map(|t| t.name.len() + t.description.len() + t.schema.to_string().len())
        .sum();
    ((request.system.len() + messages + tools) / 4) as u64
}

fn truncated(text: &str, limit: usize) -> String {
    match text.char_indices().nth(limit) {
        Some((at, _)) => format!("{}…", &text[..at]),
        None => text.to_string(),
    }
}

/// The model's reply as sent back to it. Wire formats reject an empty turn.
fn replay(response: &ChatResponse) -> Message {
    let mut message = Message::replay(response);
    if message.content.is_empty() && message.tool_calls.is_empty() {
        message.content = "(no reply)".into();
    }
    message
}

/// Spend limits of one turn.
struct Budget {
    role_cap: f64,
    turn_cap: f64,
    session_left: f64,
    asset_cap: f64,
    svg_cap: f64,
    chat: f64,
    assets: f64,
    svg: f64,
}

impl Budget {
    fn total(&self) -> f64 {
        self.chat + self.assets + self.svg
    }

    /// What a chat request may still cost.
    fn remaining(&self) -> f64 {
        (self.role_cap - self.chat)
            .min(self.turn_cap - self.total())
            .min(self.session_left - self.total())
    }

    fn allows(&self, projected: f64) -> bool {
        self.chat + projected <= self.role_cap
            && self.total() + projected <= self.turn_cap
            && self.total() + projected <= self.session_left
    }

    fn for_asset(&self) -> f64 {
        (self.asset_cap - self.assets)
            .min(self.turn_cap - self.total())
            .min(self.session_left - self.total())
    }

    fn for_svg(&self) -> f64 {
        (self.svg_cap - self.svg)
            .min(self.turn_cap - self.total())
            .min(self.session_left - self.total())
            .max(0.0)
    }
}

/// What a reply costs, with cache writes carrying their premium.
fn price_of(routing: &Routing, target: &ModelRef, response: &ChatResponse) -> f64 {
    let premium = (routing.harness.cache_write_premium - 1.0).max(0.0);
    let input = response.input_tokens + (response.cache_write_tokens as f64 * premium) as u64;
    routing.cost(target, input, response.output_tokens)
}

struct ChatMeter<'a> {
    routing: &'a Routing,
    target: &'a ModelRef,
    budget: &'a mut Budget,
    host: &'a dyn TurnHost,
    input: u64,
}

impl Meter for ChatMeter<'_> {
    fn charge(&mut self, response: &ChatResponse) {
        let cost = price_of(self.routing, self.target, response);
        self.budget.chat += cost;
        self.host.charge(cost);
    }

    fn affords(&self, request: &ChatRequest) -> bool {
        let projected = self
            .routing
            .cost(self.target, self.input, u64::from(request.max_tokens));
        self.budget.allows(projected)
    }
}

/// The review is charged beside the images, outside the role's own cap.
struct ReviewMeter<'a> {
    routing: &'a Routing,
    target: &'a ModelRef,
    budget: &'a mut Budget,
    host: &'a dyn TurnHost,
    /// Tokens of the picture beyond the flat charge of one image.
    extra: u64,
}

impl Meter for ReviewMeter<'_> {
    fn charge(&mut self, response: &ChatResponse) {
        let cost = price_of(self.routing, self.target, response);
        self.budget.assets += cost;
        self.host.charge(cost);
    }

    fn affords(&self, request: &ChatRequest) -> bool {
        let projected = self.routing.cost(
            self.target,
            estimate_tokens(request) + self.extra,
            u64::from(request.max_tokens),
        );
        self.budget.total() + projected <= self.budget.turn_cap
    }
}

fn keyed_client(
    routing: &Routing,
    secrets: &dyn SecretStore,
    target: &ModelRef,
) -> Result<Result<(HttpProvider, String), String>, AgentError> {
    let Some(provider) = routing.provider(&target.provider) else {
        return Ok(Err(format!("{}: unknown provider", target.provider)));
    };
    let key = if provider.needs_key {
        match secrets.get(&secrets::account(provider)) {
            Ok(Some(key)) => Some(key),
            Ok(None) => return Ok(Err(format!("{}: no API key", provider.label))),
            Err(e) => return Ok(Err(format!("{}: {e}", provider.label))),
        }
    } else {
        None
    };
    let client = HttpProvider::new(provider, key).map_err(|e| AgentError::Failed(e.to_string()))?;
    Ok(Ok((client, provider.label.clone())))
}

/// The clients of the vision reviewer chain that have a key.
fn reviewers(
    routing: &Routing,
    secrets: &dyn SecretStore,
) -> Vec<(RoleConfig, ModelRef, HttpProvider)> {
    let Some(config) = routing
        .role_config(Role::VisionReviewer)
        .filter(|c| !c.model.is_empty())
    else {
        return Vec::new();
    };
    routing
        .chain(Role::VisionReviewer)
        .into_iter()
        .filter(|target| routing.reads_images(&target.model))
        .filter_map(|target| {
            let (client, _) = keyed_client(routing, secrets, &target).ok()?.ok()?;
            Some((config.clone(), target, client))
        })
        .collect()
}

/// A picture larger than a single preview, such as a contact sheet, costs more to read.
fn extra_image_tokens(limits: &RenderPreview, image: &preview::Capped) -> u64 {
    let single = f64::from(limits.width) * f64::from(limits.height);
    let scale = (f64::from(image.width) * f64::from(image.height) / single).max(1.0);
    ((scale - 1.0) * (IMAGE_CHARS / 4) as f64).round() as u64
}

/// Whether the reviewer's reply opens with the word PASS and reports no finding.
fn is_pass(said: &str) -> bool {
    let upper = said.to_ascii_uppercase();
    let words: Vec<&str> = upper
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect();
    words.first() == Some(&"PASS")
        && !said.contains('|')
        // "No P0 or P1" reports nothing; a severity named any other way is a finding.
        && words.windows(2).all(|pair| {
            !matches!(pair[1], "P0" | "P1") || matches!(pair[0], "NO" | "OR" | "P0")
        })
}

/// What the vision reviewer makes of a picture: no fixes for a pass, or the reason
/// no review happened.
async fn judge(
    routing: &Routing,
    reviewers: &[(RoleConfig, ModelRef, HttpProvider)],
    host: &dyn TurnHost,
    image: &preview::Capped,
    caption: Option<&str>,
    prompt: &str,
    budget: &mut Budget,
) -> Result<Option<String>, &'static str> {
    if reviewers.is_empty() {
        return Err("no vision reviewer is connected");
    }
    let control = host.control();
    let extra = extra_image_tokens(&routing.render_preview, image);
    let mut ask = format!("The request: {prompt}");
    if let Some(caption) = caption {
        ask.push('\n');
        ask.push_str(caption);
    }
    for (config, target, client) in reviewers {
        let mut message = Message::user(ask.clone());
        message.images.push(image.url.clone());
        let mut request = ChatRequest {
            system: review_system(&routing.render_preview),
            messages: vec![message],
            model: target.model.clone(),
            temperature: routing.temperature(&target.model, config.temperature),
            max_tokens: config.max_tokens,
            effort: routing.effort(&target.model, &config.effort),
            hide_thinking: true,
            ..ChatRequest::default()
        };
        let projected = routing.cost(
            target,
            estimate_tokens(&request) + extra,
            u64::from(config.max_tokens),
        );
        if projected > config.turn_budget_usd || budget.total() + projected > budget.turn_cap {
            return Err("the vision review did not fit the budget");
        }
        let mut meter = ReviewMeter {
            routing,
            target,
            budget,
            host,
            extra,
        };
        let outcome = retry::complete(
            client,
            &mut request,
            &routing.harness.retry,
            control.token(),
            &|_| {},
            &mut meter,
        )
        .await;
        match outcome {
            Err(_) => return Err("the vision review was stopped or over budget"),
            Ok(Ok(response)) => {
                let said = response.text.trim();
                // Silence is not a verdict.
                if said.is_empty() {
                    continue;
                }
                let passed = is_pass(said);
                let limit = routing.render_preview.max_review_chars as usize;
                return Ok((!passed).then(|| truncated(said, limit)));
            }
            Ok(Err(_)) => {}
        }
    }
    Err("the vision reviewer did not answer")
}

/// The frames the review gate draws: both ends, both sides of as many cuts as fit
/// on one sheet, then even samples.
fn review_frames(limits: &RenderPreview, span: &Span) -> Vec<u32> {
    let mut frames = BTreeSet::from([0, span.last]);
    for &cut in &span.cuts {
        if frames.len() + 2 > limits.max_sheet_frames as usize {
            break;
        }
        frames.extend([cut - 1, cut]);
    }
    for frame in preview::sample_frames(span.last, limits.review_frames) {
        if frames.len() >= limits.review_frames as usize {
            break;
        }
        frames.insert(frame);
    }
    frames.into_iter().collect()
}

/// Whether a preview shows enough of the scene to stand in for its review.
fn covers(limits: &RenderPreview, span: Option<&Span>, shot: &PreviewShot) -> bool {
    let Some(span) = span.filter(|s| s.animated) else {
        return true;
    };
    let (Some(first), Some(last)) = (shot.frames.first(), shot.frames.last()) else {
        return false;
    };
    let needed = limits.inspect_min_frames.min(span.last.saturating_add(1));
    shot.frames.len() >= needed as usize
        && f64::from(last - first) >= limits.inspect_min_spread * f64::from(span.last)
}

/// Asks the vision reviewer about the turn's edits: the fixes it wants, none for a
/// pass, or why it could not look.
async fn review(
    routing: &Routing,
    secrets: &dyn SecretStore,
    host: &dyn TurnHost,
    commands: &[Command],
    prompt: &str,
    budget: &mut Budget,
) -> Result<Option<String>, &'static str> {
    let reviewers = reviewers(routing, secrets);
    if reviewers.is_empty() {
        return Err("no vision reviewer is connected");
    }
    let limits = &routing.render_preview;
    let shot = Shot {
        frame: None,
        view: None,
        width: limits.width,
        height: limits.height,
    };
    // Motion cannot be judged from one still, so an animated scene is shown as a sheet.
    let span = host.span(commands).filter(|s| s.animated);
    let frames = span
        .as_ref()
        .map_or_else(Vec::new, |s| review_frames(limits, s));
    let control = host.control();
    let (image, caption) = tokio::select! {
        () = control.token().cancelled() => return Err("the turn was stopped"),
        drawn = async {
            match &span {
                Some(span) if frames.len() > 1 => {
                    let (image, drawn) = sheet(routing, host, commands, shot, &frames).await?;
                    Ok((image, Some(sheet_caption(span, &drawn))))
                }
                _ => Ok::<_, String>((host.render(commands, shot).await?.0, None)),
            }
        } => drawn.map_err(|_| "the scene could not be rendered")?,
    };
    let image = shrink(image, routing)
        .await
        .ok_or("the rendered frame could not be encoded")?;
    judge(
        routing,
        &reviewers,
        host,
        &image,
        caption.as_deref(),
        prompt,
        budget,
    )
    .await
}

/// Renders `frames` side by side and reports the frames actually drawn.
async fn sheet(
    routing: &Routing,
    host: &dyn TurnHost,
    commands: &[Command],
    shot: Shot,
    frames: &[u32],
) -> Result<(String, Vec<u32>), String> {
    let limits = &routing.render_preview;
    let width = (limits.max_edge / preview::sheet_columns(frames.len()))
        .min(shot.width)
        .max(limits.min_edge);
    let height = u64::from(width) * u64::from(shot.height) / u64::from(shot.width.max(1));
    let tile = Shot {
        width,
        height: u32::try_from(height)
            .unwrap_or(u32::MAX)
            .max(limits.min_edge),
        ..shot
    };
    let mut images = Vec::with_capacity(frames.len());
    let mut drawn = Vec::with_capacity(frames.len());
    for &frame in frames {
        let still = Shot {
            frame: Some(frame),
            ..tile
        };
        let (image, at) = host.render(commands, still).await?;
        images.push(image);
        drawn.push(at);
    }
    let image = tokio::task::spawn_blocking(move || preview::contact_sheet(&images))
        .await
        .map_err(|e| e.to_string())??;
    Ok((image, drawn))
}

/// Tells the reviewer which moment each panel shows.
fn sheet_caption(span: &Span, frames: &[u32]) -> String {
    let fps = f64::from(span.fps.max(1));
    let panels: Vec<String> = frames
        .iter()
        .map(|f| format!("frame {f} ({:.2} s)", f64::from(*f) / fps))
        .collect();
    let cuts: String = span
        .cuts
        .iter()
        .filter(|&&cut| frames.contains(&(cut - 1)) && frames.contains(&cut))
        .map(|cut| format!(" Frames {} and {cut} are on either side of a cut.", cut - 1))
        .collect();
    format!(
        "The image is a contact sheet of an animation that ends at frame {} ({:.2} s). Panels in \
         reading order: {}.{cuts}",
        span.last,
        f64::from(span.last) / fps,
        panels.join(", ")
    )
}

/// The frame within the caps for pictures sent to a model.
async fn shrink(image: String, routing: &Routing) -> Option<preview::Capped> {
    let limits = &routing.render_preview;
    let (edge, bytes, quality) = (limits.max_edge, limits.max_bytes, limits.jpeg_quality);
    tokio::task::spawn_blocking(move || preview::cap(&image, edge, bytes, quality).ok())
        .await
        .ok()
        .flatten()
}

/// The frame a `render_preview` call asks for, with the name of its view.
fn shot_for(routing: &Routing, arguments: &Value) -> Result<(Shot, String), String> {
    let limits = &routing.render_preview;
    let view = arguments["view"]
        .as_str()
        .filter(|v| !v.is_empty())
        .unwrap_or(preview::SCENE_CAMERA);
    let preset = if view == preview::SCENE_CAMERA {
        None
    } else {
        Some(*limits.views.get(view).ok_or_else(|| {
            let known: Vec<&str> = limits.views.keys().map(String::as_str).collect();
            format!(
                "unknown view `{view}`; use camera or one of {}",
                known.join(", ")
            )
        })?)
    };
    let number = |key: &str| {
        let value = &arguments[key];
        value
            .as_u64()
            .or_else(|| value.as_str()?.trim().parse().ok())
            .map(|n| u32::try_from(n).unwrap_or(u32::MAX))
    };
    let clamp = |v: u32| v.clamp(limits.min_edge, limits.max_edge);
    let shape = |edge: u32, by: u32, per: u32| {
        u32::try_from(u64::from(edge) * u64::from(by) / u64::from(per.max(1))).unwrap_or(u32::MAX)
    };
    let (width, height) = match (number("width"), number("height")) {
        (Some(w), Some(h)) => (w, h),
        (Some(w), None) => (w, shape(clamp(w), limits.height, limits.width)),
        (None, Some(h)) => (shape(clamp(h), limits.width, limits.height), h),
        (None, None) => (limits.width, limits.height),
    };
    let shot = Shot {
        frame: number("frame"),
        view: preset,
        width: clamp(width),
        height: clamp(height),
    };
    Ok((shot, view.to_string()))
}

/// The frames a `render_preview` call asks to see side by side.
fn sheet_frames(routing: &Routing, arguments: &Value) -> Result<Vec<u32>, String> {
    let list = match &arguments["frames"] {
        Value::Null => return Ok(Vec::new()),
        Value::Array(list) => list,
        _ => return Err("`frames` must be a list of frame numbers".into()),
    };
    let limit = routing.render_preview.max_sheet_frames;
    if list.len() > limit as usize {
        return Err(format!("at most {limit} frames on one contact sheet"));
    }
    list.iter()
        .map(|value| {
            value
                .as_u64()
                .or_else(|| value.as_str()?.trim().parse().ok())
                .map(|n| u32::try_from(n).unwrap_or(u32::MAX))
                .ok_or_else(|| "`frames` must be a list of frame numbers".to_string())
        })
        .collect()
}

/// A captured frame as the model and the chat see it.
struct Captured {
    image: preview::Capped,
    shot: PreviewShot,
}

async fn capture(
    routing: &Routing,
    host: &dyn TurnHost,
    commands: &[Command],
    arguments: &Value,
) -> Result<Captured, String> {
    let (mut shot, view) = shot_for(routing, arguments)?;
    let mut asked = sheet_frames(routing, arguments)?;
    // Clamped before deduplication, so frames past the end count once.
    if let Some(span) = host.span(commands) {
        asked.iter_mut().for_each(|f| *f = (*f).min(span.last));
    }
    asked.sort_unstable();
    asked.dedup();
    let (raw, frame, frames) = if asked.len() > 1 {
        let (image, drawn) = sheet(routing, host, commands, shot, &asked).await?;
        (image, drawn[0], drawn)
    } else {
        shot.frame = asked.first().copied().or(shot.frame);
        let (image, frame) = host.render(commands, shot).await?;
        (image, frame, Vec::new())
    };
    let limits = &routing.render_preview;
    let (edge, bytes, quality) = (
        limits.thumbnail_edge,
        limits.thumbnail_max_bytes,
        limits.jpeg_quality,
    );
    let small = raw.clone();
    let thumbnail = tokio::task::spawn_blocking(move || preview::cap(&small, edge, bytes, quality))
        .await
        .ok()
        .and_then(Result::ok)
        .map(|c| c.url);
    let image = shrink(raw, routing)
        .await
        .ok_or("The rendered frame could not be encoded.")?;
    let shot = PreviewShot {
        frame,
        frames,
        view,
        width: image.width,
        height: image.height,
        thumbnail,
        viewer: None,
    };
    Ok(Captured { image, shot })
}

fn preview_label(shot: &PreviewShot) -> String {
    let what = if shot.frames.is_empty() {
        format!("Preview of frame {}", shot.frame)
    } else {
        let frames: Vec<String> = shot.frames.iter().map(u32::to_string).collect();
        format!(
            "Contact sheet of frames {} (left to right, top to bottom)",
            frames.join(", ")
        )
    };
    format!("{what}, {} view, {}x{}", shot.view, shot.width, shot.height)
}

/// The reasoning a turn streamed, and how long it took, kept within its cap.
struct Reasoning {
    max_chars: usize,
    text: String,
    ms: u64,
    step: u32,
    /// Text length and time before the current step, which a resend drops.
    mark: (usize, u64),
    step_started: Instant,
    open: Option<Instant>,
}

impl Reasoning {
    fn new(max_chars: u32) -> Self {
        Self {
            max_chars: max_chars as usize,
            text: String::new(),
            ms: 0,
            step: 0,
            mark: (0, 0),
            step_started: Instant::now(),
            open: None,
        }
    }

    fn close(&mut self) {
        if let Some(since) = self.open.take() {
            self.ms += since.elapsed().as_millis() as u64;
        }
    }

    fn rewind(&mut self) {
        self.open = None;
        self.text.truncate(self.mark.0);
        self.ms = self.mark.1;
    }

    fn observe(&mut self, event: &TurnEvent) {
        match event {
            TurnEvent::StepStart { step, .. } => {
                self.close();
                if *step == 0 && self.step > 0 {
                    self.mark = (0, 0);
                    self.rewind();
                } else if *step == self.step {
                    self.rewind();
                } else {
                    self.mark = (self.text.len(), self.ms);
                }
                self.step = *step;
                self.step_started = Instant::now();
            }
            TurnEvent::StepReset => {
                self.rewind();
                self.step_started = Instant::now();
            }
            TurnEvent::ThinkingDelta { text } => {
                if self.open.is_none() {
                    self.open = Some(self.step_started);
                    if !self.text.is_empty() {
                        self.push("\n\n");
                    }
                }
                self.push(text);
            }
            TurnEvent::TextDelta { .. } | TurnEvent::ToolStart { .. } => self.close(),
            _ => {}
        }
    }

    fn push(&mut self, part: &str) {
        let room = self.max_chars.saturating_sub(self.text.chars().count());
        if room == 0 {
            return;
        }
        match part.char_indices().nth(room) {
            Some((at, _)) => {
                self.text.push_str(&part[..at]);
                self.text.push('…');
            }
            None => self.text.push_str(part),
        }
    }

    fn finish(&mut self) -> Option<Thinking> {
        self.close();
        let text = self.text.trim();
        (!text.is_empty()).then(|| Thinking {
            text: text.to_string(),
            ms: self.ms,
        })
    }
}

/// What a turn has produced so far.
#[derive(Default)]
struct Work {
    commands: Vec<Command>,
    reply: String,
    title: Option<String>,
    assets: Vec<AssetStep>,
    requested: Vec<assets::AssetRequest>,
    /// Project notes were saved.
    noted: bool,
    /// The scene or notes were read, so a plain answer is a fair reply.
    looked: bool,
    /// Skills and skill files read so far, counted against the per-turn limit.
    skills: BTreeSet<String>,
    /// The model finished, or the turn was stopped on purpose.
    done: bool,
    steers: Vec<String>,
    findings: Vec<String>,
    token_ratio: Option<f64>,
    previews: Vec<PreviewShot>,
    /// The scene as it stood when a model last saw enough of it to review it.
    inspected: Option<String>,
    /// Previews the next request carries, with the scene each one is enough to review.
    looking: Vec<(usize, Option<String>)>,
    /// Why the review gate could not look.
    unreviewed: Option<&'static str>,
    project_skills: Vec<String>,
}

impl Work {
    fn anything(&self) -> bool {
        !self.commands.is_empty() || !self.assets.is_empty() || self.noted
    }

    fn finding(&mut self, text: &str) {
        if !self.findings.iter().any(|f| f == text) {
            self.findings.push(text.to_string());
        }
    }

    /// Failed image requests are never left unsaid.
    fn finished_reply(&self, note: Option<&str>) -> String {
        let mut reply = self.reply.clone();
        let missing: Vec<AssetStep> = self
            .assets
            .iter()
            .filter(|s| matches!(s.status, AssetStatus::NeedsKey | AssetStatus::Failed))
            .cloned()
            .collect();
        if self.commands.is_empty() {
            if reply.is_empty() || !missing.is_empty() {
                reply = assets::describe(&self.assets);
            }
        } else if !missing.is_empty() {
            reply = format!("{reply} {}", assets::describe(&missing));
        }
        if let Some(note) = note {
            let scene = if self.commands.is_empty() {
                "The scene was not edited"
            } else {
                "Stopped early"
            };
            reply = format!("{reply} {scene}: {note}.").trim().to_string();
        }
        reply
    }

    /// Marks the previews of the last request as seen, now that it was answered.
    fn saw(&mut self) {
        for (index, scene) in std::mem::take(&mut self.looking) {
            if let Some(shot) = self.previews.get_mut(index) {
                shot.viewer = Some(PreviewViewer::Model);
            }
            if scene.is_some() {
                self.inspected = scene;
            }
        }
    }

    fn proposal(
        mut self,
        host: &dyn TurnHost,
        target: ModelRef,
        budget: &Budget,
        attempts: u32,
        note: Option<&str>,
        thinking: Option<Thinking>,
    ) -> Proposal {
        let reply = self.finished_reply(note);
        let title = self.title.clone().or_else(|| assets::title(&self.assets));
        let seen = self.inspected.is_some() && self.inspected == host.fingerprint(&self.commands);
        let unreviewed = (!self.commands.is_empty() && !seen).then(|| {
            self.unreviewed
                .unwrap_or(if self.inspected.is_some() {
                    "the last edits were made after the review"
                } else {
                    "no visual review ran"
                })
                .to_string()
        });
        if let Some(note) = note {
            self.finding(note);
        }
        Proposal {
            project_skills: self.project_skills,
            commands: self.commands,
            reply,
            title,
            target,
            cost_usd: budget.total(),
            attempts,
            assets: self.assets,
            memory: TurnMemory {
                steers: self.steers,
                findings: self.findings,
                token_ratio: self.token_ratio,
            },
            thinking,
            previews: self.previews,
            unreviewed,
        }
    }
}

/// The messages of one turn and how far they have been condensed to fit.
struct Conversation<'a> {
    host: &'a dyn TurnHost,
    routing: &'a Routing,
    mode: ToolMode,
    prompt: &'a str,
    keep: usize,
    history: History,
    outline: bool,
    /// Replies and results of this turn, after the prompt.
    steps: Vec<Message>,
    condensed: usize,
}

impl<'a> Conversation<'a> {
    fn new(
        host: &'a dyn TurnHost,
        routing: &'a Routing,
        config: &RoleConfig,
        prompt: &'a str,
    ) -> Self {
        let keep = routing.history_turns(config);
        Self {
            host,
            routing,
            mode: config.tool_mode,
            prompt,
            keep,
            history: host.history(keep, prompt, &routing.harness.ledger),
            outline: false,
            steps: Vec::new(),
            condensed: 0,
        }
    }

    /// The scene as it stood when the turn began. It rides on the prompt, so the
    /// system prompt and earlier messages stay the same from step to step.
    fn state_note(&self) -> String {
        let (name, script) = self.host.main_script();
        if !self.outline {
            return format!(
                "Scene snapshot:\n{}\n\n{name}:\n{script}",
                self.host.scene_summary()
            );
        }
        let mut note = format!(
            "The scene is too large to send in full, so this is an outline. {}\nScene outline:\n{}",
            tooling::inspect_instructions(self.mode),
            self.host.compact_summary()
        );
        // A code patch rewrites the whole script, so it cannot be left out.
        if self.mode == ToolMode::CodePatchOnly {
            note.push_str(&format!("\n\n{name}:\n{script}"));
        }
        note
    }

    fn messages(&self, steers: &[String]) -> (Vec<Message>, Option<usize>) {
        let mut messages = Vec::new();
        if let Some(ledger) = &self.history.ledger {
            messages.push(Message::user(ledger.clone()));
        }
        messages.extend(self.history.recent.iter().cloned());
        let stable = messages.len().checked_sub(1);
        let mut prompt = format!("{}\n\n{}", self.prompt, self.state_note());
        if self.condensed > 0 {
            prompt.push_str(&format!(
                "\n\n{} earlier steps of this turn were condensed. Their edits are still applied.",
                self.condensed
            ));
            if !steers.is_empty() {
                prompt.push_str(&format!(
                    " The user added while you were working: {}",
                    steers.join("; ")
                ));
            }
        }
        messages.push(Message::user(prompt));
        messages.extend(self.steps.iter().cloned());
        (messages, stable)
    }

    /// Drops the oldest reply together with its results, never the latest pair.
    fn condense_step(&mut self) -> bool {
        let starts: Vec<usize> = self
            .steps
            .iter()
            .enumerate()
            .filter(|(_, m)| m.from_model)
            .map(|(i, _)| i)
            .collect();
        let [first, second, ..] = starts[..] else {
            return false;
        };
        self.steps.drain(first..second);
        self.condensed += 1;
        true
    }

    /// Gives up detail until `fits` accepts the request or nothing is left to give.
    fn request(
        &mut self,
        mut build: impl FnMut(Vec<Message>, Option<usize>, bool) -> ChatRequest,
        steers: &[String],
        fits: impl Fn(&ChatRequest) -> bool,
    ) -> ChatRequest {
        loop {
            let (messages, stable) = self.messages(steers);
            let request = build(messages, stable, self.outline);
            if fits(&request) {
                return request;
            }
            if !self.outline {
                self.outline = true;
            } else if self.keep > 1 && self.history.recent.len() > 2 {
                self.keep = (self.history.recent.len() / 2).min(self.keep) - 1;
                self.history =
                    self.host
                        .history(self.keep, self.prompt, &self.routing.harness.ledger);
            } else if !self.condense_step() {
                return request;
            }
        }
    }
}

/// What one tool call is answered with.
#[derive(Clone)]
struct Answer {
    content: String,
    is_error: bool,
    images: Vec<ImageAttachment>,
}

impl Answer {
    fn new(content: impl Into<String>, is_error: bool) -> Self {
        Self {
            content: content.into(),
            is_error,
            images: Vec::new(),
        }
    }
}

type Answers = HashMap<String, Answer>;

fn finished_tool(on_delta: DeltaSink<'_>, id: &str, name: &str, answer: &Answer) {
    on_delta(TurnEvent::ToolEnd {
        id: id.to_string(),
        name: name.to_string(),
        ok: !answer.is_error,
        summary: truncated(answer.content.lines().next().unwrap_or_default(), 160),
        preview: None,
    });
}

/// The reply and results to send back after a step.
fn follow_up(mode: ToolMode, response: &ChatResponse, answers: &Answers, say: &str) -> Message {
    let mut message = Message::user(say);
    if mode == ToolMode::NativeJson {
        message.tool_results = response
            .tool_calls
            .iter()
            .map(|call| {
                let answer = answers
                    .get(&call.id)
                    .cloned()
                    .unwrap_or_else(|| Answer::new("Not run.", true));
                ToolResult {
                    call_id: call.id.clone(),
                    name: call.name.clone(),
                    content: answer.content,
                    is_error: answer.is_error,
                    images: answer.images,
                }
            })
            .collect();
    }
    message
}

/// The inspect, notes and skill requests of a step, each with its call id.
fn side_calls(mode: ToolMode, response: &ChatResponse) -> Vec<(String, SideCall)> {
    match mode {
        ToolMode::NativeJson => response
            .tool_calls
            .iter()
            .filter(|c| {
                [
                    tooling::INSPECT_TOOL_NAME,
                    tooling::READ_NOTES_TOOL_NAME,
                    tooling::WRITE_NOTES_TOOL_NAME,
                    tooling::LOAD_SKILL_TOOL_NAME,
                ]
                .contains(&c.name.as_str())
            })
            .map(|c| {
                let call = SideCall {
                    name: c.name.clone(),
                    arguments: c.arguments.clone(),
                };
                (c.id.clone(), call)
            })
            .collect(),
        ToolMode::XmlFallback | ToolMode::CodePatchOnly => {
            tooling::tagged_side_calls(&response.text)
                .into_iter()
                .enumerate()
                .map(|(i, call)| (i.to_string(), call))
                .collect()
        }
    }
}

/// Runs one inspect, notes or skill request. `Err` is a refusal the model is told about.
fn answer(
    host: &dyn TurnHost,
    routing: &Routing,
    library: &SkillLibrary,
    work: &mut Work,
    call: &SideCall,
) -> Result<String, String> {
    if call.name == tooling::LOAD_SKILL_TOOL_NAME {
        let slug = call.arguments["slug"]
            .as_str()
            .ok_or("`slug` must name a skill from the index")?;
        let reference = call.arguments["reference"]
            .as_str()
            .filter(|r| !r.is_empty());
        return library.read(slug, reference, &mut work.skills);
    }
    if call.name == tooling::INSPECT_TOOL_NAME {
        work.looked = true;
        let limit = routing.harness.inspect_max_chars as usize;
        return Ok(host.inspect(&work.commands, &call.arguments, limit));
    }
    let notes = host
        .notes()
        .ok_or("This project has no folder to keep notes in.")?;
    if call.name == tooling::READ_NOTES_TOOL_NAME {
        work.looked = true;
        let text = notes.read();
        return Ok(if text.is_empty() {
            "No notes yet.".into()
        } else {
            text
        });
    }
    let content = call.arguments["content"]
        .as_str()
        .filter(|c| !c.trim().is_empty())
        .ok_or("`content` must be text")?;
    let mode = match call.arguments["mode"].as_str() {
        Some("replace") => WriteMode::Replace,
        _ => WriteMode::Append,
    };
    let saved = notes.write(content, mode)?;
    work.noted = true;
    let mut said = format!("Saved. {} now has {} lines.", notes.path(), saved.lines);
    if saved.redacted > 0 {
        said.push_str(&format!(" {} secrets were removed.", saved.redacted));
    }
    Ok(said)
}

/// What the step did, for the loop guard.
fn signature(mode: ToolMode, response: &ChatResponse, main_script: &str) -> u64 {
    let text = json!(response.text.trim());
    if mode == ToolMode::NativeJson && !response.tool_calls.is_empty() {
        return loop_guard::signature(response.tool_calls.iter().map(|c| {
            // The reply and title may be reworded while the edits stay the same.
            let arguments = if c.name == tooling::TOOL_NAME {
                &c.arguments["ops"]
            } else {
                &c.arguments
            };
            (c.name.as_str(), arguments)
        }));
    }
    match tooling::parse(mode, response, main_script) {
        Ok(parsed) => loop_guard::signature([("ops", &json!(parsed.commands))]),
        Err(_) => loop_guard::signature([("text", &text)]),
    }
}

pub async fn propose(
    routing: &Routing,
    role: Role,
    secrets: &dyn SecretStore,
    host: &dyn TurnHost,
    pipeline: Option<&AssetPipeline<'_>>,
    prompt: &str,
    on_delta: DeltaSink<'_>,
) -> Result<Proposal, AgentError> {
    if let Some(active) = routing.active().filter(|p| p.needs_key) {
        match secrets.get(&secrets::account(active)) {
            Ok(Some(_)) => {}
            Ok(None) => {
                return Err(AgentError::NotConnected(format!(
                    "Connect {0}: it is the active provider and no API key is stored for it. Add \
                     one in Models & Providers.",
                    active.label
                )));
            }
            Err(e) => {
                return Err(AgentError::NotConnected(format!("{}: {e}", active.label)));
            }
        }
    }
    let config = routing
        .role_config(role)
        .filter(|c| !c.model.is_empty())
        .ok_or_else(|| {
            AgentError::Unavailable(match routing.active() {
                Some(active) => format!("{} has no model mapped for this role", active.label),
                None => "no model is assigned to this role".into(),
            })
        })?;
    let config = &config;
    let cap = config.turn_budget_usd.min(routing.budgets.turn_cap_usd);
    let chain = routing.chain(role);
    let max_steps = routing.harness.max_steps;
    let max_turn_commands = routing.harness.max_turn_commands;
    let max_assets_per_turn = routing.assets.max_per_turn;
    let svg_pipeline = pipeline;
    let vectorize_dirs = pipeline.map(|p| p.dirs.clone());
    let pipeline = pipeline.filter(|p| p.assigned());
    let mut budget = Budget {
        role_cap: cap,
        turn_cap: routing.budgets.turn_cap_usd,
        session_left: (routing.budgets.session_cap_usd - host.session_spent()).max(0.0),
        asset_cap: routing
            .roles
            .get(&Role::AssetGen)
            .map_or(0.0, |c| c.turn_budget_usd)
            .min(routing.budgets.turn_cap_usd),
        svg_cap: routing
            .roles
            .get(&Role::SvgGen)
            .map_or(0.0, |c| c.turn_budget_usd)
            .min(routing.budgets.turn_cap_usd),
        chat: 0.0,
        assets: 0.0,
        svg: 0.0,
    };
    let mut turn_media_calls: usize = 0;
    let (script_name, _) = host.main_script();
    let mode = config.tool_mode;
    let native = mode == ToolMode::NativeJson;
    let mut instructions = tooling::instructions(mode, &script_name);
    if pipeline.is_some() {
        instructions.push(' ');
        instructions.push_str(&tooling::asset_instructions(mode));
    }
    let mut system = format!(
        "You are the artist's assistant in a 3D studio. You build and animate the open scene. \
         {instructions}"
    );
    if tooling::is_promo_prompt(prompt) {
        system.push_str("\n\n");
        system.push_str(tooling::PROMO_2D_GUIDE);
    }
    let previews = native
        && host.can_render()
        && routing.render_preview.enabled
        && routing.render_preview.max_per_turn > 0;
    if previews {
        system.push(' ');
        system.push_str(tooling::PREVIEW_NUDGE);
    }
    let library = SkillLibrary::load(host.project_dir(), &routing.skills);
    system.push_str("\n\n");
    system.push_str(&library.prompt(mode));
    let notes = host.notes();
    if let Some(notes) = notes {
        system.push(' ');
        system.push_str(&tooling::notes_instructions(mode));
        let saved = notes.read();
        if !saved.is_empty() {
            system.push_str(&format!(
                "\n\nProject notes, the saved preferences for this project:\n{saved}"
            ));
        }
    }

    let max_tokens_floor = config
        .max_tokens_floor
        .unwrap_or(config.max_tokens)
        .min(config.max_tokens);
    let retries = if config.verify_retry {
        config.max_retries
    } else {
        0
    };
    let context_budget = routing.context_budget(config);
    let control = host.control();
    let [lowest, highest] = routing.harness.token_ratio_range;
    let mut ratio = host.token_ratio().unwrap_or(1.0).clamp(lowest, highest);
    let mut work = Work::default();
    // Steers no model has answered yet, so the user is told if none ever does.
    let mut unread: Vec<String> = Vec::new();
    let mut unavailable: Vec<String> = Vec::new();
    let mut failures = Vec::new();
    let reasoning = Mutex::new(Reasoning::new(routing.harness.thinking.max_chars));
    let thought = || reasoning.lock().unwrap_or_else(|e| e.into_inner()).finish();
    let observed = |event: TurnEvent| {
        reasoning
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .observe(&event);
        on_delta(event);
    };
    for target in chain {
        if control.is_cancelled() {
            work.done = true;
            work.project_skills = library.project_used(&work.skills);
            return Ok(work.proposal(host, target, &budget, 1, Some(STOPPED), thought()));
        }
        let (client, label) = match keyed_client(routing, secrets, &target)? {
            Ok(found) => found,
            Err(reason) => {
                if !unavailable.contains(&reason) {
                    unavailable.push(reason);
                }
                continue;
            }
        };
        let sees = routing.reads_images(&target.model)
            && routing
                .provider(&target.provider)
                .is_some_and(|p| p.tool_result_images != Some(ImageResults::None));
        let mut conversation = Conversation::new(host, routing, config, prompt);
        conversation
            .steps
            .extend(work.steers.iter().map(steer_message));
        let mut guard = LoopGuard::new(&routing.harness.loop_guard);
        let mut failed = 0;
        let mut reviewed = false;
        let mut note: Option<String> = None;
        let mut last_problem: Option<String> = None;
        // The larger output cap, used once for each step that is cut off.
        let mut roomier: Option<u32> = None;
        let mut enlarged = false;
        let mut step = 0;
        while step < max_steps + retries {
            if control.is_cancelled() {
                note = Some(STOPPED.into());
                work.done = true;
                break;
            }
            for steer in control.take_steers() {
                conversation.steps.push(steer_message(&steer));
                work.steers.push(steer.clone());
                unread.push(steer);
            }

            let build = |messages: Vec<Message>, stable_prefix: Option<usize>, outline: bool| {
                let mut tools = Vec::new();
                if native {
                    tools.push(tooling::tool_spec());
                    if pipeline.is_some() {
                        tools.push(tooling::asset_tool_spec_for(&routing.assets));
                        tools.push(tooling::asset_batch_tool_spec(&routing.assets));
                    }
                    if vectorize_dirs.is_some() {
                        tools.push(tooling::svg_gen_tool_spec(&routing.assets));
                        tools.push(tooling::vectorize_tool_spec(&routing.assets.vectorize));
                    }
                    if outline {
                        tools.push(tooling::inspect_tool_spec());
                    }
                    if notes.is_some() {
                        tools.extend(tooling::notes_tool_specs());
                    }
                    tools.push(tooling::load_skill_tool_spec(&library));
                    if previews {
                        tools.push(tooling::preview_tool_spec(&routing.render_preview));
                    }
                }
                ChatRequest {
                    system: system.clone(),
                    messages,
                    model: target.model.clone(),
                    temperature: routing.temperature(&target.model, config.temperature),
                    max_tokens: config.max_tokens,
                    tools,
                    effort: routing.effort(&target.model, &config.effort),
                    cache: true,
                    stable_prefix,
                    hide_thinking: false,
                }
            };
            let measured = |request: &ChatRequest| (estimate_tokens(request) as f64 * ratio) as u64;
            let mut request = conversation.request(build, &work.steers, |request| {
                measured(request) <= context_budget
            });
            let estimate = estimate_tokens(&request);
            // Budgets take the larger of the two counts, to stay on the safe side.
            let input = measured(&request).max(estimate);
            let affordable = routing
                .affordable_output(&target, input, budget.remaining())
                // One token under, so rounding cannot push the estimate past a cap.
                .map(|a| u32::try_from(a.saturating_sub(1)).unwrap_or(u32::MAX));
            if let Some(affordable) = affordable {
                request.max_tokens = affordable.clamp(max_tokens_floor, config.max_tokens);
            }
            let boosted = roomier.take();
            if let Some(larger) = boosted {
                request.max_tokens = larger.min(affordable.unwrap_or(u32::MAX));
            }
            let projected = routing.cost(&target, input, u64::from(request.max_tokens));
            if !budget.allows(projected) {
                if !work.anything() {
                    return Err(match last_problem {
                        Some(problem) => AgentError::Failed(format!(
                            "{label}: {problem} The ${cap:.2} turn budget left no room to retry."
                        )),
                        None => AgentError::Budget(cap),
                    });
                }
                note = Some(format!("the turn budget of ${cap:.2} was reached"));
                break;
            }
            let mut meter = ChatMeter {
                routing,
                target: &target,
                budget: &mut budget,
                host,
                input,
            };
            observed(TurnEvent::StepStart {
                step,
                provider: target.provider.clone(),
                model: target.model.clone(),
            });
            let outcome = retry::complete(
                &client,
                &mut request,
                &routing.harness.retry,
                control.token(),
                &observed,
                &mut meter,
            )
            .await;
            let response = match outcome {
                Err(retry::Cancelled) => {
                    note = Some(STOPPED.into());
                    work.done = true;
                    break;
                }
                Ok(Ok(response)) => {
                    unread.clear();
                    work.saw();
                    response
                }
                // The endpoint refused the larger cap, so ask for less instead.
                Ok(Err(ProviderError::Status {
                    status: 400 | 422, ..
                })) if boosted.is_some() && failed < retries => {
                    failed += 1;
                    conversation
                        .steps
                        .push(Message::model("(cut off at the output limit)"));
                    conversation.steps.push(Message::user(CUT_OFF_RETRY));
                    step += 1;
                    continue;
                }
                Ok(Err(ProviderError::Status { status: 413, .. })) if !conversation.outline => {
                    conversation.outline = true;
                    continue;
                }
                Ok(Err(error)) => {
                    let message = format!("{label}: {error}");
                    if work.anything() {
                        note = Some(message);
                    } else {
                        match error {
                            ProviderError::Protocol(_) | ProviderError::Empty => {
                                failures.push(message)
                            }
                            _ => {
                                if !unavailable.contains(&message) {
                                    unavailable.push(message);
                                }
                            }
                        }
                    }
                    break;
                }
            };
            if response.input_tokens > 0 && estimate > 0 {
                ratio = (response.input_tokens as f64 / estimate as f64).clamp(lowest, highest);
                work.token_ratio = Some(ratio);
            }

            let mut answers = Answers::new();
            let mut said_back = Vec::new();
            let mut created = Vec::new();
            let mut invalid_asset = None;
            let mut asked_assets = 0;
            let mut cancelled = false;
            if let Some(pipeline) = pipeline {
                let ids: Vec<&str> = response
                    .tool_calls
                    .iter()
                    .filter(|c| c.name == tooling::ASSET_TOOL_NAME)
                    .map(|c| c.id.as_str())
                    .collect();
                match tooling::asset_calls(mode, &response) {
                    Ok(calls) => {
                        asked_assets = calls.len();
                        for (index, call) in calls.into_iter().enumerate() {
                            let earlier = work.requested.iter().position(|r| r == &call);
                            let (said, failed) = if let Some(at) = earlier {
                                let step = std::slice::from_ref(&work.assets[at]);
                                (
                                    format!("Already requested: {}", assets::describe(step)),
                                    false,
                                )
                            } else if work.assets.len() + turn_media_calls >= max_assets_per_turn {
                                let limit = format!(
                                    "Not generated: at most {max_assets_per_turn} images a turn."
                                );
                                (limit, true)
                            } else {
                                let made = tokio::select! {
                                    () = control.token().cancelled() => {
                                        cancelled = true;
                                        break;
                                    }
                                    made = pipeline.generate(&call, budget.for_asset()) => made,
                                };
                                let cost = made.cost_usd.unwrap_or(0.0);
                                budget.assets += cost;
                                host.charge(cost);
                                work.requested.push(call);
                                work.assets.push(made.clone());
                                created.push(made.clone());
                                let failed = matches!(
                                    made.status,
                                    AssetStatus::NeedsKey | AssetStatus::Failed
                                );
                                (assets::describe(std::slice::from_ref(&made)), failed)
                            };
                            let answer = Answer::new(said.clone(), failed);
                            let id = ids.get(index).copied();
                            let tool = tooling::ASSET_TOOL_NAME;
                            finished_tool(&observed, id.unwrap_or_default(), tool, &answer);
                            match id {
                                Some(id) => {
                                    answers.insert(id.to_string(), answer);
                                }
                                None => said_back.push(said),
                            }
                        }
                    }
                    Err(error) => {
                        for id in ids {
                            let answer = Answer::new(error.clone(), true);
                            finished_tool(&observed, id, tooling::ASSET_TOOL_NAME, &answer);
                            answers.insert(id.to_string(), answer);
                        }
                        invalid_asset = Some(error);
                    }
                }
                if !cancelled {
                    match tooling::asset_batch_calls(mode, &response) {
                        Ok(batch_calls) => {
                            for (id, batch) in batch_calls {
                                let remaining_slots = max_assets_per_turn
                                    .saturating_sub(work.assets.len() + turn_media_calls);
                                if remaining_slots == 0 {
                                    let answer = Answer::new(
                                        format!(
                                            "Not generated: at most {max_assets_per_turn} images a turn."
                                        ),
                                        true,
                                    );
                                    finished_tool(
                                        &observed,
                                        &id,
                                        tooling::ASSET_BATCH_TOOL_NAME,
                                        &answer,
                                    );
                                    answers.insert(id, answer);
                                    continue;
                                }
                                let steps = tokio::select! {
                                    () = control.token().cancelled() => {
                                        cancelled = true;
                                        break;
                                    }
                                    steps = pipeline.generate_batch(&batch, budget.for_asset(), remaining_slots) => steps,
                                };
                                asked_assets += steps.len();
                                for made in &steps {
                                    let cost = made.cost_usd.unwrap_or(0.0);
                                    budget.assets += cost;
                                    host.charge(cost);
                                    let dropped = made.status == AssetStatus::Failed
                                        && made
                                            .message
                                            .as_deref()
                                            .is_some_and(|m| m.starts_with("Dropped:"));
                                    if !dropped {
                                        work.assets.push(made.clone());
                                    }
                                    created.push(made.clone());
                                }
                                let any_ok = steps.iter().any(|s| {
                                    matches!(s.status, AssetStatus::Generated | AssetStatus::Cached)
                                });
                                let summary = if steps.is_empty() {
                                    "Batch produced no assets.".to_string()
                                } else {
                                    assets::describe(&steps)
                                };
                                let answer = Answer::new(summary, !any_ok);
                                finished_tool(
                                    &observed,
                                    &id,
                                    tooling::ASSET_BATCH_TOOL_NAME,
                                    &answer,
                                );
                                answers.insert(id, answer);
                            }
                        }
                        Err(error) => {
                            for c in response
                                .tool_calls
                                .iter()
                                .filter(|c| c.name == tooling::ASSET_BATCH_TOOL_NAME)
                            {
                                let answer = Answer::new(error.clone(), true);
                                finished_tool(
                                    &observed,
                                    &c.id,
                                    tooling::ASSET_BATCH_TOOL_NAME,
                                    &answer,
                                );
                                answers.insert(c.id.clone(), answer);
                            }
                            if invalid_asset.is_none() {
                                invalid_asset = Some(error);
                            }
                        }
                    }
                }
            }
            if !cancelled && let Some(svg_pipe) = svg_pipeline {
                match tooling::svg_gen_calls(mode, &response) {
                    Ok(svg_calls) => {
                        for (call_id, req) in svg_calls {
                            let answer = if work.assets.len() + turn_media_calls
                                >= max_assets_per_turn
                            {
                                Answer::new(
                                    format!(
                                        "Not generated: at most {max_assets_per_turn} assets per turn."
                                    ),
                                    true,
                                )
                            } else {
                                let svg_left = budget.for_svg();
                                let cancel = control.token().clone();
                                let outcome = tokio::select! {
                                    () = control.token().cancelled() => {
                                        cancelled = true;
                                        break;
                                    }
                                    res = svg_gen::generate_svg_cancellable(
                                        routing,
                                        svg_pipe.secrets,
                                        &svg_pipe.dirs,
                                        &req,
                                        svg_left,
                                        cancel,
                                    ) => res,
                                };
                                match outcome {
                                    Ok(res) => {
                                        asked_assets += 1;
                                        turn_media_calls += 1;
                                        budget.svg += res.cost_usd;
                                        if res.cost_usd > 0.0 {
                                            host.charge(res.cost_usd);
                                        }
                                        let note = res
                                            .fallback_reason
                                            .as_deref()
                                            .map(|r| format!(" Fallback: {r}."))
                                            .unwrap_or_default();
                                        Answer::new(
                                            format!(
                                                "Saved SVG `{}` via {} ({}/{}, {}x{}, {} paths, {} shapes, {} bytes, ${:.4}).{note}",
                                                res.path,
                                                res.backend,
                                                res.provider,
                                                res.model,
                                                res.width,
                                                res.height,
                                                res.path_count,
                                                res.shape_count,
                                                res.bytes,
                                                res.cost_usd
                                            ),
                                            false,
                                        )
                                    }
                                    Err(err) => {
                                        asked_assets += 1;
                                        turn_media_calls += 1;
                                        budget.svg += err.cost_usd;
                                        if err.cost_usd > 0.0 {
                                            host.charge(err.cost_usd);
                                        }
                                        Answer::new(
                                            format!("SVG generation failed: {}", err.message),
                                            true,
                                        )
                                    }
                                }
                            };
                            finished_tool(
                                &observed,
                                call_id.as_deref().unwrap_or_default(),
                                tooling::SVG_GEN_TOOL_NAME,
                                &answer,
                            );
                            match call_id {
                                Some(id) => {
                                    answers.insert(id, answer);
                                }
                                None => said_back.push(answer.content),
                            }
                        }
                    }
                    Err(error) => {
                        for c in response
                            .tool_calls
                            .iter()
                            .filter(|c| c.name == tooling::SVG_GEN_TOOL_NAME)
                        {
                            let answer = Answer::new(error.clone(), true);
                            finished_tool(&observed, &c.id, tooling::SVG_GEN_TOOL_NAME, &answer);
                            answers.insert(c.id.clone(), answer);
                        }
                        if invalid_asset.is_none() {
                            invalid_asset = Some(error);
                        }
                    }
                }
            }
            if !cancelled && let Some(dirs) = &vectorize_dirs {
                match tooling::vectorize_calls(mode, &response) {
                    Ok(vec_calls) => {
                        for (call_id, req) in vec_calls {
                            let answer = if work.assets.len() + turn_media_calls
                                >= max_assets_per_turn
                            {
                                Answer::new(
                                    format!(
                                        "Not vectorized: at most {max_assets_per_turn} assets per turn."
                                    ),
                                    true,
                                )
                            } else {
                                let dirs_owned = dirs.clone();
                                let vec_cfg = routing.assets.vectorize.clone();
                                let cancel = control.token().clone();
                                let join = tokio::select! {
                                    () = control.token().cancelled() => {
                                        cancelled = true;
                                        break;
                                    }
                                    res = tokio::task::spawn_blocking(move || {
                                        vectorize::vectorize_asset_cancellable(
                                            &dirs_owned,
                                            &req,
                                            &vec_cfg,
                                            &|| cancel.is_cancelled(),
                                        )
                                    }) => res,
                                };
                                let outcome = match join {
                                    Ok(res) => res,
                                    Err(err) => Err(format!("Vectorize task failed: {err}")),
                                };
                                match outcome {
                                    Ok(res) => {
                                        asked_assets += 1;
                                        turn_media_calls += 1;
                                        Answer::new(
                                            format!(
                                                "Vectorized `{}` -> `{}` ({}x{}, {} paths, {} shapes, {} bytes).",
                                                res.source,
                                                res.path,
                                                res.width,
                                                res.height,
                                                res.path_count,
                                                res.shape_count,
                                                res.bytes
                                            ),
                                            false,
                                        )
                                    }
                                    Err(err) => {
                                        Answer::new(format!("Vectorize failed: {err}"), true)
                                    }
                                }
                            };
                            finished_tool(
                                &observed,
                                call_id.as_deref().unwrap_or_default(),
                                tooling::VECTORIZE_TOOL_NAME,
                                &answer,
                            );
                            match call_id {
                                Some(id) => {
                                    answers.insert(id, answer);
                                }
                                None => said_back.push(answer.content),
                            }
                        }
                    }
                    Err(error) => {
                        for c in response
                            .tool_calls
                            .iter()
                            .filter(|c| c.name == tooling::VECTORIZE_TOOL_NAME)
                        {
                            let answer = Answer::new(error.clone(), true);
                            finished_tool(&observed, &c.id, tooling::VECTORIZE_TOOL_NAME, &answer);
                            answers.insert(c.id.clone(), answer);
                        }
                        if invalid_asset.is_none() {
                            invalid_asset = Some(error);
                        }
                    }
                }
            }
            if cancelled {
                note = Some(STOPPED.into());
                work.done = true;
                break;
            }

            let edits = tooling::has_edits(mode, &response);
            let saved = created
                .iter()
                .any(|s| matches!(s.status, AssetStatus::Generated | AssetStatus::Cached));
            let mut problem = invalid_asset;
            let mut finished = false;
            let mut no_edit = false;
            let mut applied = 0;
            let mut changed = false;
            let side = side_calls(mode, &response);
            let renders: Vec<(String, Value)> = if previews {
                response
                    .tool_calls
                    .iter()
                    .filter(|c| c.name == tooling::PREVIEW_TOOL_NAME)
                    .map(|c| (c.id.clone(), c.arguments.clone()))
                    .collect()
            } else {
                Vec::new()
            };
            if problem.is_none() && edits {
                match tooling::parse(mode, &response, &script_name) {
                    Ok(Parsed {
                        commands,
                        reply,
                        title,
                        done,
                    }) => {
                        let mut all = work.commands.clone();
                        all.extend(commands.iter().cloned());
                        if all.len() > max_turn_commands {
                            problem = Some(format!("at most {max_turn_commands} edits per turn"));
                        } else {
                            match host.preview(&all) {
                                Ok(report) if report.passed => {
                                    applied = commands.len();
                                    let before = host.fingerprint(&work.commands);
                                    changed = before.is_none() || before != host.fingerprint(&all);
                                    // Repeating an edit adds nothing to the turn.
                                    if changed || work.commands.is_empty() {
                                        work.commands = all;
                                    }
                                    work.reply = reply;
                                    work.title = work.title.take().or(title);
                                    finished = done;
                                }
                                Ok(report) => {
                                    problem = Some(format!(
                                        "scene checks failed: {}",
                                        report
                                            .checks
                                            .iter()
                                            .filter(|c| c.tone == "fail")
                                            .map(|c| format!("{} {}", c.label, c.value))
                                            .collect::<Vec<_>>()
                                            .join(", ")
                                    ));
                                }
                                Err(error) => problem = Some(error),
                            }
                        }
                    }
                    Err(error) => problem = Some(error),
                }
            } else if problem.is_none()
                && asked_assets == 0
                && side.is_empty()
                && renders.is_empty()
            {
                let said = tooling::prose(&response);
                if work.anything() || work.looked {
                    if !said.is_empty() {
                        work.reply = said;
                    }
                    finished = true;
                } else if asks_a_question(&said) {
                    work.reply = said;
                    finished = true;
                } else {
                    no_edit = true;
                    problem = Some(match mode {
                        ToolMode::NativeJson => "the model did not call the edit tool".into(),
                        ToolMode::XmlFallback => "no edits were proposed".into(),
                        ToolMode::CodePatchOnly => "no code block in the reply".into(),
                    });
                }
            } else if problem.is_none() && !created.is_empty() && !saved && side.is_empty() {
                // Every image request failed, so there is nothing more to build on.
                break;
            }

            let edit_answer = match (&problem, applied) {
                (Some(problem), _) => Answer::new(
                    format!("Nothing from this call was applied: {problem}"),
                    true,
                ),
                (None, 0) => Answer::new("Nothing was applied.", true),
                (None, n) if changed => Answer::new(format!("Applied {n} edits."), false),
                (None, _) => {
                    Answer::new("Nothing changed: the scene already has these edits.", false)
                }
            };
            if edits {
                for call in &response.tool_calls {
                    if call.name == tooling::TOOL_NAME {
                        finished_tool(&observed, &call.id, &call.name, &edit_answer);
                        answers.insert(call.id.clone(), edit_answer.clone());
                    }
                }
                if !native {
                    finished_tool(&observed, "", tooling::TOOL_NAME, &edit_answer);
                    if problem.is_none() {
                        said_back.push(edit_answer.content);
                    }
                }
            }
            for (id, call) in &side {
                let (said, failed) = match answer(host, routing, &library, &mut work, call) {
                    Ok(said) => (said, false),
                    Err(refusal) => (refusal, true),
                };
                let answer = Answer::new(said.clone(), failed);
                finished_tool(&observed, if native { id } else { "" }, &call.name, &answer);
                if native {
                    answers.insert(id.clone(), answer);
                } else {
                    said_back.push(format!("{}: {said}", call.name));
                }
            }

            // Rendered after the edits, so the picture shows them.
            for (id, arguments) in &renders {
                let answer = if work.previews.len() >= routing.render_preview.max_per_turn as usize
                {
                    Err(format!(
                        "At most {} previews a turn.",
                        routing.render_preview.max_per_turn
                    ))
                } else {
                    tokio::select! {
                        () = control.token().cancelled() => {
                            cancelled = true;
                            break;
                        }
                        captured = capture(routing, host, &work.commands, arguments) => captured,
                    }
                };
                let (answer, shot) = match answer {
                    Err(refusal) => (Answer::new(refusal, true), None),
                    Ok(mut captured) => {
                        work.looked = true;
                        let label = preview_label(&captured.shot);
                        let span = host.span(&work.commands);
                        let fingerprint =
                            covers(&routing.render_preview, span.as_ref(), &captured.shot)
                                .then(|| host.fingerprint(&work.commands))
                                .flatten();
                        let mut answer = Answer::new(format!("Rendered: {label}."), false);
                        if sees {
                            answer.images.push(ImageAttachment {
                                url: captured.image.url.clone(),
                                label: label.clone(),
                            });
                            work.looking.push((work.previews.len(), fingerprint));
                        } else {
                            let reviewers = reviewers(routing, secrets);
                            let verdict = judge(
                                routing,
                                &reviewers,
                                host,
                                &captured.image,
                                Some(&label),
                                prompt,
                                &mut budget,
                            );
                            match verdict.await {
                                Ok(verdict) => {
                                    captured.shot.viewer = Some(PreviewViewer::Reviewer);
                                    if fingerprint.is_some() {
                                        work.inspected = fingerprint;
                                    }
                                    let verdict = verdict.unwrap_or_else(|| "PASS".into());
                                    answer.content.push_str(&format!(
                                        " You cannot see images, so the vision reviewer looked: \
                                         {verdict}"
                                    ));
                                }
                                Err(reason) => {
                                    captured.shot.viewer = Some(PreviewViewer::Nobody);
                                    work.unreviewed = Some(reason);
                                    answer.content.push_str(
                                        " No model available here can look at images, so check \
                                         the scene from its data instead.",
                                    );
                                }
                            }
                        }
                        work.previews.push(captured.shot.clone());
                        (answer, Some(captured.shot))
                    }
                };
                observed(TurnEvent::ToolEnd {
                    id: id.clone(),
                    name: tooling::PREVIEW_TOOL_NAME.into(),
                    ok: !answer.is_error,
                    summary: truncated(&answer.content, 160),
                    preview: shot,
                });
                answers.insert(id.clone(), answer);
            }
            if cancelled {
                note = Some(STOPPED.into());
                work.done = true;
                break;
            }
            // A frame asked for alongside the last edits is looked at before finishing.
            let claimed_done = finished;
            finished &= renders.is_empty();

            let cut_off = response.truncated()
                && renders.is_empty()
                && response.tool_calls.is_empty()
                && side.is_empty()
                && applied == 0
                && created.is_empty();
            if cut_off {
                let window = u64::from(config.context_window).saturating_sub(input);
                let larger = config.max_tokens_on_length.map(|larger| {
                    let affordable = routing
                        .affordable_output(&target, input, budget.remaining())
                        .map_or(u64::MAX, |a| a.saturating_sub(1));
                    u32::try_from(u64::from(larger).min(affordable).min(window)).unwrap_or(u32::MAX)
                });
                if let Some(larger) = larger.filter(|l| !enlarged && *l > request.max_tokens) {
                    enlarged = true;
                    roomier = Some(larger);
                    last_problem =
                        Some(cut_off_message(mode, request.max_tokens, config.max_tokens));
                    continue;
                }
                problem = Some(cut_off_message(mode, request.max_tokens, config.max_tokens));
                finished = false;
            }

            let step_signature = signature(mode, &response, &script_name);
            let verdict = if changed || saved {
                guard.progress(step_signature);
                Verdict::Proceed
            } else {
                guard.record(step_signature, problem.is_some())
            };
            if let Verdict::Stop(repeats) = verdict
                && !finished
            {
                if let Some(problem) = &problem {
                    work.finding(problem);
                }
                note = Some(format!(
                    "the model repeated the same steps {repeats} times without changing the scene"
                ));
                work.done = true;
                break;
            }
            let warning = match verdict {
                Verdict::Warn(repeats) => Some(format!(
                    "You have repeated the same step {repeats} times without changing the scene. \
                     Try something different, or reply with a short summary and no tool calls."
                )),
                _ => None,
            };

            if let Some(problem) = problem {
                work.finding(&problem);
                if failed >= retries {
                    let message = format!("{label}: {problem}");
                    if work.anything() {
                        note = Some(message);
                    } else {
                        failures.push(message);
                    }
                    break;
                }
                failed += 1;
                if cut_off {
                    conversation
                        .steps
                        .push(Message::model("(cut off at the output limit)"));
                    conversation.steps.push(Message::user(CUT_OFF_RETRY));
                } else {
                    let mut say = said_back;
                    say.push(format!(
                        "That did not work: {problem}. Send corrected edits."
                    ));
                    if no_edit {
                        say.push(ASK_OR_ASSUME.into());
                    }
                    say.extend(warning);
                    conversation.steps.push(replay(&response));
                    conversation
                        .steps
                        .push(follow_up(mode, &response, &answers, &say.join(" ")));
                }
                last_problem = Some(problem);
                step += 1;
                continue;
            }
            // The step got somewhere, so the next one may use the larger cap again.
            enlarged = false;

            let inspected =
                work.inspected.is_some() && work.inspected == host.fingerprint(&work.commands);
            if finished
                && !reviewed
                && !inspected
                && config.verify_retry
                && !work.commands.is_empty()
            {
                reviewed = true;
                let verdict =
                    review(routing, secrets, host, &work.commands, prompt, &mut budget).await;
                match &verdict {
                    Ok(_) => {
                        work.inspected = host.fingerprint(&work.commands);
                        work.unreviewed = None;
                    }
                    Err(reason) => work.unreviewed = Some(reason),
                }
                if let Ok(Some(fixes)) = verdict {
                    work.finding(&format!("Review: {fixes}"));
                    conversation.steps.push(replay(&response));
                    conversation.steps.push(follow_up(
                        mode,
                        &response,
                        &answers,
                        &format!(
                            "A review of the render suggests:\n{fixes}\nFix every P0 and P1, \
                             then reply with a short summary."
                        ),
                    ));
                    step += 1;
                    continue;
                }
            }
            // Small local models answer in one go once they have edited.
            let answered = finished || (!native && edits);
            let last_step = step + 1 >= max_steps;
            if (answered && (control.try_close() || last_step)) || (claimed_done && last_step) {
                work.done = true;
                break;
            }
            if step + 1 >= max_steps && !claimed_done {
                note = Some(format!("the limit of {max_steps} steps was reached"));
                // More steps from another model would only repeat the reading.
                work.done |= work.looked;
                break;
            }
            let mut say = said_back;
            if !answered {
                say.push(CONTINUE.into());
            }
            say.extend(warning);
            conversation.steps.push(replay(&response));
            conversation
                .steps
                .push(follow_up(mode, &response, &answers, &say.join(" ")));
            step += 1;
        }
        // Another model would ask for the same images again.
        if work.anything() || work.done {
            let late = control.close();
            work.steers.extend(late.iter().cloned());
            unread.extend(late);
            let unapplied = (!unread.is_empty())
                .then(|| format!("Not applied, send it again: {}", unread.join("; ")));
            work.project_skills = library.project_used(&work.skills);
            let mut proposal = work.proposal(
                host,
                target,
                &budget,
                failed + 1,
                note.as_deref(),
                thought(),
            );
            if let Some(unapplied) = unapplied {
                proposal.reply = format!("{} {unapplied}", proposal.reply);
                proposal.memory.findings.push(unapplied);
            }
            return Ok(proposal);
        }
    }
    if failures.is_empty() {
        Err(AgentError::Unavailable(unavailable.join("; ")))
    } else {
        Err(AgentError::Failed(failures.join("; ")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn budget_for_svg_subtracts_prior_svg_turn_and_session_spend() {
        let mut budget = Budget {
            role_cap: 1.0,
            turn_cap: 0.20,
            session_left: 0.12,
            asset_cap: 0.50,
            svg_cap: 0.05,
            chat: 0.01,
            assets: 0.02,
            svg: 0.0,
        };
        assert!((budget.for_svg() - 0.05).abs() < 1e-9);
        budget.svg += 0.03;
        assert!((budget.for_svg() - 0.02).abs() < 1e-9);
        budget.svg += 0.02;
        assert_eq!(budget.for_svg(), 0.0);

        // Session cap tighter than role cap clamps remaining SVG budget.
        let mut tight = Budget {
            role_cap: 1.0,
            turn_cap: 0.20,
            session_left: 0.06,
            asset_cap: 0.50,
            svg_cap: 0.50,
            chat: 0.02,
            assets: 0.03,
            svg: 0.0,
        };
        assert!((tight.for_svg() - 0.01).abs() < 1e-9);
        tight.svg += 0.02;
        assert_eq!(tight.for_svg(), 0.0);
        assert!((tight.total() - 0.07).abs() < 1e-9);
    }

    #[test]
    fn only_a_bare_pass_without_findings_passes() {
        for said in [
            "PASS",
            "pass.",
            "**PASS**",
            "PASS. No P0 or P1 findings.",
            "PASS, no P0/P1.",
        ] {
            assert!(is_pass(said), "{said}");
        }
        for said in [
            "PASSABLE but P0 | 0 | title | clipped | move it",
            "PASSABLE",
            "PASS\nP1 | 48 | can | it jumps | ease it",
            "PASS, but P0: the title is clipped",
            "PASS\n- P1 the can floats",
            "P1 | 48 | can | it jumps | ease it",
        ] {
            assert!(!is_pass(said), "{said}");
        }
    }
}
