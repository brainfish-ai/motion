//! Proposes scene edits: fallback chain, budget cap and verify-and-retry.

use crate::assets::{self, AssetPipeline, MAX_ASSETS_PER_TURN};
use crate::provider::{
    ChatRequest, DeltaSink, HttpProvider, Message, ModelProvider, ProviderError,
};
use crate::routing::{ModelRef, Role, Routing, ToolMode};
use crate::secrets::{self, SecretStore};
use crate::tooling::{self, Parsed};
use std::sync::Mutex;
use studio_cmd::verify::VerifyReport;
use studio_cmd::{AssetStatus, AssetStep, Command, Studio};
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
    /// Chat and image spend together.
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
            .map(|m| m.content.len())
            .sum::<usize>();
    (chars / 4) as u64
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
    let asset_cap = routing
        .roles
        .get(&Role::AssetGen)
        .map_or(0.0, |c| c.turn_budget_usd)
        .min(routing.budgets.turn_cap_usd);
    let (script_name, script) = host.main_script();
    let mut instructions = tooling::instructions(config.tool_mode, &script_name);
    if pipeline.is_some() {
        instructions.push(' ');
        instructions.push_str(&tooling::asset_instructions(config.tool_mode));
    }
    let system = format!(
        "You edit a 3D studio scene. {instructions}\n\nScene summary:\n{}\n\n{script_name}:\n{script}",
        host.scene_summary(),
    );

    let mut spent = 0.0;
    let mut asset_spent = 0.0;
    let mut steps: Vec<AssetStep> = Vec::new();
    let mut requested = Vec::new();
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
        let mut attempt = 0;
        while attempt <= retries {
            let mut tools = Vec::new();
            if config.tool_mode == ToolMode::NativeJson {
                tools.push(tooling::tool_spec());
                if pipeline.is_some() {
                    tools.push(tooling::asset_tool_spec());
                }
            }
            let request = ChatRequest {
                system: system.clone(),
                messages: messages.clone(),
                model: target.model.clone(),
                temperature: config.temperature,
                max_tokens: config.max_tokens,
                tools,
            };
            let projected = routing.cost(
                &target,
                estimate_tokens(&request),
                u64::from(config.max_tokens),
            );
            if spent + projected > cap {
                if steps.is_empty() {
                    return Err(AgentError::Budget(cap));
                }
                failures.push(format!("turn budget of ${cap:.2} reached"));
                break;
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

            let mut created = Vec::new();
            let mut invalid_asset = None;
            if let Some(pipeline) = pipeline {
                match tooling::asset_calls(config.tool_mode, &response) {
                    Ok(calls) => {
                        for call in calls {
                            if steps.len() >= MAX_ASSETS_PER_TURN {
                                break;
                            }
                            if requested.contains(&call) {
                                continue;
                            }
                            requested.push(call.clone());
                            let budget = (asset_cap - asset_spent)
                                .min(routing.budgets.turn_cap_usd - spent - asset_spent);
                            let step = pipeline.generate(&call, budget).await;
                            let cost = step.cost_usd.unwrap_or(0.0);
                            asset_spent += cost;
                            host.charge(cost);
                            created.push(step.clone());
                            steps.push(step);
                        }
                    }
                    Err(error) => invalid_asset = Some(error),
                }
            }
            let edits = tooling::has_edits(config.tool_mode, &response);
            let saved = created
                .iter()
                .any(|s| matches!(s.status, AssetStatus::Generated | AssetStatus::Cached));
            // Give the model the saved paths before it edits the scene.
            let report_paths = saved && !edits;
            if !edits && !report_paths && !steps.is_empty() && invalid_asset.is_none() {
                let said = tooling::prose(&response);
                let reply = if !said.is_empty() && created.is_empty() {
                    said
                } else {
                    assets::describe(&steps)
                };
                return Ok(Proposal {
                    commands: Vec::new(),
                    reply,
                    title: assets::title(&steps),
                    target,
                    cost_usd: spent + asset_spent,
                    attempts: attempt + 1,
                    assets: steps,
                });
            }
            if report_paths {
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
                    content: format!(
                        "{} Now apply any scene edits the request still needs, or reply with a short summary.",
                        assets::describe(&created)
                    ),
                });
                // Reporting a tool result is not a retry. The asset limit bounds the loop.
                continue;
            }

            let parsed = match invalid_asset {
                Some(error) => Err(error),
                None => tooling::parse(config.tool_mode, &response, &script_name),
            };
            let problem = match parsed {
                Ok(Parsed {
                    commands,
                    mut reply,
                    title,
                }) => match host.preview(&commands) {
                    Ok(report) if report.passed => {
                        let missing: Vec<AssetStep> = steps
                            .iter()
                            .filter(|s| {
                                matches!(s.status, AssetStatus::NeedsKey | AssetStatus::Failed)
                            })
                            .cloned()
                            .collect();
                        if !missing.is_empty() {
                            reply = format!("{reply} {}", assets::describe(&missing));
                        }
                        return Ok(Proposal {
                            commands,
                            reply,
                            title,
                            target,
                            cost_usd: spent + asset_spent,
                            attempts: attempt + 1,
                            assets: steps,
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
            attempt += 1;
        }
        // Another model would ask for the same images again.
        if !steps.is_empty() {
            return Ok(Proposal {
                commands: Vec::new(),
                reply: format!(
                    "{} The scene was not edited: {}.",
                    assets::describe(&steps),
                    failures
                        .iter()
                        .chain(&unavailable)
                        .cloned()
                        .collect::<Vec<_>>()
                        .join("; ")
                ),
                title: assets::title(&steps),
                target,
                cost_usd: spent + asset_spent,
                attempts: attempt.max(1),
                assets: steps,
            });
        }
    }
    if failures.is_empty() {
        Err(AgentError::Unavailable(unavailable.join("; ")))
    } else {
        Err(AgentError::Failed(failures.join("; ")))
    }
}
