//! How a model expresses scene edits and image requests in each tool mode.

use crate::assets::AssetRequest;
use crate::provider::{ChatResponse, ToolSpec};
use crate::routing::{RenderPreview, ToolMode};
use serde_json::{Value, json};
use studio_cmd::{AssetKind, Command};

pub const TOOL_NAME: &str = "apply_scene_ops";
pub const ASSET_TOOL_NAME: &str = "generate_asset";
pub const INSPECT_TOOL_NAME: &str = "inspect_scene";
pub const READ_NOTES_TOOL_NAME: &str = "read_notes";
pub const WRITE_NOTES_TOOL_NAME: &str = "write_notes";
pub const PREVIEW_TOOL_NAME: &str = "render_preview";
/// Edits one tool call may carry.
pub const MAX_OPS: usize = 64;
const ASSET_OPEN: &str = "<motion_asset>";
const ASSET_CLOSE: &str = "</motion_asset>";
const INSPECT_OPEN: &str = "<motion_inspect>";
const INSPECT_CLOSE: &str = "</motion_inspect>";
const NOTES_OPEN: &str = "<motion_notes>";
const NOTES_CLOSE: &str = "</motion_notes>";

const OP_TYPES: [&str; 27] = [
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
    "AddObject",
    "DeleteObject",
    "SetGeometry",
    "AddMaterial",
    "UpdateMaterial",
    "DeleteMaterial",
    "AssignMaterial",
    "AddLight",
    "RemoveLight",
    "SetLight",
    "AddCamera",
    "SetActiveCamera",
    "SetEnvironment",
    "SetTimeline",
    "SetKeyframe",
    "DeleteKeyframe",
];

