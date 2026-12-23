//! How a model expresses scene edits in each tool mode.

use crate::provider::{ChatResponse, ToolSpec};
use crate::routing::ToolMode;
use serde_json::{Value, json};
use studio_cmd::Command;

pub const TOOL_NAME: &str = "apply_scene_ops";
pub const MAX_OPS: usize = 24;

const OP_TYPES: [&str; 11] = [
    "SetMaterialParam",
    "SetTransform",
    "MoveLight",
    "SetLightParam",
    "SetCameraParam",
    "AddModifier",
    "RemoveModifier",
    "SetModifierParam",
    "SetModifierEnabled",
    "SetVisibility",
    "SetPostParam",
];

pub fn tool_spec() -> ToolSpec {
    let vector = json!({"type": "array", "items": {"type": "number"}});
    let text = json!({"type": "string"});
    ToolSpec {
        name: TOOL_NAME.into(),
        description: "Apply typed edits to the open scene. All edits succeed or none do.".into(),
        schema: json!({
            "type": "object",
            "required": ["ops", "reply"],
            "properties": {
                "title": {"type": "string", "description": "Short history label"},
                "reply": {"type": "string", "description": "One or two sentences for the user"},
                "ops": {"type": "array", "items": {"type": "object", "required": ["type"], "properties": {
                    "type": {"type": "string", "enum": OP_TYPES},
                    "material": text, "object": text, "light": text, "camera": text,
                    "modifier": text, "param": text, "kind": text,
                    "value": {"type": "string", "description": "Number, boolean or #rrggbb"},
                    "position": vector, "rotation": vector, "scale": vector,
                    "enabled": {"type": "boolean"}, "visible": {"type": "boolean"},
                }}},
            }
        }),
    }
}

pub fn instructions(mode: ToolMode, main_script: &str) -> String {
    let ops = format!(
        "Operation types: {}. Material params: roughness, metallic, anisotropy, bump, base_color. \
         Light params: intensity, kelvin. Camera params: focal_mm, aperture, iso. \
         Post params: ao, ao_enabled, exposure_ev. Modifier kinds: bevel, radial_knurl, \
         subdivision, mirror, array. Use the ids from the scene summary.",
        OP_TYPES.join(", ")
    );
    match mode {
        ToolMode::NativeJson => format!("Call `{TOOL_NAME}` once with every edit. {ops}"),
        ToolMode::XmlFallback => format!(
            "Emit each edit as <motion_op>{{\"type\": ...}}</motion_op>, one JSON object per tag, \
             then a one sentence reply outside the tags. {ops}"
        ),
        ToolMode::CodePatchOnly => format!(
            "Reply with the complete new contents of `{main_script}` in one ```ts code block, \
             followed by one sentence describing the change."
        ),
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Parsed {
    pub commands: Vec<Command>,
    pub reply: String,
    pub title: Option<String>,
}

fn coerce(mut op: Value) -> Value {
    if let Some(value) = op.get_mut("value")
        && let Some(text) = value.as_str()
    {
        if let Ok(n) = text.parse::<f64>() {
            *value = json!(n);
        } else if let Ok(b) = text.parse::<bool>() {
            *value = json!(b);
        }
    }
    op
}

fn command(op: Value) -> Result<Command, String> {
    let kind = op["type"].as_str().unwrap_or_default().to_string();
    if !OP_TYPES.contains(&kind.as_str()) {
        return Err(format!("unsupported operation `{kind}`"));
    }
    serde_json::from_value(coerce(op)).map_err(|e| format!("{kind}: {e}"))
}

fn tagged(text: &str) -> (Vec<&str>, String) {
    const OPEN: &str = "<motion_op>";
    const CLOSE: &str = "</motion_op>";
    let mut ops = Vec::new();
    let mut rest = String::new();
    let mut remaining = text;
    while let Some(start) = remaining.find(OPEN) {
        rest.push_str(&remaining[..start]);
        let after = &remaining[start + OPEN.len()..];
        let Some(end) = after.find(CLOSE) else {
            remaining = "";
            break;
        };
        ops.push(after[..end].trim());
        remaining = &after[end + CLOSE.len()..];
    }
    rest.push_str(remaining);
    (ops, rest.trim().to_string())
}

fn fenced(text: &str) -> Option<(String, String)> {
    let start = text.find("```")?;
    let body_start = start + text[start..].find('\n')? + 1;
    let end = body_start + text[body_start..].find("```")?;
    let outside = format!("{}{}", &text[..start], &text[end + 3..]);
    Some((
        text[body_start..end].to_string(),
        outside.trim().to_string(),
    ))
}

pub fn parse(mode: ToolMode, response: &ChatResponse, main_script: &str) -> Result<Parsed, String> {
    let parsed = match mode {
        ToolMode::NativeJson => {
            let call = response
                .tool_calls
                .iter()
                .find(|c| c.name == TOOL_NAME)
                .ok_or("the model did not call the edit tool")?;
            let ops = call.arguments["ops"]
                .as_array()
                .ok_or("`ops` must be a list")?;
            Parsed {
                commands: ops.iter().cloned().map(command).collect::<Result<_, _>>()?,
                reply: call.arguments["reply"]
                    .as_str()
                    .unwrap_or(&response.text)
                    .to_string(),
                title: call.arguments["title"].as_str().map(str::to_string),
            }
        }
        ToolMode::XmlFallback => {
            let (ops, reply) = tagged(&response.text);
            Parsed {
                commands: ops
                    .into_iter()
                    .map(|raw| {
                        serde_json::from_str::<Value>(raw)
                            .map_err(|e| format!("invalid JSON in <motion_op>: {e}"))
                            .and_then(command)
                    })
                    .collect::<Result<_, _>>()?,
                reply,
                title: None,
            }
        }
        ToolMode::CodePatchOnly => {
            let (source, reply) = fenced(&response.text).ok_or("no code block in the reply")?;
            Parsed {
                commands: vec![Command::UpdateSceneScript {
                    file: main_script.to_string(),
                    source,
                }],
                reply,
                title: None,
            }
        }
    };
    if parsed.commands.is_empty() {
        return Err("no edits were proposed".into());
    }
    if parsed.commands.len() > MAX_OPS {
        return Err(format!("at most {MAX_OPS} edits per turn"));
    }
    Ok(parsed)
}
