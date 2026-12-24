//! Which model serves which role. Defaults are shared with the frontend through
//! `defaults/routing.json`. Routing never contains credentials.

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Component, Path};

pub const DEFAULT_ROUTING: &str = include_str!("../defaults/routing.json");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderKind {
    OpenaiCompatible,
    Anthropic,
    Gemini,
}

/// Which route an OpenAI-compatible endpoint generates images on.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageEndpoint {
    #[default]
    ChatCompletions,
    ImagesGenerations,
}

/// How an endpoint accepts the output aspect ratio and resolution.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImageSizing {
    #[default]
    None,
    ImageConfig,
    GoogleProviderOptions,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImageApi {
    #[serde(default)]
    pub endpoint: ImageEndpoint,
    #[serde(default)]
    pub sizing: ImageSizing,
    /// Leaves `temperature` out of chat requests, for gateways that reject it
    /// next to `max_tokens`. Unset means `false`, and is kept distinct from an
    /// explicit `false` so a migration never overrides that choice.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub omit_temperature: Option<bool>,
}

/// The request field an endpoint takes reasoning effort in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EffortStyle {
    /// `output_config.effort`
    OutputConfig,
    /// `reasoning_effort`
    ReasoningEffort,
    /// `reasoning.effort`
    ReasoningObject,
    /// `generationConfig.thinkingConfig.thinkingLevel`
    ThinkingLevel,
}