pub fn tool_spec() -> ToolSpec {
    let number = json!({"type": "number"});
    let vector = json!({"type": "array", "items": {"type": "number"}});
    let text = json!({"type": "string"});
    let flag = json!({"type": "boolean"});
    let geometry = json!({"type": "object", "required": ["type"], "properties": {
        "type": {"type": "string", "enum": ["box", "sphere", "cylinder", "cone", "torus", "plane", "capsule", "lathe", "cyclorama"]},
        "size": vector, "radius": number, "height": number, "tube": number, "length": number,
        "points": {"type": "array", "items": vector, "description": "Lathe profile [radius, height] bottom to top"},
        "segments": number, "width": number, "depth": number,
    }});
    let textures = json!({"type": "object", "properties": {
        "albedo": text, "normal": text, "roughness": text, "metallic": text, "decal": text,
    }, "description": "assets/ paths; an empty string unbinds"});
    let mut properties = json!({
        "type": {"type": "string", "enum": OP_TYPES},
        "material": text, "object": text, "light": text, "camera": text,
        "modifier": text, "param": text, "kind": text,
        "value": {"type": "string", "description": "Number, boolean or #rrggbb"},
        "position": {"type": "array", "items": {"type": "number"}, "description":
            "[x, y, z] in metres. The only field name for a place, on MoveLight, SetTransform, \
             AddLight, AddCamera and SetActiveCamera"},
        "rotation": vector, "scale": vector,
        "enabled": flag, "visible": flag, "locked": flag,
    });
    // Split so the macro stays within its recursion limit.
    let extras = [
        json!({
            "id": text, "label": text, "parent": text, "object_id": text, "material_id": text,
            "geometry": geometry,
            "transform": {"type": "object", "properties": {"position": vector, "rotation": vector, "scale": vector}},
        }),
        json!({
            "base_color": text, "metallic": number, "roughness": number, "clearcoat": number,
            "clearcoat_roughness": number, "transmission": number, "ior": number, "opacity": number,
            "emissive": text, "emissive_intensity": number, "textures": textures, "decal_rect": vector,
        }),
        json!({
            "target": vector, "kelvin": number, "color": text, "intensity": number,
            "angle": number, "focal_mm": number, "aperture": number,
            "sky_asset": text, "env_intensity": number, "env_rotation": number, "cyclorama_color": text,
        }),
        json!({
            "fps": number, "frames": number, "loop": flag, "markers": vector,
            "track_id": text, "property": text, "frame": number,
            "easing": {"type": "string", "enum": ["linear", "ease_in", "ease_out", "ease_in_out", "hold"]},
        }),
    ];
    if let Some(all) = properties.as_object_mut() {
        for extra in extras {
            if let Value::Object(extra) = extra {
                all.extend(extra);
            }
        }
    }
    ToolSpec {
        name: TOOL_NAME.into(),
        description: "Apply typed edits to the open scene. All edits in a call succeed or none do."
            .into(),
        schema: json!({
            "type": "object",
            "required": ["ops", "reply"],
            "properties": {
                "title": {"type": "string", "description": "Short history label"},
                "reply": {"type": "string", "description": "One or two sentences for the user"},
                "done": {"type": "boolean", "description": "True when the whole request is complete"},
                "ops": {"type": "array", "items": {"type": "object", "required": ["type"], "properties": properties}},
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
                      decal or concept sheet. A sky is a seamless equirectangular panorama with \
                      width twice the height (for example 2048x1024), and is saved at exactly that \
                      size; describe light and surroundings, not a room. Returns the project path \
                      of the saved file."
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

pub fn inspect_tool_spec() -> ToolSpec {
    ToolSpec {
        name: INSPECT_TOOL_NAME.into(),
        description: "Read the full details of parts of the scene. Read-only.".into(),
        schema: json!({
            "type": "object",
            "required": ["target"],
            "properties": {
                "target": {"type": "string", "enum": crate::snapshot::inspect_targets()},
                "ids": {"type": "array", "items": {"type": "string"},
                        "description": "Object, material, light, camera or track ids, or script \
                                        names. Empty means every one of the target."},
            }
        }),
    }
}

/// Added to the system prompt when the model can render what it built.
pub const PREVIEW_NUDGE: &str = "After a change the user can see, call `render_preview` once and \
check the frame before you report done; fix what looks wrong.";

pub fn preview_tool_spec(limits: &RenderPreview) -> ToolSpec {
    let size = json!({"type": "integer", "minimum": limits.min_edge, "maximum": limits.max_edge});
    let views: Vec<&str> = std::iter::once(crate::preview::SCENE_CAMERA)
        .chain(limits.views.keys().map(String::as_str))
        .collect();
    ToolSpec {
        name: PREVIEW_TOOL_NAME.into(),
        description: "Render a still of the scene as it stands, including this turn's edits, so \
                      you can look at it. Read-only."
            .into(),
        schema: json!({
            "type": "object",
            "properties": {
                "frame": {"type": "integer", "minimum": 0,
                          "description": "Timeline frame; the middle one when left out"},
                "view": {"type": "string", "enum": views,
                         "description": "`camera` is the scene camera; the others orbit its target"},
                "width": size, "height": size,
            }
        }),
    }
}

pub fn notes_tool_specs() -> [ToolSpec; 2] {
    [
        ToolSpec {
            name: READ_NOTES_TOOL_NAME.into(),
            description: "Read the notes saved for this project.".into(),
            schema: json!({"type": "object", "properties": {}}),
        },
        ToolSpec {
            name: WRITE_NOTES_TOOL_NAME.into(),
            description: "Save lasting preferences for this project, such as style guides and \
                          brand rules. They are read at the start of later turns. Never save \
                          secrets or details of a single edit."
                .into(),
            schema: json!({
                "type": "object",
                "required": ["content"],
                "properties": {
                    "content": {"type": "string", "description": "Markdown"},
                    "mode": {"type": "string", "enum": ["append", "replace"]},
                }
            }),
        },
    ]
}

/// Added to the system prompt when the project can keep notes.
pub fn notes_instructions(mode: ToolMode) -> String {
    let how = match mode {
        ToolMode::NativeJson => format!("call `{WRITE_NOTES_TOOL_NAME}`"),
        ToolMode::XmlFallback | ToolMode::CodePatchOnly => {
            format!("emit {NOTES_OPEN}{{\"content\": ..., \"mode\": \"append\"}}{NOTES_CLOSE}")
        }
    };
    format!(
        "When the user states a lasting preference, style guide or brand rule, {how} so later \
         sessions follow it."
    )
}

/// How a text-only mode asks to see details of a condensed scene.
pub fn inspect_instructions(mode: ToolMode) -> String {
    match mode {
        ToolMode::NativeJson => format!("Call `{INSPECT_TOOL_NAME}` for details."),
        ToolMode::XmlFallback | ToolMode::CodePatchOnly => format!(
            "For details emit {INSPECT_OPEN}{{\"target\": \"objects\", \"ids\": [...]}}{INSPECT_CLOSE}."
        ),
    }
}

/// A request to read or write something other than the scene.
#[derive(Debug, Clone, PartialEq)]
pub struct SideCall {
    pub name: String,
    pub arguments: Value,
}

/// The inspect and notes requests written as tags by the text-only modes.
pub fn tagged_side_calls(text: &str) -> Vec<SideCall> {
    let call = |name: &str, raw: &str| SideCall {
        name: name.to_string(),
        arguments: serde_json::from_str(raw).unwrap_or(Value::Null),
    };
    let inspects = tagged(text, INSPECT_OPEN, INSPECT_CLOSE)
        .0
        .into_iter()
        .map(|raw| call(INSPECT_TOOL_NAME, raw));
    let notes = tagged(text, NOTES_OPEN, NOTES_CLOSE)
        .0
        .into_iter()
        .map(|raw| {
            let mut call = call(WRITE_NOTES_TOOL_NAME, raw);
            if call.arguments["content"].is_null() {
                call.name = READ_NOTES_TOOL_NAME.into();
            }
            call
        });
    inspects.chain(notes).collect()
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

/// The reply text without any tool tags.
pub fn prose(response: &ChatResponse) -> String {
    let text = tagged(&response.text, ASSET_OPEN, ASSET_CLOSE).1;
    let text = tagged(&text, INSPECT_OPEN, INSPECT_CLOSE).1;
    tagged(&text, NOTES_OPEN, NOTES_CLOSE).1
}

/// Whether the response tried to edit the scene.
pub fn has_edits(mode: ToolMode, response: &ChatResponse) -> bool {
    match mode {
        ToolMode::NativeJson => response.tool_calls.iter().any(|c| c.name == TOOL_NAME),
        ToolMode::XmlFallback => response.text.contains("<motion_op>"),
        ToolMode::CodePatchOnly => response.text.contains("```"),
    }
}

const AUTHORING: &str = "Units are metres with y up; the floor is y=0. Build what the request \
needs from these ops:
- AddMaterial/UpdateMaterial: id, label, base_color, roughness, metallic, clearcoat, \
clearcoat_roughness, transmission, ior, opacity, emissive, emissive_intensity (all 0..1 except \
ior 1..3 and emissive_intensity), textures {albedo, normal, roughness, metallic, decal} with \
assets/ paths, decal_rect [u0,v0,u1,v1] (where a label wraps; u=0.5 faces +z, v=0 is the top). \
Maps multiply the scalar, so set metallic 1 with a metallic map.
- AddObject: id, label, parent, material_id, transform {position, rotation (degrees), scale}, \
geometry {type: box|sphere|cylinder|cone|torus|plane|capsule|lathe|cyclorama, ...}. Primitives \
are centred on the object position. Use lathe with points [[radius, height], ...] bottom to top, \
starting and ending at radius 0, for bottles, cans, glasses and caps. SetGeometry, DeleteObject, \
AssignMaterial {object_id, material_id}.
- AddLight: id, kind directional|spot|point|area, position, target, kelvin or color, intensity 0..10. \
SetLight {id, kind, target, color, angle} re-aims or restyles one. RemoveLight.
- AddCamera/SetActiveCamera: id, position, target, focal_mm (50..100 for products), aperture (f-number).
- SetEnvironment: sky_asset (equirectangular assets/ image), env_intensity, env_rotation, \
cyclorama_color.
- SetTimeline: fps, frames, loop, markers. SetKeyframe: object_id, property, frame, value, easing \
linear|ease_in|ease_out|ease_in_out|hold. Properties: pos.x/y/z, rot.x/y/z, scale, \
cam.pos.x/y/z, cam.target.x/y/z, cam.focal_mm, light.intensity, light.kelvin, material.roughness, \
material.metallic, material.opacity, material.emissive_intensity. DeleteKeyframe {track_id, frame}.
- SetTransform {object, position, rotation, scale} with at least one of the last three. MoveLight \
{light, position}. A place is always called position.
- SetLightParam {light, param: intensity|kelvin, value}. SetCameraParam {camera, param: \
focal_mm|aperture|iso, value}. SetMaterialParam {material, param: \
roughness|metallic|anisotropy|bump|base_color, value}.
- AddModifier {object, kind: bevel|radial_knurl|subdivision|mirror|array}. RemoveModifier {object, \
modifier}. SetModifierParam {object, modifier, param, value}. SetModifierEnabled {object, \
modifier, enabled}.
- SetVisibility {object, visible}. SetPostParam {param: ao|ao_enabled|exposure_ev, value}.
For a product ad: a hero product on the cyclorama at real proportions (about 0.6 to 1 m tall), \
a few generated maps, key and rim lights, an animated camera move over 4 to 6 seconds, and the \
camera framing the whole product. Refer to existing ids from the scene snapshot; new ids use \
letters, digits, _ and -.";

pub fn instructions(mode: ToolMode, main_script: &str) -> String {
    let ops = format!("Operation types: {}. {AUTHORING}", OP_TYPES.join(", "));
    match mode {
        ToolMode::NativeJson => format!(
            "Call `{TOOL_NAME}` with the edits, in several calls across steps if needed. Set \
             `done` to true once the request is complete. {ops}"
        ),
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
    /// The model says nothing more is needed.
    pub done: bool,
}

const NUMBER_FIELDS: [&str; 24] = [
    "roughness",
    "metallic",
    "clearcoat",
    "clearcoat_roughness",
    "transmission",
    "ior",
    "opacity",
    "emissive_intensity",
    "intensity",
    "kelvin",
    "angle",
    "focal_mm",
    "aperture",
    "frame",
    "fps",
    "frames",
    "radius",
    "height",
    "tube",
    "length",
    "segments",
    "width",
    "depth",
    "rotation",
];
const INTEGER_FIELDS: [&str; 3] = ["fps", "frames", "segments"];
const BOOL_FIELDS: [&str; 4] = ["visible", "locked", "loop", "enabled"];

/// Models often quote numbers and booleans, so known fields are read either way.
fn loosen(value: &mut Value) {
    match value {
        Value::Object(map) => {
            for (key, field) in map.iter_mut() {
                let key = key.as_str();
                if NUMBER_FIELDS.contains(&key)
                    && let Some(n) = field.as_str().and_then(|t| t.trim().parse::<f64>().ok())
                {
                    *field = json!(n);
                }
                if INTEGER_FIELDS.contains(&key)
                    && let Some(n) = field.as_f64().filter(|n| n.fract() == 0.0 && *n >= 0.0)
                {
                    *field = json!(n as u64);
                }
                if BOOL_FIELDS.contains(&key)
                    && let Some(b) = field.as_str().and_then(|t| t.parse::<bool>().ok())
                {
                    *field = json!(b);
                }
                loosen(field);
            }
        }
        Value::Array(items) => items.iter_mut().for_each(loosen),
        _ => {}
    }
}

fn coerce(mut op: Value) -> Value {
    // Placing a new object at the top level would otherwise be dropped without a word.
    if op["type"] == "AddObject"
        && let Some(fields) = op.as_object_mut()
    {
        for (from, to) in [
            ("position", "position"),
            ("pos", "position"),
            ("rotation", "rotation"),
            ("scale", "scale"),
        ] {
            if let Some(v) = fields.remove(from) {
                let transform = fields.entry("transform").or_insert_with(|| json!({}));
                if let Some(transform) = transform.as_object_mut() {
                    transform.entry(to).or_insert(v);
                }
            }
        }
    }
    // The tool schema names these apart from the vector `rotation` of a transform.
    if op["type"] == "SetEnvironment"
        && let Some(fields) = op.as_object_mut()
    {
        for (from, to) in [("env_rotation", "rotation"), ("env_intensity", "intensity")] {
            if let Some(v) = fields.remove(from) {
                fields.insert(to.to_string(), v);
            }
        }
    }
    loosen(&mut op);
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
    if let Some(problem) = would_be_ignored(&op) {
        return Err(format!("{kind}: {problem}"));
    }
    serde_json::from_value(coerce(op)).map_err(|e| format!("{kind}: {e}"))
}

/// Unknown fields are skipped when a command is read, so an edit that would quietly do
/// nothing is reported to the model instead.
fn would_be_ignored(op: &Value) -> Option<&'static str> {
    let has = |key: &str| !op[key].is_null();
    let placed = has("position") || has("pos");
    match op["type"].as_str()? {
        "SetTransform" if !placed && !has("rotation") && !has("scale") => {
            Some("give `position`, `rotation` or `scale` next to `object`")
        }
        "SetLight" if placed => {
            Some("SetLight cannot move a light; use MoveLight {light, position}")
        }
        _ => None,
    }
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
            let calls: Vec<_> = response
                .tool_calls
                .iter()
                .filter(|c| c.name == TOOL_NAME)
                .collect();
            let first = calls
                .first()
                .ok_or("the model did not call the edit tool")?;
            let mut commands = Vec::new();
            for call in &calls {
                let ops = call.arguments["ops"]
                    .as_array()
                    .ok_or("`ops` must be a list")?;
                if ops.len() > MAX_OPS {
                    return Err(format!("at most {MAX_OPS} edits per call"));
                }
                for op in ops {
                    commands.push(command(op.clone())?);
                }
            }
            let last = calls.last().unwrap_or(first);
            Parsed {
                commands,
                reply: last.arguments["reply"]
                    .as_str()
                    .unwrap_or(&response.text)
                    .to_string(),
                title: first.arguments["title"].as_str().map(str::to_string),
                done: last.arguments["done"].as_bool().unwrap_or(false),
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
                done: true,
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
                done: true,
            }
        }
    };
    if parsed.commands.is_empty() {
        return Err("no edits were proposed".into());
    }
    Ok(parsed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn edit(op: Value) -> Result<Value, String> {
        command(op).map(|c| serde_json::to_value(c).unwrap())
    }

    #[test]
    fn the_planner_is_told_one_name_for_a_place() {
        let spec = tool_spec();
        let fields = &spec.schema["properties"]["ops"]["items"]["properties"];
        assert!(fields["position"]["description"].is_string());
        assert!(fields.get("pos").is_none());

        let told = instructions(ToolMode::NativeJson, "main.ts");
        for part in [
            "MoveLight {light, position}",
            "SetTransform {object, position, rotation, scale}",
            "AddLight: id, kind directional|spot|point|area, position, target",
            "AddCamera/SetActiveCamera: id, position, target",
        ] {
            assert!(told.contains(part), "{part}");
        }
        assert!(!told.contains(" pos,"));
    }

    #[test]
    fn a_light_moved_with_pos_is_accepted() {
        let moved = edit(json!({"type": "MoveLight", "light": "softbox_key", "pos": [1, 2, 3]}));
        assert_eq!(moved.unwrap()["position"], json!([1.0, 2.0, 3.0]));
    }

    #[test]
    fn a_new_object_placed_at_the_top_level_keeps_its_place() {
        let added = edit(json!({"type": "AddObject", "id": "can", "pos": [0, 1, 0],
            "rotation": [0, 90, 0], "transform": {"scale": [2, 2, 2]}}))
        .unwrap();
        assert_eq!(added["transform"]["position"], json!([0.0, 1.0, 0.0]));
        assert_eq!(added["transform"]["rotation"], json!([0.0, 90.0, 0.0]));
        assert_eq!(added["transform"]["scale"], json!([2.0, 2.0, 2.0]));
    }

    #[test]
    fn edits_that_would_do_nothing_are_reported() {
        let nested = json!({"type": "SetTransform", "object": "can",
            "transform": {"position": [1, 0, 0]}});
        assert!(edit(nested).unwrap_err().contains("give `position`"));
        let aimed = json!({"type": "SetLight", "id": "key", "position": [1, 2, 3]});
        assert!(edit(aimed).unwrap_err().contains("use MoveLight"));
    }
}
