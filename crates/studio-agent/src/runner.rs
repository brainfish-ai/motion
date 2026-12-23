//! Proposes scene edits: fallback chain, budget cap and verify-and-retry.

use crate::provider::{
    ChatRequest, DeltaSink, HttpProvider, Message, ModelProvider, ProviderError,
};
use crate::routing::{ModelRef, Role, Routing, ToolMode};
use crate::secrets::{self, SecretStore};
use crate::tooling::{self, Parsed};
use std::sync::Mutex;
use studio_cmd::verify::VerifyReport;
use studio_cmd::{Command, Studio};
use studio_db::SceneStore;

/// What the agent may see and try, without being able to change the project.
pub trait TurnHost: Send + Sync {
    fn main_script(&self) -> (String, String);
    fn scene_summary(&self) -> String;
    /// Applies the commands to a throwaway copy and runs the scene checks.
    fn preview(&self, commands: &[Command]) -> Result<VerifyReport, String>;
    /// Called for every billed response, including ones that end in an error.
    fn charge(&self, _usd: f64) {}
}

/// A detached copy of the project used while a model is thinking.
pub struct SceneHost {
    scripts: (String, String),
    summary: String,
    fork: SceneStore,
    spent: Mutex<f64>,
}

impl SceneHost {
    pub fn new(studio: &Studio) -> Self {
        let store = studio.store().clone();
        let document = store.to_document();
        let main = document.main_script.clone();
        let source = store.script(&main).unwrap_or_default().to_string();
        let summary = serde_json::json!({
            "selection": studio.selection(),
            "objects": document.objects,
            "materials": document.materials,
            "post": document.post,
        })
        .to_string();
        Self {
            scripts: (main, source),
            summary,
            fork: store,
            spent: Mutex::new(0.0),
        }
    }

    pub fn spent(&self) -> f64 {
        *self.spent.lock().unwrap_or_else(|e| e.into_inner())
    }
}

impl TurnHost for SceneHost {
    fn main_script(&self) -> (String, String) {
        self.scripts.clone()
    }

    fn scene_summary(&self) -> String {
        self.summary.clone()
    }

    fn preview(&self, commands: &[Command]) -> Result<VerifyReport, String> {
        studio_cmd::engine::preview(&self.fork, commands).map_err(|e| e.to_string())
    }

    fn charge(&self, usd: f64) {
        *self.spent.lock().unwrap_or_else(|e| e.into_inner()) += usd;
    }
}

#[derive(Debug, Clone)]
pub struct Proposal {
    pub commands: Vec<Command>,
    pub reply: String,
    pub title: Option<String>,
    pub target: ModelRef,
    pub cost_usd: f64,
    pub attempts: u32,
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
            .map(|m| m.content.len())
            .sum::<usize>();
    (chars / 4) as u64
}

pub async fn propose(
    routing: &Routing,
    role: Role,
    secrets: &dyn SecretStore,
    host: &dyn TurnHost,
    prompt: &str,
    on_delta: DeltaSink<'_>,
) -> Result<Proposal, AgentError> {
    let config = routing
        .roles
        .get(&role)
        .filter(|c| !c.model.is_empty())
        .ok_or_else(|| AgentError::Unavailable("no model is assigned to this role".into()))?;
    let cap = config.turn_budget_usd.min(routing.budgets.turn_cap_usd);
    let chain: Vec<ModelRef> = std::iter::once(ModelRef {
        provider: config.provider.clone(),
        model: config.model.clone(),
    })
    .chain(config.fallback.iter().cloned())
    .collect();
    let (script_name, script) = host.main_script();
    let system = format!(
        "You edit a 3D studio scene. {}\n\nScene summary:\n{}\n\n{script_name}:\n{script}",
        tooling::instructions(config.tool_mode, &script_name),
        host.scene_summary(),
    );

    let mut spent = 0.0;
    let mut unavailable = Vec::new();
    let mut failures = Vec::new();
    for target in chain {
        let Some(provider) = routing.provider(&target.provider) else {
            unavailable.push(format!("{}: unknown provider", target.provider));
            continue;
        };
        let key = if provider.needs_key {
            match secrets.get(&secrets::account(provider)) {
                Ok(Some(key)) => Some(key),
                Ok(None) => {
                    unavailable.push(format!("{}: no API key", provider.label));
                    continue;
                }
                Err(e) => {
                    unavailable.push(format!("{}: {e}", provider.label));
                    continue;
                }
            }
        } else {
            None
        };
        let client =
            HttpProvider::new(provider, key).map_err(|e| AgentError::Failed(e.to_string()))?;
        let mut messages = vec![Message {
            from_model: false,
            content: prompt.to_string(),
        }];
        let retries = if config.verify_retry {
            config.max_retries
        } else {
            0
        };
        for attempt in 0..=retries {
            let request = ChatRequest {
                system: system.clone(),
                messages: messages.clone(),
                model: target.model.clone(),
                temperature: config.temperature,
                max_tokens: config.max_tokens,
                tool: (config.tool_mode == ToolMode::NativeJson).then(tooling::tool_spec),
            };
            let projected = routing.cost(
                &target,
                estimate_tokens(&request),
                u64::from(config.max_tokens),
            );
            if spent + projected > cap {
                return Err(AgentError::Budget(cap));
            }
            let response = match client.complete(&request, on_delta).await {
                Ok(response) => response,
                Err(error) => {
                    let note = format!("{}: {error}", provider.label);
                    match error {
                        ProviderError::Protocol(_) => failures.push(note),
                        _ => unavailable.push(note),
                    }
                    break;
                }
            };
            let cost = routing.cost(&target, response.input_tokens, response.output_tokens);
            spent += cost;
            host.charge(cost);
            let problem = match tooling::parse(config.tool_mode, &response, &script_name) {
                Ok(Parsed {
                    commands,
                    reply,
                    title,
                }) => match host.preview(&commands) {
                    Ok(report) if report.passed => {
                        return Ok(Proposal {
                            commands,
                            reply,
                            title,
                            target,
                            cost_usd: spent,
                            attempts: attempt + 1,
                        });
                    }
                    Ok(report) => format!(
                        "scene checks failed: {}",
                        report
                            .checks
                            .iter()
                            .filter(|c| c.tone == "fail")
                            .map(|c| format!("{} {}", c.label, c.value))
                            .collect::<Vec<_>>()
                            .join(", ")
                    ),
                    Err(error) => error,
                },
                Err(error) => error,
            };
            if attempt == retries {
                failures.push(format!("{}: {problem}", provider.label));
            }
            messages.push(Message {
                from_model: true,
                content: if response.text.is_empty() {
                    "(tool call)".into()
                } else {
                    response.text.clone()
                },
            });
            messages.push(Message {
                from_model: false,
                content: format!("That did not work: {problem}. Send corrected edits."),
            });
        }
    }
    if failures.is_empty() {
        Err(AgentError::Unavailable(unavailable.join("; ")))
    } else {
        Err(AgentError::Failed(failures.join("; ")))
    }
}