/// Where an endpoint takes `cache_control` prompt cache breakpoints.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PromptCache {
    /// On a content block.
    ContentBlock,
    /// On the message object.
    Message,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProviderConfig {
    pub id: String,
    pub label: String,
    pub short: String,
    pub kind: ProviderKind,
    pub base_url: String,
    pub needs_key: bool,
    pub icon: String,
    pub models: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_api: Option<ImageApi>,
    /// Route the connection test calls. Some gateways list models without checking the key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key_check_path: Option<String>,
    /// Chat requests send `max_completion_tokens` and no `temperature`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_completion_tokens: Option<bool>,
    /// Unset means no reasoning effort is sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort_style: Option<EffortStyle>,
    /// Unset means no cache breakpoints are sent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt_cache: Option<PromptCache>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Planner,
    FastCoder,
    VisionReviewer,
    AssetGen,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ToolMode {
    NativeJson,
    XmlFallback,
    CodePatchOnly,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ModelRef {
    pub provider: String,
    pub model: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RoleConfig {
    pub provider: String,
    pub model: String,
    pub tool_mode: ToolMode,
    pub fallback: Vec<ModelRef>,
    pub temperature: f64,
    pub max_tokens: u32,
    /// When set, a request may ask for fewer than `max_tokens` output tokens so that it
    /// fits the turn budget, but never fewer than this.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_tokens_floor: Option<u32>,
    /// The output cap for one retry of a step whose reply reached `max_tokens`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_tokens_on_length: Option<u32>,
    pub context_window: u32,
    /// Prompt tokens to stay under. Unset means `context_window` times the
    /// harness compaction ratio.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_budget_tokens: Option<u32>,
    /// Earlier turns sent in full. Unset means the harness value.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub history_turns: Option<u32>,
    pub turn_budget_usd: f64,
    pub verify_retry: bool,
    pub max_retries: u32,
    pub effort: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Budgets {
    pub turn_cap_usd: f64,
    pub session_cap_usd: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RetryPolicy {
    /// Extra attempts on the same model after a transient failure.
    pub max_retries: u32,
    pub base_delay_ms: u64,
    pub max_delay_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LoopGuardConfig {
    /// Recent steps the guard looks at.
    pub window: u32,
    /// The longest repeating cycle of steps it detects.
    pub max_cycle: u32,
    pub warn_repeats: u32,
    pub stop_repeats: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NotesConfig {
    /// Where project notes live, relative to the project folder.
    pub path: String,
    pub max_lines: u32,
    pub max_bytes: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LedgerConfig {
    pub max_asks: u32,
    pub max_findings: u32,
    /// Longest line a summarised ask or finding takes.
    pub max_line_chars: u32,
    /// Prompts that carry on an earlier ask instead of starting a new one.
    pub continuations: Vec<String>,
    /// Words that mark a sentence as a constraint the user set.
    pub constraint_markers: Vec<String>,
}

/// Limits of the agent loop and of what it sends.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Harness {
    pub history_turns: u32,
    /// Share of a model's context window the prompt may fill.
    pub compaction_ratio: f64,
    /// How far reported prompt usage may move the token estimate, down and up.
    pub token_ratio_range: [f64; 2],
    /// Extra weight a prompt cache write carries against the budget.
    pub cache_write_premium: f64,
    pub inspect_max_chars: u32,
    pub retry: RetryPolicy,
    pub loop_guard: LoopGuardConfig,
    pub notes: NotesConfig,
    pub ledger: LedgerConfig,
}

fn shipped_harness() -> Value {
    serde_json::from_str::<Value>(DEFAULT_ROUTING).expect("default routing parses")["harness"]
        .take()
}

impl Default for Harness {
    fn default() -> Self {
        serde_json::from_value(shipped_harness()).expect("default harness parses")
    }
}

fn overlay(base: &mut Value, over: Value) {
    match (base, over) {
        (Value::Object(base), Value::Object(over)) => {
            for (key, value) in over {
                overlay(base.entry(key).or_insert(Value::Null), value);
            }
        }
        (base, over) => *base = over,
    }
}

/// A saved harness section may set only some values. The rest stay as shipped.
fn saved_harness<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Harness, D::Error> {
    let mut merged = shipped_harness();
    overlay(&mut merged, Value::deserialize(deserializer)?);
    serde_json::from_value(merged).map_err(serde::de::Error::custom)
}

impl Harness {
    fn validate(&self) -> Result<(), String> {
        let guard = &self.loop_guard;
        let checks = [
            (self.history_turns >= 1, "history_turns must be at least 1"),
            (
                self.compaction_ratio > 0.0 && self.compaction_ratio <= 1.0,
                "compaction_ratio must be above 0 and at most 1",
            ),
            (
                self.token_ratio_range[0] > 0.0
                    && self.token_ratio_range[0] <= 1.0
                    && self.token_ratio_range[1] >= 1.0,
                "token_ratio_range must run from above 0 and at most 1, to at least 1",
            ),
            (
                self.cache_write_premium.is_finite() && self.cache_write_premium >= 1.0,
                "cache_write_premium must be 1 or more",
            ),
            (
                self.retry.max_retries <= 10,
                "at most 10 same-model retries",
            ),
            (
                self.retry.max_delay_ms <= 120_000
                    && self.retry.base_delay_ms <= self.retry.max_delay_ms,
                "retry delays must be at most 120000 ms, base no more than max",
            ),
            (
                guard.warn_repeats >= 2 && guard.stop_repeats >= guard.warn_repeats,
                "loop guard: warn at 2 or more, stop at or after the warning",
            ),
            (
                guard.max_cycle >= 1 && guard.window >= guard.stop_repeats && guard.window <= 1000,
                "loop guard: the window must hold the stop count",
            ),
            (
                self.notes.max_lines > 0 && self.notes.max_bytes > 0,
                "notes caps must be above zero",
            ),
            (
                is_inside(&self.notes.path),
                "the notes path must stay inside the project folder",
            ),
        ];
        match checks.iter().find(|(ok, _)| !ok) {
            Some((_, problem)) => Err(problem.to_string()),
            None => Ok(()),
        }
    }
}

/// Whether `path` is relative and never climbs out of the folder it is joined to.
pub fn is_inside(path: &str) -> bool {
    !path.is_empty()
        && !path.contains('\\')
        && Path::new(path)
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Permissions {
    pub network_tools: bool,
    pub shell_tools: bool,
    pub mcp_http: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Routing {
    /// Schema revision of a saved file, used to migrate older ones.
    #[serde(default)]
    pub version: u32,
    pub active_preset: String,
    pub providers: Vec<ProviderConfig>,
    /// USD per million input and output tokens.
    pub pricing: BTreeMap<String, [f64; 2]>,
    /// Display names for model IDs.
    #[serde(default)]
    pub model_labels: BTreeMap<String, String>,
    /// Models that reject `temperature`, so chat requests leave it out.
    #[serde(default)]
    pub models_without_temperature: Vec<String>,
    /// Models that reject a reasoning effort, so requests leave it out.
    #[serde(default)]
    pub models_without_effort: Vec<String>,
    /// `width:height` shapes the image models accept.
    #[serde(default)]
    pub image_aspect_ratios: Vec<String>,
    pub roles: BTreeMap<Role, RoleConfig>,
    pub budgets: Budgets,
    #[serde(default, deserialize_with = "saved_harness")]
    pub harness: Harness,
    pub permissions: Permissions,
}

/// A role as a previous release shipped it, used to tell untouched choices from edits.
#[derive(Debug, Clone, Deserialize)]
struct Superseded {
    provider: String,
    model: String,
    fallback: Vec<ModelRef>,
    #[serde(default)]
    max_tokens: Option<u32>,
    #[serde(default)]
    turn_budget_usd: Option<f64>,
}

fn superseded_roles() -> BTreeMap<Role, Superseded> {
    #[derive(Deserialize)]
    struct File {
        superseded_roles: BTreeMap<Role, Superseded>,
    }
    serde_json::from_str::<File>(DEFAULT_ROUTING)
        .expect("default routing parses")
        .superseded_roles
}

fn superseded_turn_cap() -> f64 {
    #[derive(Deserialize)]
    struct File {
        superseded_turn_cap_usd: f64,
    }
    serde_json::from_str::<File>(DEFAULT_ROUTING)
        .expect("default routing parses")
        .superseded_turn_cap_usd
}

/// Applied to models without a listed price, so budgets stay conservative.
const UNKNOWN_PRICE: [f64; 2] = [4.0, 20.0];

impl Default for Routing {
    fn default() -> Self {
        serde_json::from_str(DEFAULT_ROUTING).expect("default routing parses")
    }
}

/// Words that ask for something new to be built, which needs the planner even when the
/// prompt is short and has numbers in it.
const BUILD_WORDS: [&str; 9] = [
    "create",
    "build",
    "design",
    "animate",
    "ad",
    "advert",
    "commercial",
    "video",
    "scene",
];

/// Short numeric tweaks go to the fast patcher; open-ended requests go to the planner.
pub fn role_for(prompt: &str) -> Role {
    let lower = prompt.to_lowercase();
    let builds = lower
        .split(|c: char| !c.is_alphanumeric())
        .any(|word| BUILD_WORDS.contains(&word));
    let tweak = !builds && prompt.len() <= 90 && prompt.chars().any(|c| c.is_ascii_digit());
    if tweak {
        Role::FastCoder
    } else {
        Role::Planner
    }
}

impl Routing {
    pub fn provider(&self, id: &str) -> Option<&ProviderConfig> {
        self.providers.iter().find(|p| p.id == id)
    }

    /// The role's primary model followed by its fallbacks. Empty when unassigned.
    pub fn chain(&self, role: Role) -> Vec<ModelRef> {
        let Some(config) = self.roles.get(&role) else {
            return Vec::new();
        };
        std::iter::once(ModelRef {
            provider: config.provider.clone(),
            model: config.model.clone(),
        })
        .chain(config.fallback.iter().cloned())
        .filter(|r| !r.provider.is_empty() && !r.model.is_empty())
        .collect()
    }

    /// Brings a routing saved by an older release up to date. Choices the user
    /// already made are kept.
    pub fn migrate(mut self) -> Self {
        let defaults = Self::default();
        if self.version >= defaults.version {
            return self;
        }
        // Each step runs only for configs older than the release that added it,
        // so later choices such as a cleared role are not undone.
        if self.version < 2 {
            self.add_asset_generation(&defaults);
        }
        self.add_request_options(&defaults);
        if self.version < 4 {
            self.add_scene_authoring(&defaults);
        }
        if self.version < 5 {
            self.add_reasoning_headroom(&defaults);
        }
        if self.version < 6 {
            self.raise_turn_budget(&defaults);
        }
        if self.version < 7 {
            self.add_harness_options(&defaults);
        }
        self.version = defaults.version;
        self
    }

    fn add_asset_generation(&mut self, defaults: &Self) {
        for provider in &defaults.providers {
            match self.providers.iter_mut().find(|p| p.id == provider.id) {
                None => self.providers.push(provider.clone()),
                Some(saved) if saved.base_url == provider.base_url => {
                    saved.image_api = saved.image_api.or(provider.image_api);
                    if saved.key_check_path.is_none() {
                        saved.key_check_path.clone_from(&provider.key_check_path);
                    }
                }
                Some(_) => {}
            }
        }
        for (model, price) in &defaults.pricing {
            self.pricing.entry(model.clone()).or_insert(*price);
        }
        for (model, label) in &defaults.model_labels {
            self.model_labels
                .entry(model.clone())
                .or_insert_with(|| label.clone());
        }
        for target in defaults.chain(Role::AssetGen) {
            if let Some(provider) = self.providers.iter_mut().find(|p| p.id == target.provider)
                && !provider.models.contains(&target.model)
            {
                provider.models.push(target.model);
            }
        }
        if let Some(default) = defaults.roles.get(&Role::AssetGen) {
            let saved = self.roles.get(&Role::AssetGen);
            if saved.is_none_or(|c| c.provider.is_empty() && c.model.is_empty()) {
                let mut config = default.clone();
                if let Some(saved) = saved {
                    config.temperature = saved.temperature;
                    config.turn_budget_usd = saved.turn_budget_usd;
                    config.effort.clone_from(&saved.effort);
                }
                self.roles.insert(Role::AssetGen, config);
            }
        }
    }

    /// Version 4: gateway chat models and their fallbacks. A role's fallbacks are
    /// only replaced while they are the ones the previous release shipped.
    fn add_scene_authoring(&mut self, defaults: &Self) {
        for provider in &defaults.providers {
            if let Some(saved) = self
                .providers
                .iter_mut()
                .find(|p| p.id == provider.id && p.base_url == provider.base_url)
            {
                for model in &provider.models {
                    if !saved.models.contains(model) {
                        saved.models.push(model.clone());
                    }
                }
                saved.max_completion_tokens = saved
                    .max_completion_tokens
                    .or(provider.max_completion_tokens);
            }
        }
        for (model, price) in &defaults.pricing {
            self.pricing.entry(model.clone()).or_insert(*price);
        }
        for (model, label) in &defaults.model_labels {
            self.model_labels
                .entry(model.clone())
                .or_insert_with(|| label.clone());
        }
        for model in &defaults.models_without_temperature {
            if !self.models_without_temperature.contains(model) {
                self.models_without_temperature.push(model.clone());
            }
        }
        for (role, old) in superseded_roles() {
            let local = self
                .roles
                .get(&role)
                .and_then(|c| self.provider(&c.provider))
                .is_some_and(|p| !p.needs_key);
            let (Some(saved), Some(current)) =
                (self.roles.get_mut(&role), defaults.roles.get(&role))
            else {
                continue;
            };
            let primary = saved.provider == old.provider && saved.model == old.model;
            // A role moved to a local model keeps its choice not to reach further.
            if saved.fallback == old.fallback && (primary || !local) {
                saved.fallback.clone_from(&current.fallback);
            }
        }
    }

    /// Version 5: room for reasoning planners and the image shapes list. A role's
    /// output cap is only raised while it is the one the previous release shipped.
    fn add_reasoning_headroom(&mut self, defaults: &Self) {
        for (role, old) in superseded_roles() {
            let (Some(saved), Some(current)) =
                (self.roles.get_mut(&role), defaults.roles.get(&role))
            else {
                continue;
            };
            if old.max_tokens == Some(saved.max_tokens) {
                saved.max_tokens = current.max_tokens;
                saved.max_tokens_floor = saved.max_tokens_floor.or(current.max_tokens_floor);
            }
        }
        if self.image_aspect_ratios.is_empty() {
            self.image_aspect_ratios
                .clone_from(&defaults.image_aspect_ratios);
        }
    }

    /// Version 6: a larger turn budget for planning. A limit is only raised while it
    /// is the one the previous release shipped.
    fn raise_turn_budget(&mut self, defaults: &Self) {
        for (role, old) in superseded_roles() {
            let (Some(saved), Some(current)) =
                (self.roles.get_mut(&role), defaults.roles.get(&role))
            else {
                continue;
            };
            if old.turn_budget_usd == Some(saved.turn_budget_usd) {
                saved.turn_budget_usd = current.turn_budget_usd;
            }
        }
        if self.budgets.turn_cap_usd == superseded_turn_cap() {
            self.budgets.turn_cap_usd = defaults.budgets.turn_cap_usd;
        }
    }

    /// Version 7: effort and cache fields for shipped endpoints, and the longer
    /// retry cap for roles still on the shipped output cap.
    fn add_harness_options(&mut self, defaults: &Self) {
        for provider in &defaults.providers {
            if let Some(saved) = self
                .providers
                .iter_mut()
                .find(|p| p.id == provider.id && p.base_url == provider.base_url)
            {
                saved.effort_style = saved.effort_style.or(provider.effort_style);
                saved.prompt_cache = saved.prompt_cache.or(provider.prompt_cache);
            }
        }
        for (role, current) in &defaults.roles {
            if let Some(saved) = self.roles.get_mut(role)
                && saved.max_tokens == current.max_tokens
            {
                saved.max_tokens_on_length =
                    saved.max_tokens_on_length.or(current.max_tokens_on_length);
            }
        }
    }

    /// Version 3: request quirks of a shipped endpoint, filled where unset.
    fn add_request_options(&mut self, defaults: &Self) {
        for provider in &defaults.providers {
            let saved = self
                .providers
                .iter_mut()
                .find(|p| p.id == provider.id && p.base_url == provider.base_url);
            if let (Some(api), Some(default)) =
                (saved.and_then(|p| p.image_api.as_mut()), provider.image_api)
            {
                api.omit_temperature = api.omit_temperature.or(default.omit_temperature);
            }
        }
    }

    pub fn price(&self, target: &ModelRef) -> [f64; 2] {
        // Endpoints that need no key run on this machine.
        if self
            .provider(&target.provider)
            .is_some_and(|p| !p.needs_key)
        {
            return [0.0, 0.0];
        }
        self.pricing
            .get(&format!("{}@{}", target.model, target.provider))
            .or_else(|| self.pricing.get(&target.model))
            .copied()
            .unwrap_or(UNKNOWN_PRICE)
    }

    /// The most output tokens `usd` pays for after the input, or `None` when output is free.
    pub fn affordable_output(&self, target: &ModelRef, input_tokens: u64, usd: f64) -> Option<u64> {
        let [_, output] = self.price(target);
        (output > 0.0).then(|| {
            let left = usd - self.cost(target, input_tokens, 0);
            (left.max(0.0) * 1.0e6 / output) as u64
        })
    }

    pub fn temperature(&self, model: &str, configured: f64) -> Option<f64> {
        (!self.models_without_temperature.iter().any(|m| m == model)).then_some(configured)
    }

    /// The reasoning effort to ask `model` for, or `None` to send nothing.
    pub fn effort(&self, model: &str, configured: &str) -> Option<String> {
        let configured = configured.trim();
        (!configured.is_empty() && !self.models_without_effort.iter().any(|m| m == model))
            .then(|| configured.to_string())
    }

    /// Prompt tokens a request for this role should stay under.
    pub fn context_budget(&self, config: &RoleConfig) -> u64 {
        config.context_budget_tokens.map_or_else(
            || (f64::from(config.context_window) * self.harness.compaction_ratio) as u64,
            u64::from,
        )
    }

    pub fn history_turns(&self, config: &RoleConfig) -> usize {
        config.history_turns.unwrap_or(self.harness.history_turns) as usize
    }

    pub fn cost(&self, target: &ModelRef, input_tokens: u64, output_tokens: u64) -> f64 {
        let [input, output] = self.price(target);
        (input_tokens as f64 * input + output_tokens as f64 * output) / 1.0e6
    }

    /// Rejects endpoints that would send a key over plain text to a remote host.
    pub fn validate(&self) -> Result<(), String> {
        for provider in &self.providers {
            let url = reqwest::Url::parse(&provider.base_url)
                .map_err(|_| format!("{}: invalid endpoint URL", provider.label))?;
            let loopback = matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
            match url.scheme() {
                "https" => {}
                "http" if loopback => {}
                _ => {
                    return Err(format!(
                        "{}: endpoints must use https, or http on localhost",
                        provider.label
                    ));
                }
            }
            if provider
                .key_check_path
                .as_ref()
                .is_some_and(|path| !path.starts_with('/'))
            {
                return Err(format!(
                    "{}: the key check path must start with /",
                    provider.label
                ));
            }
            if !url.username().is_empty() || url.password().is_some() {
                return Err(format!(
                    "{}: do not put credentials in URLs",
                    provider.label
                ));
            }
        }
        for (role, config) in &self.roles {
            if !config.turn_budget_usd.is_finite() || config.turn_budget_usd < 0.0 {
                return Err(format!("{role:?}: turn budget must be zero or more"));
            }
            if config.max_retries > 5 {
                return Err(format!("{role:?}: at most 5 retries"));
            }
            if config.context_budget_tokens == Some(0) || config.history_turns == Some(0) {
                return Err(format!(
                    "{role:?}: the context budget and history turns must be above zero"
                ));
            }
        }
        self.harness.validate()
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn routes_by_request_size() {
        assert_eq!(super::role_for("roughness 0.4"), super::Role::FastCoder);
        assert_eq!(
            super::role_for("make it feel like dusk"),
            super::Role::Planner
        );
        assert_eq!(
            super::role_for("create a 5 second ad for coke"),
            super::Role::Planner
        );
    }
}
