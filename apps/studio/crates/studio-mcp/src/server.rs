//! MCP tools. Every write goes through the same command bus as the UI.

use rmcp::handler::server::ServerHandler;
use rmcp::model::{
    CallToolRequestParams, CallToolResponse, CallToolResult, ContentBlock, Implementation,
    ListToolsResult, PaginatedRequestParams, ServerCapabilities, ServerConfig, Tool,
};
use rmcp::service::{RequestContext, RoleServer};
use serde_json::{Map, Value, json};
use std::sync::{Arc, Mutex};
use studio_cmd::{Command, Studio, TurnRequest, TurnStatus};

pub type SharedStudio = Arc<Mutex<Studio>>;
pub type ChangeHook = Arc<dyn Fn() + Send + Sync>;

#[derive(Clone)]
pub struct MotionServer {
    studio: SharedStudio,
    on_change: ChangeHook,
}

fn schema(value: Value) -> Arc<Map<String, Value>> {
    Arc::new(value.as_object().cloned().unwrap_or_default())
}

fn tools() -> Vec<Tool> {
    let none = || schema(json!({"type": "object", "properties": {}}));
    let commands = studio_cmd::command_schema();
    let apply = json!({
        "type": "object",
        "required": ["ops"],
        "properties": {
            "title": {"type": "string"},
            "ops": {"type": "array", "maxItems": 64, "items": commands},
        },
    });
    vec![
        Tool::new(
            "scene_inspect",
            "Objects, materials, post settings, branch and selection",
            none(),
        ),
        Tool::new(
            "scene_apply_ops",
            "Apply typed commands as one undoable, verified turn",
            schema(apply),
        ),
        Tool::new(
            "scene_patch_ts",
            "Replace a scene script and apply the values it sets",
            schema(json!({
                "type": "object",
                "required": ["file", "source"],
                "properties": {"file": {"type": "string"}, "source": {"type": "string"}},
            })),
        ),
        Tool::new("scene_verify", "Run geometry and lighting checks", none()),
        Tool::new("history_undo", "Undo the last step", none()),
        Tool::new("history_redo", "Redo the last undone step", none()),
        Tool::new(
            "history_branch",
            "Create a branch from the current scene and switch to it",
            schema(json!({
                "type": "object",
                "required": ["name"],
                "properties": {"name": {"type": "string"}},
            })),
        ),
        Tool::new("selection_get", "The selected object", none()),
        Tool::new("command_schema", "JSON Schema of every command", none()),
    ]
}

impl MotionServer {
    pub fn new(studio: SharedStudio, on_change: ChangeHook) -> Self {
        Self { studio, on_change }
    }

    /// Runs one tool. `Ok` carries the JSON result, `Err` a message for the caller.
    pub fn run(&self, name: &str, args: &Value) -> Result<Value, String> {
        let mut studio = self
            .studio
            .lock()
            .map_err(|_| "the project is unavailable".to_string())?;
        let text = |key: &str| {
            args[key]
                .as_str()
                .map(str::to_string)
                .ok_or_else(|| format!("`{key}` is required"))
        };
        let mut changed = false;
        let result = match name {
            "scene_inspect" => {
                let snapshot = studio.snapshot();
                json!({
                    "project": snapshot.document.name,
                    "branch": snapshot.branch,
                    "selection": snapshot.selection,
                    "objects": snapshot.document.objects,
                    "materials": snapshot.document.materials,
                    "post": snapshot.document.post,
                    "environment": snapshot.document.environment,
                    "activeCamera": snapshot.document.active_camera,
                    "timeline": snapshot.document.timeline,
                    "scripts": snapshot.document.scripts.iter().map(|s| &s.name).collect::<Vec<_>>(),
                })
            }
            "selection_get" => json!({ "selection": studio.selection() }),
            "scene_verify" => json!(studio.verify()),
            "command_schema" => studio_cmd::command_schema(),
            "scene_apply_ops" | "scene_patch_ts" => {
                let commands = if name == "scene_patch_ts" {
                    vec![Command::UpdateSceneScript {
                        file: text("file")?,
                        source: text("source")?,
                    }]
                } else {
                    serde_json::from_value::<Vec<Command>>(args["ops"].clone())
                        .map_err(|e| e.to_string())?
                };
                if commands.len() > 64 {
                    return Err("at most 64 operations per turn".into());
                }
                // Listed in an existing conversation so the person sees the diff and can revert it.
                let thread = match studio.snapshot().threads.first() {
                    Some(thread) => thread.id.clone(),
                    None => studio.create_thread("MCP client"),
                };
                let turn = studio.run_turn(TurnRequest {
                    thread,
                    prompt: "MCP client edit".into(),
                    reply: "Applied.".into(),
                    commands,
                    title: args["title"].as_str().map(str::to_string),
                    provider: "mcp client".into(),
                    verify_source: "local rules".into(),
                    cost_usd: 0.0,
                    assets: Vec::new(),
                    memory: Default::default(),
                    ..Default::default()
                });
                if turn.status == TurnStatus::Rejected {
                    return Err(turn.reply);
                }
                changed = true;
                json!(turn)
            }
            "history_undo" => {
                let label = studio.undo().ok_or("nothing to undo")?;
                changed = true;
                json!({ "undone": label })
            }
            "history_redo" => {
                let label = studio.redo().ok_or("nothing to redo")?;
                changed = true;
                json!({ "redone": label })
            }
            "history_branch" => {
                let name = text("name")?;
                studio
                    .dispatch(Command::CreateBranch { name: name.clone() }, None)
                    .map_err(|e| e.to_string())?;
                changed = true;
                json!({ "branch": name })
            }
            other => return Err(format!("unknown tool `{other}`")),
        };
        drop(studio);
        if changed {
            (self.on_change)();
        }
        Ok(result)
    }
}

impl ServerHandler for MotionServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new(
                "motion-studio",
                env!("CARGO_PKG_VERSION"),
            ))
            .with_instructions("Inspect and edit the open Motion Studio scene.")
    }

    async fn list_tools(
        &self,
        _request: Option<PaginatedRequestParams>,
        _context: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, rmcp::ErrorData> {
        Ok(ListToolsResult::with_all_items(tools()))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        _context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, rmcp::ErrorData> {
        let args = Value::Object(request.arguments.unwrap_or_default());
        let result = match self.run(&request.name, &args) {
            Ok(value) => CallToolResult::success(vec![ContentBlock::text(value.to_string())]),
            Err(message) => CallToolResult::error(vec![ContentBlock::text(message)]),
        };
        Ok(result.into())
    }
}
