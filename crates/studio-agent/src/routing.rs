//! Which model serves which role. Defaults are shared with the frontend through
//! `defaults/routing.json`. Routing never contains credentials.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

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
    pub context_window: u32,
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
    /// `width:height` shapes the image models accept.
    #[serde(default)]
    pub image_aspect_ratios: Vec<String>,
    pub roles: BTreeMap<Role, RoleConfig>,
    pub budgets: Budgets,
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
        }
        Ok(())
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
