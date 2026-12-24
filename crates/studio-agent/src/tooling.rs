//! How a model expresses scene edits and image requests in each tool mode.

use crate::assets::AssetRequest;
use crate::provider::{ChatResponse, ToolSpec};
use crate::routing::ToolMode;
use serde_json::{Value, json};
use studio_cmd::{AssetKind, Command};

pub const TOOL_NAME: &str = "apply_scene_ops";
pub const ASSET_TOOL_NAME: &str = "generate_asset";
pub const MAX_OPS: usize = 24;
const ASSET_OPEN: &str = "<motion_asset>";
const ASSET_CLOSE: &str = "</motion_asset>";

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

pub fn asset_tool_spec() -> ToolSpec {
    let text = json!({"type": "string"});
    let size = json!({"type": "integer", "minimum": 64, "maximum": 4096});
    ToolSpec {
        name: ASSET_TOOL_NAME.into(),
        description: "Create an image asset such as a tileable texture, PBR map, 360 degree sky, \
                      decal or concept sheet. Returns the project path of the saved file."
            .into(),
        schema: json!({
            "type": "object",
            "required": ["kind", "prompt"],
            "properties": {
                "kind": {"type": "string", "enum": AssetKind::ALL.map(AssetKind::id)},
                "prompt": {"type": "string", "description": "What the image should show"},
                "name": {"type": "string", "description": "Short file name"},
                "width": size, "height": size,
                "seed": {"type": "integer", "minimum": 0},
                "refs": {"type": "array", "items": text, "description": "Existing assets/ paths to use as references"},
            }
        }),
    }
}

/// Added to the system prompt when a model is assigned to asset generation.
pub fn asset_instructions(mode: ToolMode) -> String {
    let kinds = AssetKind::ALL.map(AssetKind::id).join(", ");
    let how = match mode {
        ToolMode::NativeJson => format!("call `{ASSET_TOOL_NAME}`"),
        ToolMode::XmlFallback | ToolMode::CodePatchOnly => format!(
            "emit {ASSET_OPEN}{{\"kind\": ..., \"prompt\": ...}}{ASSET_CLOSE} with optional name, \
             width, height, seed and refs"
        ),
    };
    format!(
        "When the request needs a new texture, map, sky, decal or reference image, {how}. Never \
         draw or invent image data yourself. Asset kinds: {kinds}. You are told the saved \
         `assets/` path, which scene scripts may reference."
    )
}

/// The image requests in a response, in either tool form.
pub fn asset_calls(mode: ToolMode, response: &ChatResponse) -> Result<Vec<AssetRequest>, String> {
    let values: Vec<Value> = match mode {
        ToolMode::NativeJson => response
            .tool_calls
            .iter()
            .filter(|c| c.name == ASSET_TOOL_NAME)
            .map(|c| c.arguments.clone())
            .collect(),
        ToolMode::XmlFallback | ToolMode::CodePatchOnly => {
            tagged(&response.text, ASSET_OPEN, ASSET_CLOSE)
                .0
                .into_iter()
                .map(|raw| {
                    serde_json::from_str(raw)
                        .map_err(|e| format!("invalid JSON in {ASSET_OPEN}: {e}"))
                })
                .collect::<Result<_, _>>()?
        }
    };
    values
        .into_iter()
        .map(|value| serde_json::from_value(value).map_err(|e| format!("{ASSET_TOOL_NAME}: {e}")))
        .collect()
}

/// The reply text without any asset tags.
pub fn prose(response: &ChatResponse) -> String {
    tagged(&response.text, ASSET_OPEN, ASSET_CLOSE).1
}

/// Whether the response tried to edit the scene.
pub fn has_edits(mode: ToolMode, response: &ChatResponse) -> bool {
    match mode {
        ToolMode::NativeJson => response.tool_calls.iter().any(|c| c.name == TOOL_NAME),
        ToolMode::XmlFallback => response.text.contains("<motion_op>"),
        ToolMode::CodePatchOnly => response.text.contains("```"),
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

fn tagged<'a>(text: &'a str, open: &str, close: &str) -> (Vec<&'a str>, String) {
    let mut ops = Vec::new();
    let mut rest = String::new();
    let mut remaining = text;
    while let Some(start) = remaining.find(open) {
        rest.push_str(&remaining[..start]);
        let after = &remaining[start + open.len()..];
        let Some(end) = after.find(close) else {
            remaining = "";
            break;
        };
        ops.push(after[..end].trim());
        remaining = &after[end + close.len()..];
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
            let text = prose(response);
            let (ops, reply) = tagged(&text, "<motion_op>", "</motion_op>");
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
            let (source, reply) = fenced(&prose(response)).ok_or("no code block in the reply")?;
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
