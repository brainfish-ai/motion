//! Proposes scene edits: fallback chain, budget caps, a bounded multi-step tool loop and
//! verify-and-retry.

use crate::assets::{self, AssetPipeline, MAX_ASSETS_PER_TURN};
use crate::provider::{
    ChatRequest, ChatResponse, DeltaSink, HttpProvider, Message, ModelProvider, ProviderError,
};
use crate::routing::{ModelRef, Role, Routing, ToolMode};
use crate::secrets::{self, SecretStore};
use crate::snapshot;
use crate::tooling::{self, Parsed};
use async_trait::async_trait;
use std::sync::{Arc, Mutex};
use studio_cmd::verify::VerifyReport;
use studio_cmd::{AssetStatus, AssetStep, Command, Studio};
use studio_db::{Document, SceneStore};

/// Model requests one turn may spend on tool calls, on top of retries.
pub const MAX_STEPS: u32 = 8;
/// Scene edits one turn may make across all its steps.
pub const MAX_TURN_COMMANDS: usize = 200;
/// Earlier exchanges sent with a new prompt.
pub const HISTORY_TURNS: usize = 8;
const REVIEW_SYSTEM: &str = "You review one rendered frame of a 3D studio scene against the \
                             request. Reply exactly PASS if it matches and reads as a clean \
                             product render. Otherwise list at most three concrete fixes.";

const CUT_OFF_RETRY: &str = "Your reply was cut off at the output token limit before any edit. \
                             Keep your reasoning short and send a smaller first batch of edits now; \
                             you can continue in later steps.";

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

/// Draws the scene a turn has built so far, for the vision review.
#[async_trait]
pub trait FrameRenderer: Send + Sync {
    /// A still of `document` as a `data:image/...;base64,` URL.
    async fn render(&self, document: Document) -> Option<String>;
}

/// What the agent may see and try, without being able to change the project.
#[async_trait]
pub trait TurnHost: Send + Sync {
    fn main_script(&self) -> (String, String);
    fn scene_summary(&self) -> String;
    /// Applies the commands to a throwaway copy and runs the scene checks.
    fn preview(&self, commands: &[Command]) -> Result<VerifyReport, String>;
    /// Called for every billed response, including ones that end in an error.
    fn charge(&self, _usd: f64) {}
    /// Earlier exchanges of this conversation, oldest first.
    fn history(&self) -> Vec<Message> {
        Vec::new()
    }
    /// What the session had already spent before this turn.
    fn session_spent(&self) -> f64 {
        0.0
    }
    /// A rendered frame with `commands` applied, or `None` where nothing can draw.
    async fn render(&self, _commands: &[Command]) -> Option<String> {
        None
    }
}

