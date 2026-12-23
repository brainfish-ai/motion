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
    pub active_preset: String,
    pub providers: Vec<ProviderConfig>,
    /// USD per million input and output tokens.
    pub pricing: BTreeMap<String, [f64; 2]>,
    pub roles: BTreeMap<Role, RoleConfig>,
    pub budgets: Budgets,
    pub permissions: Permissions,
}

/// Applied to models without a listed price, so budgets stay conservative.
const UNKNOWN_PRICE: [f64; 2] = [4.0, 20.0];

impl Default for Routing {
    fn default() -> Self {
        serde_json::from_str(DEFAULT_ROUTING).expect("default routing parses")
    }
}

/// Short numeric tweaks go to the fast patcher; open-ended requests go to the planner.
pub fn role_for(prompt: &str) -> Role {
    let tweak = prompt.len() <= 90 && prompt.chars().any(|c| c.is_ascii_digit());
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

    pub fn price(&self, target: &ModelRef) -> [f64; 2] {
        if target.provider == "ollama" {
            return [0.0, 0.0];
        }
        self.pricing
            .get(&format!("{}@{}", target.model, target.provider))
            .or_else(|| self.pricing.get(&target.model))
            .copied()
            .unwrap_or(UNKNOWN_PRICE)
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
    }
}