/// A detached copy of the project used while a model is thinking.
pub struct SceneHost {
    scripts: (String, String),
    selection: Option<String>,
    assets: Vec<String>,
    history: Vec<Message>,
    fork: SceneStore,
    session_spent: f64,
    renderer: Option<Arc<dyn FrameRenderer>>,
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
            history: Vec::new(),
            fork: store,
            session_spent: 0.0,
            renderer: None,
            spent: Mutex::new(0.0),
        }
    }

    /// Includes the earlier turns of `thread` on the current branch.
    pub fn with_thread(mut self, studio: &Studio, thread: &str) -> Self {
        self.history = snapshot::history(studio, thread, HISTORY_TURNS);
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

    pub fn spent(&self) -> f64 {
        *self.spent.lock().unwrap_or_else(|e| e.into_inner())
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

    fn preview(&self, commands: &[Command]) -> Result<VerifyReport, String> {
        studio_cmd::engine::preview(&self.fork, commands).map_err(|e| e.to_string())
    }

    fn charge(&self, usd: f64) {
        *self.spent.lock().unwrap_or_else(|e| e.into_inner()) += usd;
    }

    fn history(&self) -> Vec<Message> {
        self.history.clone()
    }

    fn session_spent(&self) -> f64 {
        self.session_spent
    }

    async fn render(&self, commands: &[Command]) -> Option<String> {
        let renderer = self.renderer.as_ref()?;
        let fork = studio_cmd::engine::fork(&self.fork, commands).ok()?;
        renderer.render(fork.to_document()).await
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
}

#[derive(Debug, thiserror::Error)]
pub enum AgentError {
    /// No model could be used. The caller may fall back to local rules.
    #[error("no model is available: {0}")]
    Unavailable(String),
    #[error("turn budget of ${0:.2} would be exceeded")]
    Budget(f64),
    #[error("{0}")]
    Failed(String),
}

fn estimate_tokens(request: &ChatRequest) -> u64 {
    let chars = request.system.len()
        + request
            .messages
            .iter()
            .map(|m| m.content.len() + m.images.len() * 4000)
            .sum::<usize>();
    (chars / 4) as u64
}

fn truncated(text: &str, limit: usize) -> String {
    match text.char_indices().nth(limit) {
        Some((at, _)) => format!("{}…", &text[..at]),
        None => text.to_string(),
    }
}

/// How the model's reply is replayed to it on the next step.
fn replay(response: &ChatResponse) -> String {
    let mut parts = Vec::new();
    if !response.text.is_empty() {
        parts.push(response.text.clone());
    }
    for call in &response.tool_calls {
        parts.push(format!(
            "Called {} {}",
            call.name,
            truncated(&call.arguments.to_string(), 4000)
        ));
    }
    if parts.is_empty() {
        "(tool call)".into()
    } else {
        parts.join("\n")
    }
}

fn signature(response: &ChatResponse) -> String {
    let calls: Vec<String> = response
        .tool_calls
        .iter()
        .map(|c| format!("{}{}", c.name, c.arguments))
        .collect();
    format!("{}\n{}", response.text, calls.join("\n"))
}

/// Spend limits of one turn.
struct Budget {
    role_cap: f64,
    turn_cap: f64,
    session_left: f64,
    asset_cap: f64,
    chat: f64,
    assets: f64,
}

impl Budget {
    fn total(&self) -> f64 {
        self.chat + self.assets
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

/// Asks the vision reviewer about a render. `None` means nothing to fix, or no review.
async fn review(
    routing: &Routing,
    secrets: &dyn SecretStore,
    host: &dyn TurnHost,
    commands: &[Command],
    prompt: &str,
    budget: &mut Budget,
) -> Option<String> {
    let config = routing
        .roles
        .get(&Role::VisionReviewer)
        .filter(|c| !c.model.is_empty())?;
    let clients: Vec<(ModelRef, HttpProvider)> = routing
        .chain(Role::VisionReviewer)
        .into_iter()
        .filter_map(|target| {
            let (client, _) = keyed_client(routing, secrets, &target).ok()?.ok()?;
            Some((target, client))
        })
        .collect();
    if clients.is_empty() {
        return None;
    }
    let image = host.render(commands).await?;
    for (target, client) in clients {
        let mut message = Message::user(format!("The request: {prompt}"));
        message.images.push(image.clone());
        let request = ChatRequest {
            system: REVIEW_SYSTEM.into(),
            messages: vec![message],
            model: target.model.clone(),
            temperature: routing.temperature(&target.model, config.temperature),
            max_tokens: config.max_tokens,
            tools: Vec::new(),
        };
        let projected = routing.cost(
            &target,
            estimate_tokens(&request),
            u64::from(config.max_tokens),
        );
        if projected > config.turn_budget_usd || budget.total() + projected > budget.turn_cap {
            return None;
        }
        if let Ok(response) = client.complete(&request, &|_| {}).await {
            let cost = routing.cost(&target, response.input_tokens, response.output_tokens);
            budget.assets += cost;
            host.charge(cost);
            let said = response.text.trim();
            let passed = said.is_empty() || said.to_ascii_uppercase().starts_with("PASS");
            return (!passed).then(|| truncated(said, 1200));
        }
    }
    None
}

/// What a turn has produced so far.
#[derive(Default)]
struct Work {
    commands: Vec<Command>,
    reply: String,
    title: Option<String>,
    assets: Vec<AssetStep>,
    requested: Vec<assets::AssetRequest>,
}

impl Work {
    fn anything(&self) -> bool {
        !self.commands.is_empty() || !self.assets.is_empty()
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

    fn proposal(
        self,
        target: ModelRef,
        budget: &Budget,
        attempts: u32,
        note: Option<&str>,
    ) -> Proposal {
        let reply = self.finished_reply(note);
        let title = self.title.clone().or_else(|| assets::title(&self.assets));
        Proposal {
            commands: self.commands,
            reply,
            title,
            target,
            cost_usd: budget.total(),
            attempts,
            assets: self.assets,
        }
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
    let config = routing
        .roles
        .get(&role)
        .filter(|c| !c.model.is_empty())
        .ok_or_else(|| AgentError::Unavailable("no model is assigned to this role".into()))?;
    let cap = config.turn_budget_usd.min(routing.budgets.turn_cap_usd);
    let chain = routing.chain(role);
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
        chat: 0.0,
        assets: 0.0,
    };
    let (script_name, script) = host.main_script();
    let mut instructions = tooling::instructions(config.tool_mode, &script_name);
    if pipeline.is_some() {
        instructions.push(' ');
        instructions.push_str(&tooling::asset_instructions(config.tool_mode));
    }
    let system = format!(
        "You are the artist's assistant in a 3D studio. You build and animate the open scene. \
         {instructions}\n\nScene snapshot:\n{}\n\n{script_name}:\n{script}",
        host.scene_summary(),
    );

    let max_tokens_floor = config
        .max_tokens_floor
        .unwrap_or(config.max_tokens)
        .min(config.max_tokens);
    let retries = if config.verify_retry {
        config.max_retries
    } else {
        0
    };
    let mut work = Work::default();
    let mut unavailable = Vec::new();
    let mut failures = Vec::new();
    for target in chain {
        let (client, label) = match keyed_client(routing, secrets, &target)? {
            Ok(found) => found,
            Err(reason) => {
                unavailable.push(reason);
                continue;
            }
        };
        let mut messages = host.history();
        messages.push(Message::user(prompt));
        let mut failed = 0;
        let mut last_done: Option<String> = None;
        let mut reviewed = false;
        let mut note: Option<String> = None;
        let mut last_problem: Option<String> = None;
        for step in 0..MAX_STEPS + retries {
            let mut tools = Vec::new();
            if config.tool_mode == ToolMode::NativeJson {
                tools.push(tooling::tool_spec());
                if pipeline.is_some() {
                    tools.push(tooling::asset_tool_spec());
                }
            }
            let mut request = ChatRequest {
                system: system.clone(),
                messages: messages.clone(),
                model: target.model.clone(),
                temperature: routing.temperature(&target.model, config.temperature),
                max_tokens: config.max_tokens,
                tools,
            };
            let input = estimate_tokens(&request);
            if let Some(affordable) = routing.affordable_output(&target, input, budget.remaining())
            {
                // One token under, so rounding cannot push the estimate past a cap.
                let affordable = u32::try_from(affordable.saturating_sub(1)).unwrap_or(u32::MAX);
                request.max_tokens = affordable.clamp(max_tokens_floor, config.max_tokens);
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
            let response = match client.complete(&request, on_delta).await {
                Ok(response) => response,
                Err(error) => {
                    let message = format!("{label}: {error}");
                    if work.anything() {
                        note = Some(message);
                    } else {
                        match error {
                            ProviderError::Protocol(_) => failures.push(message),
                            _ => unavailable.push(message),
                        }
                    }
                    break;
                }
            };
            let cost = routing.cost(&target, response.input_tokens, response.output_tokens);
            budget.chat += cost;
            host.charge(cost);
            // A model that repeats its last successful step has nothing left to do.
            let repeat = signature(&response);
            if last_done.as_deref() == Some(repeat.as_str()) {
                break;
            }

            let mut created = Vec::new();
            let mut invalid_asset = None;
            if let Some(pipeline) = pipeline {
                match tooling::asset_calls(config.tool_mode, &response) {
                    Ok(calls) => {
                        for call in calls {
                            if work.assets.len() >= MAX_ASSETS_PER_TURN {
                                break;
                            }
                            if work.requested.contains(&call) {
                                continue;
                            }
                            work.requested.push(call.clone());
                            let step = pipeline.generate(&call, budget.for_asset()).await;
                            let cost = step.cost_usd.unwrap_or(0.0);
                            budget.assets += cost;
                            host.charge(cost);
                            created.push(step.clone());
                            work.assets.push(step);
                        }
                    }
                    Err(error) => invalid_asset = Some(error),
                }
            }

            let edits = tooling::has_edits(config.tool_mode, &response);
            let saved = created
                .iter()
                .any(|s| matches!(s.status, AssetStatus::Generated | AssetStatus::Cached));
            let mut problem = invalid_asset;
            let mut finished = false;
            let mut applied = 0;
            if problem.is_none() && edits {
                match tooling::parse(config.tool_mode, &response, &script_name) {
                    Ok(Parsed {
                        commands,
                        reply,
                        title,
                        done,
                    }) => {
                        let mut all = work.commands.clone();
                        all.extend(commands.iter().cloned());
                        if all.len() > MAX_TURN_COMMANDS {
                            problem = Some(format!("at most {MAX_TURN_COMMANDS} edits per turn"));
                        } else {
                            match host.preview(&all) {
                                Ok(report) if report.passed => {
                                    applied = commands.len();
                                    work.commands = all;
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
            } else if problem.is_none() && created.is_empty() {
                let said = tooling::prose(&response);
                if work.anything() {
                    if !said.is_empty() {
                        work.reply = said;
                    }
                    finished = true;
                } else {
                    problem = Some(match config.tool_mode {
                        ToolMode::NativeJson => "the model did not call the edit tool".into(),
                        ToolMode::XmlFallback => "no edits were proposed".into(),
                        ToolMode::CodePatchOnly => "no code block in the reply".into(),
                    });
                }
            } else if problem.is_none() && !saved {
                // Every image request failed, so there is nothing more to build on.
                break;
            }

            let cut_off = response.truncated
                && response.tool_calls.is_empty()
                && applied == 0
                && created.is_empty();
            if cut_off {
                problem = Some(cut_off_message(
                    config.tool_mode,
                    request.max_tokens,
                    config.max_tokens,
                ));
            }

            if let Some(problem) = problem {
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
                    messages.push(Message::model("(cut off at the output limit)"));
                    messages.push(Message::user(CUT_OFF_RETRY));
                } else {
                    messages.push(Message::model(replay(&response)));
                    messages.push(Message::user(format!(
                        "That did not work: {problem}. Send corrected edits."
                    )));
                }
                last_problem = Some(problem);
                continue;
            }
            last_done = Some(repeat);

            if finished {
                if !reviewed && config.verify_retry && !work.commands.is_empty() {
                    reviewed = true;
                    if let Some(fixes) =
                        review(routing, secrets, host, &work.commands, prompt, &mut budget).await
                    {
                        messages.push(Message::model(replay(&response)));
                        messages.push(Message::user(format!(
                            "A review of the rendered frame suggests: {fixes}\nApply the fixes \
                             that matter, then reply with a short summary."
                        )));
                        continue;
                    }
                }
                break;
            }
            // Small local models answer in one go once they have edited.
            if config.tool_mode != ToolMode::NativeJson && edits {
                break;
            }
            if step + 1 >= MAX_STEPS {
                note = Some(format!("the limit of {MAX_STEPS} steps was reached"));
                break;
            }
            let mut results = Vec::new();
            if applied > 0 {
                results.push(format!("Applied {applied} edits."));
            }
            if !created.is_empty() {
                results.push(assets::describe(&created));
            }
            results.push(
                "Now apply any scene edits the request still needs. If it is complete, reply \
                 with a short summary and no tool calls."
                    .into(),
            );
            messages.push(Message::model(replay(&response)));
            messages.push(Message::user(results.join(" ")));
        }
        // Another model would ask for the same images again.
        if work.anything() {
            return Ok(work.proposal(target, &budget, failed + 1, note.as_deref()));
        }
    }
    if failures.is_empty() {
        Err(AgentError::Unavailable(unavailable.join("; ")))
    } else {
        Err(AgentError::Failed(failures.join("; ")))
    }
}
