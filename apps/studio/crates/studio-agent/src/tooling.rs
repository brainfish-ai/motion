//! How a model expresses scene edits and image requests in each tool mode.

use crate::assets::{AssetBatchRequest, AssetRequest};
use crate::provider::{ChatResponse, ToolSpec};
use crate::routing::{AssetsConfig, RenderPreview, ToolMode, VectorizeConfig};
use crate::skills::Library as SkillLibrary;
use crate::svg_gen::SvgGenRequest;
use crate::vectorize::{VectorizePreset, VectorizeRequest};
use serde_json::{Value, json};
use studio_cmd::{AssetKind, Command};

pub const TOOL_NAME: &str = "apply_scene_ops";
pub const ASSET_TOOL_NAME: &str = "generate_asset";
pub const ASSET_BATCH_TOOL_NAME: &str = "generate_asset_batch";
pub const SVG_GEN_TOOL_NAME: &str = "generate_svg";
pub const VECTORIZE_TOOL_NAME: &str = "vectorize_asset";
pub const INSPECT_TOOL_NAME: &str = "inspect_scene";
pub const READ_NOTES_TOOL_NAME: &str = "read_notes";
pub const WRITE_NOTES_TOOL_NAME: &str = "write_notes";
pub const PREVIEW_TOOL_NAME: &str = "render_preview";
pub const LOAD_SKILL_TOOL_NAME: &str = "load_skill";
/// Embedded 48s kinetic 2D launch-promo storyboard guide.
pub const PROMO_2D_GUIDE: &str = include_str!("../defaults/promo_2d_guide.md");
/// Edits one tool call may carry.
pub const MAX_OPS: usize = 64;
const ASSET_OPEN: &str = "<motion_asset>";
const ASSET_CLOSE: &str = "</motion_asset>";
const SVG_GEN_OPEN: &str = "<motion_svg>";
const SVG_GEN_CLOSE: &str = "</motion_svg>";
const VECTORIZE_OPEN: &str = "<motion_vectorize>";
const VECTORIZE_CLOSE: &str = "</motion_vectorize>";
const INSPECT_OPEN: &str = "<motion_inspect>";
const INSPECT_CLOSE: &str = "</motion_inspect>";
const NOTES_OPEN: &str = "<motion_notes>";
const NOTES_CLOSE: &str = "</motion_notes>";
const SKILL_OPEN: &str = "<motion_skill>";
const SKILL_CLOSE: &str = "</motion_skill>";

const OP_TYPES: [&str; 32] = [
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
    "SetSvg",
    "SetText",
    "SetNode2d",
    "SetShots",
    "SetComponents",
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
    let pts2 = json!({"type": "array", "items": vector});
    let geometry = json!({"type": "object", "required": ["type"], "properties": {
        "type": {"type": "string", "enum": ["box", "sphere", "cylinder", "cone", "torus", "plane", "capsule", "lathe", "cyclorama", "shape", "heightfield", "extrude"]},
        "size": vector, "radius": number, "height": number, "tube": number, "length": number,
        "points": {"type": "array", "items": vector, "description": "Lathe profile [radius, height] bottom to top, or an extrude outline [x, y]"},
        "waves": {"type": "array", "items": {"type": "object"}, "description": "Heightfield crests {angle, length, amplitude, sharpness, phase}"},
        "noise": {"type": "object", "description": "Heightfield {amplitude, scale, seed, warp}"},
        "slope": vector, "bevel": number, "holes": {"type": "array", "items": pts2},
        "segments": number, "width": number, "depth": number,
        "rect": vector, "circle": number, "ellipse": vector,
        "polygon": pts2, "bezier": pts2, "line": pts2,
        "closed": flag, "smooth": flag, "stroke": number, "round": flag,
        "trim": vector, "contours": {"type": "array", "items": pts2}, "evenodd": flag,
        "morph": {"type": "array", "items": pts2},
        "taper": vector, "pressure": vector, "wobble": number, "seed": number,
    }});
    let svg = json!({"type": "object", "required": ["src"], "properties": {
        "src": {"type": "string", "description": "Inline <svg>...</svg> markup or assets/*.svg path"},
        "width": number, "anchor": vector, "material": text,
        "bones": {"type": "object"}, "morph": {"type": "object", "description": "Map part id to array of target part ids in the same SVG; put hidden morph targets inside <defs> so they do not also render"},
    }});
    let text_spec = json!({"type": "object", "required": ["content"], "properties": {
        "content": text,
        "font": {"type": "string", "enum": ["inter", "inter_bold", "space_grotesk", "jetbrains_mono", "playfair_display", "display_black"]},
        "size": number, "max_width": number,
        "align": {"type": "string", "enum": ["left", "center", "right"]},
        "depth": number, "letter_spacing": number, "material": text,
        "stroke": {"type": "object", "properties": {"color": text, "width": number}},
        "animate_in": {"type": "object", "required": ["preset"], "properties": {
            "preset": {"type": "string", "enum": ["typewriter", "fade_up", "pop_in", "blur_in", "split_flip", "flip_in", "drop_in", "spin_in", "tumble_in"]},
            "start": number, "stagger": number,
        }},
        "dynamic": {"type": "object", "description": "One of {counter}, {scramble}, or {swap}"},
    }});
    let clip = json!({"type": "object", "required": ["rect"], "properties": {
        "rect": vector, "radius": number, "offset": vector,
    }});
    let shots = json!({"type": "array", "items": {"type": "object", "required": ["duration"], "properties": {
        "name": text, "duration": number,
        "camera": {"type": "object"}, "to": {"type": "object"},
        "easing": {"type": "string", "description": "Easing name such as linear, ease_in, ease_out, ease_in_out, ease_in_cubic, ease_out_cubic, ease_in_out_cubic, ease_out_back or spring_snappy"},
        "transition": {"type": "object", "description": "One of {flash}, {fade}, {wipe}, or {whip}"},
        "motion_blur": {"type": "object", "properties": {"samples": number, "shutter": number}, "description": "samples 2..64, shutter 0..1"},
    }}});
    let textures = json!({"type": "object", "properties": {
        "albedo": text, "normal": text, "roughness": text, "metallic": text, "decal": text,
    }, "description": "assets/ paths; albedo also accepts linear-gradient(90deg, #0a84ff, #ffffff00 80%), radial-gradient(at 50% 50%, #fff, #0a84ff), paper(0.2), watercolor(0.35, 7) or bristle(0.5) (amount 0..1, optional whole-number seed); an empty string unbinds"});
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
            "geometry": geometry, "svg": svg, "text": text_spec,
            "layer": number, "clip": clip, "clear_clip": flag,
            "with": {"type": "object", "description": "Map SVG element id to node override fields, e.g. {\"part_id\": {\"visible\": false}}"},
            "shots": shots,
            "transform": {"type": "object", "properties": {"position": vector, "rotation": vector, "scale": vector}},
        }),
        json!({
            "base_color": text, "metallic": number, "roughness": number, "clearcoat": number,
            "clearcoat_roughness": number, "transmission": number, "ior": number, "opacity": number,
            "emissive": text, "emissive_intensity": number, "textures": textures, "decal_rect": vector,
            "unlit": flag,
        }),
        json!({
            "target": vector, "kelvin": number, "color": text, "intensity": number,
            "angle": number, "focal_mm": number, "aperture": number,
            "projection": {"type": "string", "enum": ["perspective", "orthographic"]},
            "ortho_height": number,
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

pub fn asset_tool_spec_for(limits: &AssetsConfig) -> ToolSpec {
    let text = json!({"type": "string"});
    let size = json!({"type": "integer", "minimum": limits.min_edge, "maximum": limits.max_edge});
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
                "refs": {
                    "type": "array",
                    "maxItems": limits.max_refs,
                    "items": text,
                    "description": "Existing assets/ paths to use as references",
                },
            }
        }),
    }
}

pub fn asset_tool_spec() -> ToolSpec {
    asset_tool_spec_for(&AssetsConfig::default())
}

pub fn asset_batch_tool_spec(limits: &AssetsConfig) -> ToolSpec {
    let text = json!({"type": "string"});
    let size = json!({"type": "integer", "minimum": limits.min_edge, "maximum": limits.max_edge});
    let item = json!({
        "type": "object",
        "required": ["kind", "prompt"],
        "properties": {
            "kind": {"type": "string", "enum": AssetKind::ALL.map(AssetKind::id)},
            "prompt": {"type": "string"},
            "name": {"type": "string"},
            "width": size,
            "height": size,
            "seed": {"type": "integer", "minimum": 0},
            "refs": {"type": "array", "maxItems": limits.max_refs, "items": text},
        }
    });
    ToolSpec {
        name: ASSET_BATCH_TOOL_NAME.into(),
        description: "Generate a style-consistent batch of image plates. Optionally generate \
                      `style_seed` first (or pass an existing `seed_ref` under assets/) so that \
                      path is automatically prepended to every item's `refs` for cohesive art \
                      direction."
            .into(),
        schema: json!({
            "type": "object",
            "required": ["items"],
            "properties": {
                "style_seed": item,
                "seed_ref": {"type": "string", "description": "Existing assets/ path to prepend to every item's refs"},
                "items": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": limits.max_batch_size,
                    "items": item,
                },
            }
        }),
    }
}

pub fn svg_gen_tool_spec(cfg: &AssetsConfig) -> ToolSpec {
    ToolSpec {
        name: SVG_GEN_TOOL_NAME.into(),
        description: "Generate, edit, or vectorize a sanitized SVG asset saved under assets/. \
                      Supports text-to-SVG, SVG editing when `source` is an assets/*.svg file, \
                      and image-to-SVG vectorization when `source` is a raster image under assets/. \
                      Uses the configured `svg_gen` model chain and automatically falls back to \
                      local vtracer for raster inputs when no gateway key is configured or `prefer_local` is true."
            .into(),
        schema: json!({
            "type": "object",
            "required": ["prompt"],
            "properties": {
                "prompt": {"type": "string", "maxLength": cfg.svg_gen.max_prompt_chars},
                "name": {"type": "string", "description": "Optional output slug"},
                "source": {"type": "string", "description": "Optional assets/ SVG (edit) or raster image (vectorize)"},
                "refs": {"type": "array", "items": {"type": "string"}, "maxItems": cfg.max_refs},
                "width": {"type": "integer", "minimum": cfg.min_edge, "maximum": cfg.max_edge},
                "height": {"type": "integer", "minimum": cfg.min_edge, "maximum": cfg.max_edge},
                "prefer_local": {"type": "boolean", "description": "Skip gateway and vectorize raster `source` locally with vtracer"},
                "preset": {
                    "type": "string",
                    "enum": [
                        VectorizePreset::Illustration.id(),
                        VectorizePreset::Logo.id(),
                        VectorizePreset::Outline.id(),
                    ]
                },
                "max_colors": {"type": "integer", "minimum": 2, "maximum": cfg.vectorize.max_colors_limit},
                "filter_speckle": {"type": "integer", "minimum": 0, "maximum": 64},
                "curve_precision": {"type": "number", "minimum": 0.05, "maximum": 1.0},
                "stroke_color": {"type": "string", "description": "Hex color (#rrggbb) for outline fallback"},
                "stroke_width": {"type": "number", "minimum": 0.25, "maximum": 32.0},
            }
        }),
    }
}

pub fn vectorize_tool_spec(cfg: &VectorizeConfig) -> ToolSpec {
    ToolSpec {
        name: VECTORIZE_TOOL_NAME.into(),
        description: "Convert a raster image under assets/ (PNG, JPEG, WebP) into an editable SVG \
                      saved under assets/ for outline draw-ons, node overlays, and crisp 800% zoom. \
                      Returns the saved SVG path, dimensions, and path/shape counts."
            .into(),
        schema: json!({
            "type": "object",
            "required": ["source"],
            "properties": {
                "source": {"type": "string", "description": "Project-relative assets/ image path"},
                "name": {"type": "string", "description": "Optional output slug"},
                "preset": {
                    "type": "string",
                    "enum": [
                        VectorizePreset::Illustration.id(),
                        VectorizePreset::Logo.id(),
                        VectorizePreset::Outline.id(),
                    ],
                    "description": "illustration (flat color), logo (monochrome), or outline (stroke paths for draw-on)",
                },
                "max_colors": {"type": "integer", "minimum": 2, "maximum": cfg.max_colors_limit},
                "filter_speckle": {"type": "integer", "minimum": 0, "maximum": 64},
                "curve_precision": {"type": "number", "minimum": 0.05, "maximum": 1.0},
                "layer_difference": {"type": "integer", "minimum": 1, "maximum": 128},
                "cutout": {"type": "boolean"},
                "binary_threshold": {"type": "integer", "minimum": 0, "maximum": 255},
                "stroke_color": {"type": "string", "description": "Hex color (#rrggbb) for outline preset"},
                "stroke_width": {"type": "number", "minimum": 0.25, "maximum": 32.0},
            }
        }),
    }
}

/// True when the prompt asks for a 2D launch promo, montage, or storyboard video.
pub fn is_promo_prompt(prompt: &str) -> bool {
    let lower = prompt.to_ascii_lowercase();
    [
        "launch video",
        "promo",
        "storyboard",
        "montage",
        "2d video",
        "kinetic 2d",
        "music video",
        "48s",
        "beat-sync",
        "beat sync",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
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
check the picture before you report done; fix what looks wrong. For an animated scene pass \
`frames` (one per beat, or the frames around a cut) to get them on one contact sheet.";

pub fn preview_tool_spec(limits: &RenderPreview) -> ToolSpec {
    let size = json!({"type": "integer", "minimum": limits.min_edge, "maximum": limits.max_edge});
    let views: Vec<&str> = std::iter::once(crate::preview::SCENE_CAMERA)
        .chain(limits.views.keys().map(String::as_str))
        .collect();
    ToolSpec {
        name: PREVIEW_TOOL_NAME.into(),
        description: format!(
            "Render a still, or a contact sheet of up to {} frames, of the scene as it stands, \
             including this turn's edits, so you can look at it. At most {} calls a turn. A sheet \
             of an animation replaces the end-of-turn review only with at least {} distinct frames \
             spanning {:.0}% of it. A sheet cannot show timing or idle motion, so check those in \
             the keyframes. Read-only.",
            limits.max_sheet_frames,
            limits.max_per_turn,
            limits.inspect_min_frames,
            limits.inspect_min_spread * 100.0
        ),
        schema: json!({
            "type": "object",
            "properties": {
                "frame": {"type": "integer", "minimum": 0,
                          "description": "Timeline frame; the middle one when left out"},
                "frames": {"type": "array", "items": {"type": "integer", "minimum": 0},
                           "maxItems": limits.max_sheet_frames,
                           "description": "Two or more frames drawn as one contact sheet"},
                "view": {"type": "string", "enum": views,
                         "description": "`camera` is the scene camera; the others orbit its target"},
                "width": size, "height": size,
            }
        }),
    }
}

pub fn load_skill_tool_spec(library: &SkillLibrary) -> ToolSpec {
    let slugs: Vec<&str> = library.skills().iter().map(|s| s.slug()).collect();
    ToolSpec {
        name: LOAD_SKILL_TOOL_NAME.into(),
        description: "Read a skill from the index: its instructions, or one of its reference \
                      files. Read-only."
            .into(),
        schema: json!({
            "type": "object",
            "required": ["slug"],
            "properties": {
                "slug": {"type": "string", "enum": slugs},
                "reference": {"type": "string", "description":
                    "A file named by the skill, under its references/ or assets/ folder"},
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

/// The inspect, notes and skill requests written as tags by the text-only modes.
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
    let skills = tagged(text, SKILL_OPEN, SKILL_CLOSE)
        .0
        .into_iter()
        .map(|raw| call(LOAD_SKILL_TOOL_NAME, raw));
    inspects.chain(notes).chain(skills).collect()
}

/// Added to the system prompt when a model is assigned to asset generation.
pub fn asset_instructions(mode: ToolMode) -> String {
    let kinds = AssetKind::ALL.map(AssetKind::id).join(", ");
    let how = match mode {
        ToolMode::NativeJson => format!(
            "call `{ASSET_TOOL_NAME}` (or `{ASSET_BATCH_TOOL_NAME}` with an optional `style_seed` \
             or `seed_ref` to generate consistent plates in one step), `{SVG_GEN_TOOL_NAME}` \
             for native SVG generation, editing, or vectorization (falling back to local vtracer \
             for raster sources when offline), and `{VECTORIZE_TOOL_NAME}` to convert generated \
             PNGs into editable SVGs under `assets/`"
        ),
        ToolMode::XmlFallback | ToolMode::CodePatchOnly => format!(
            "emit {ASSET_OPEN}{{\"kind\": ..., \"prompt\": ...}}{ASSET_CLOSE} with optional name, \
             width, height, seed and refs, \
             {SVG_GEN_OPEN}{{\"prompt\": ..., \"source\": \"assets/...\"}}{SVG_GEN_CLOSE}, or \
             {VECTORIZE_OPEN}{{\"source\": \"assets/...\", \"preset\": \"illustration|logo|outline\"}}{VECTORIZE_CLOSE}"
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

/// The batch image requests in a response.
pub fn asset_batch_calls(
    mode: ToolMode,
    response: &ChatResponse,
) -> Result<Vec<(String, AssetBatchRequest)>, String> {
    if mode != ToolMode::NativeJson {
        return Ok(Vec::new());
    }
    response
        .tool_calls
        .iter()
        .filter(|c| c.name == ASSET_BATCH_TOOL_NAME)
        .map(|c| {
            serde_json::from_value(c.arguments.clone())
                .map(|req| (c.id.clone(), req))
                .map_err(|e| format!("{ASSET_BATCH_TOOL_NAME}: {e}"))
        })
        .collect()
}

/// The native SVG generation / editing requests in a response, in either tool form.
pub fn svg_gen_calls(
    mode: ToolMode,
    response: &ChatResponse,
) -> Result<Vec<(Option<String>, SvgGenRequest)>, String> {
    match mode {
        ToolMode::NativeJson => response
            .tool_calls
            .iter()
            .filter(|c| c.name == SVG_GEN_TOOL_NAME)
            .map(|c| {
                serde_json::from_value(c.arguments.clone())
                    .map(|req| (Some(c.id.clone()), req))
                    .map_err(|e| format!("{SVG_GEN_TOOL_NAME}: {e}"))
            })
            .collect(),
        ToolMode::XmlFallback | ToolMode::CodePatchOnly => {
            tagged(&response.text, SVG_GEN_OPEN, SVG_GEN_CLOSE)
                .0
                .into_iter()
                .map(|raw| {
                    serde_json::from_str(raw)
                        .map(|req| (None, req))
                        .map_err(|e| format!("invalid JSON in {SVG_GEN_OPEN}: {e}"))
                })
                .collect()
        }
    }
}

/// The raster-to-SVG requests in a response, in either tool form.
pub fn vectorize_calls(
    mode: ToolMode,
    response: &ChatResponse,
) -> Result<Vec<(Option<String>, VectorizeRequest)>, String> {
    match mode {
        ToolMode::NativeJson => response
            .tool_calls
            .iter()
            .filter(|c| c.name == VECTORIZE_TOOL_NAME)
            .map(|c| {
                serde_json::from_value(c.arguments.clone())
                    .map(|req| (Some(c.id.clone()), req))
                    .map_err(|e| format!("{VECTORIZE_TOOL_NAME}: {e}"))
            })
            .collect(),
        ToolMode::XmlFallback | ToolMode::CodePatchOnly => {
            tagged(&response.text, VECTORIZE_OPEN, VECTORIZE_CLOSE)
                .0
                .into_iter()
                .map(|raw| {
                    serde_json::from_str(raw)
                        .map(|req| (None, req))
                        .map_err(|e| format!("invalid JSON in {VECTORIZE_OPEN}: {e}"))
                })
                .collect()
        }
    }
}

/// The reply text without any tool tags.
pub fn prose(response: &ChatResponse) -> String {
    let text = tagged(&response.text, ASSET_OPEN, ASSET_CLOSE).1;
    let text = tagged(&text, SVG_GEN_OPEN, SVG_GEN_CLOSE).1;
    let text = tagged(&text, VECTORIZE_OPEN, VECTORIZE_CLOSE).1;
    let text = tagged(&text, INSPECT_OPEN, INSPECT_CLOSE).1;
    let text = tagged(&text, NOTES_OPEN, NOTES_CLOSE).1;
    tagged(&text, SKILL_OPEN, SKILL_CLOSE).1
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
clearcoat_roughness, transmission, ior, opacity, unlit (true for flat 2D graphics), emissive, \
emissive_intensity (all 0..1 except ior 1..3 and emissive_intensity), textures {albedo, normal, \
roughness, metallic, decal} with assets/ paths (albedo also accepts linear-gradient(...), \
radial-gradient(...), paper(...), watercolor(...), bristle(...)), decal_rect [u0,v0,u1,v1]. \
Maps multiply the scalar, so set metallic 1 with a metallic map.
- AddObject: id, label, parent, material_id, layer (-1000..1000), clip {rect [w,h], radius, \
offset [x,y]}, opacity (0..1), color (#rrggbb), with {partId: {...}}, transform {position, \
rotation (degrees), scale}, and one of: geometry {type: box|sphere|cylinder|cone|torus|plane|\
capsule|lathe|cyclorama|shape|heightfield|extrude, ...}, svg {src (inline <svg>...</svg> or assets/*.svg), width, \
anchor, material, bones, morph {partId: [targetPartId]}}, or text {content, font \
inter|inter_bold|space_grotesk|jetbrains_mono|playfair_display|display_black, size, max_width, \
align left|center|right, depth, letter_spacing, material, stroke {color, width}, animate_in \
{preset typewriter|fade_up|pop_in|blur_in|split_flip|flip_in|drop_in|spin_in|tumble_in, start, \
stagger}, dynamic {counter|scramble|swap}}. For shape geometry supply one of rect, circle, \
ellipse, polygon, bezier or line, plus optional radius, smooth, stroke, round, trim [start, end], \
contours, evenodd, morph, taper, pressure, wobble, seed. heightfield takes size [w,d], \
segments, waves, noise and slope (terrain, dunes, water); extrude takes points, depth, bevel and \
holes (gears, feathers, petals). Note: html nodes are not supported by \
the installed 0.8.0 runtime. SetGeometry, SetSvg, SetText, SetNode2d, DeleteObject, \
AssignMaterial {object_id, material_id}. SetComponents {id, components: {rigid_body \
{type static|kinematic|dynamic, mass, friction, restitution}, collider {shape box|sphere|capsule|plane, \
size}, controller {type, params}, script {file}, level {order}}} is what a game reads from an object.
- AddLight: id, kind directional|spot|point|area, position, target, kelvin or color, intensity 0..10. \
SetLight {id, kind, target, color, angle} re-aims or restyles one. RemoveLight.
- AddCamera/SetActiveCamera: id, position, target, focal_mm (50..100 for products), aperture \
(f-number), projection perspective|orthographic, ortho_height (for 2D scenes).
- SetEnvironment: sky_asset (equirectangular assets/ image), env_intensity, env_rotation, \
cyclorama_color.
- SetShots {shots: [{name, duration, camera, to, easing, transition {flash|fade|wipe|whip}, \
motion_blur {samples, shutter}}]}. (dissolve and dip are not in the 0.8.0 runtime.)
- SetTimeline: fps, frames, loop, markers. SetKeyframe: object_id (or svgId#partId for SVG parts), \
property, frame, value, easing linear|ease_in|ease_out|ease_in_out|hold. Properties: pos.x/y/z, \
rot.x/y/z, rotation.z, scale, opacity, trim_start, trim_end, morph, bend, cam.pos.x/y/z, \
cam.target.x/y/z, cam.focal_mm, cam.ortho_height, light.intensity, light.kelvin, \
material.roughness, material.metallic, material.opacity, material.emissive_intensity. \
DeleteKeyframe {track_id, frame}.
- SetTransform {object, position, rotation, scale} with at least one of the last three. MoveLight \
{light, position}. A place is always called position.
- SetLightParam {light, param: intensity|kelvin, value}. SetCameraParam {camera, param: \
focal_mm|aperture|iso|ortho_height, value}. SetMaterialParam {material, param: \
roughness|metallic|anisotropy|bump|base_color, value}.
- AddModifier {object, kind: bevel|radial_knurl|subdivision|mirror|array}. RemoveModifier {object, \
modifier}. SetModifierParam {object, modifier, param, value}. SetModifierEnabled {object, \
modifier, enabled}.
- SetVisibility {object, visible}. SetPostParam {param: ao|ao_enabled|exposure_ev, value}.
For a 2D/SVG motion-graphics piece: use an orthographic camera (projection: orthographic, \
ortho_height: 4.5 to 6), unlit materials with flat colours or CSS gradients, explicit layer \
values, vector shapes with trim_end draw-on tracks, kinetic text with animate_in, SVG artwork \
with node#part tracks, rounded-rect clip masks for reveals, and shots with flash/fade/wipe/whip \
transitions. For a product ad: a hero product on the cyclorama at real proportions (about 0.6 to \
1 m tall), a few generated maps, key and rim lights, an animated camera move over 4 to 6 seconds, \
and the camera framing the whole product. Refer to existing ids from the scene snapshot; new ids \
use letters, digits, _ and -.";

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

const NUMBER_FIELDS: [&str; 36] = [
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
    "ortho_height",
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
    "layer",
    "size",
    "circle",
    "max_width",
    "letter_spacing",
    "stagger",
    "shutter",
    "stroke",
    "wobble",
    "seed",
    "duration",
];
const INTEGER_FIELDS: [&str; 5] = ["fps", "frames", "segments", "seed", "samples"];
const SIGNED_INTEGER_FIELDS: [&str; 1] = ["layer"];
const BOOL_FIELDS: [&str; 10] = [
    "visible",
    "locked",
    "loop",
    "enabled",
    "unlit",
    "closed",
    "smooth",
    "round",
    "evenodd",
    "clear_clip",
];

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
                if SIGNED_INTEGER_FIELDS.contains(&key)
                    && let Some(n) = field.as_f64().filter(|n| n.fract() == 0.0)
                {
                    *field = json!(n as i64);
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
    if has("html") {
        return Some(
            "`html` nodes are not supported by the installed @motion-sdk/core 0.8.0 webgl WASM runtime",
        );
    }
    if op["svg"].is_object() && !op["svg"]["with"].is_null() {
        return Some("put `with` overrides on the object itself, not inside `svg`");
    }
    match op["type"].as_str()? {
        "SetTransform" if !placed && !has("rotation") && !has("scale") => {
            Some("give `position`, `rotation` or `scale` next to `object`")
        }
        "SetLight" if placed => {
            Some("SetLight cannot move a light; use MoveLight {light, position}")
        }
        "SetShots" => {
            if let Some(shots) = op["shots"].as_array() {
                for shot in shots {
                    let tr = &shot["transition"];
                    if tr.is_object() && (!tr["dissolve"].is_null() || !tr["dip"].is_null()) {
                        return Some(
                            "shot transitions `dissolve` and `dip` are not supported by @motion-sdk/core 0.8.0 webgl WASM; use flash, fade, wipe or whip",
                        );
                    }
                }
            }
            None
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
    fn parses_svg_text_node2d_and_shots_ops() {
        let svg_cmd = edit(json!({
            "type": "SetSvg",
            "id": "badge",
            "svg": {"src": "<svg viewBox=\"0 0 10 10\"></svg>", "width": 2.0}
        }))
        .unwrap();
        assert_eq!(svg_cmd["type"], "SetSvg");

        let text_cmd = edit(json!({
            "type": "SetText",
            "id": "title",
            "text": {"content": "Hello 2D", "font": "space_grotesk", "size": 0.6}
        }))
        .unwrap();
        assert_eq!(text_cmd["type"], "SetText");

        let node2d_cmd = edit(json!({
            "type": "SetNode2d",
            "id": "title",
            "layer": 10,
            "opacity": 0.85,
            "clip": {"rect": [3.0, 1.5], "radius": 0.1}
        }))
        .unwrap();
        assert_eq!(node2d_cmd["type"], "SetNode2d");

        let shots_cmd = edit(json!({
            "type": "SetShots",
            "shots": [{"name": "Open", "duration": 2.0, "transition": {"wipe": {"duration": 0.4}}}]
        }))
        .unwrap();
        assert_eq!(shots_cmd["type"], "SetShots");
    }

    #[test]
    fn rejects_unsupported_080_fields_with_readable_errors() {
        let html_err = edit(json!({
            "type": "AddObject",
            "id": "card",
            "html": "<div>nope</div>"
        }))
        .unwrap_err();
        assert!(html_err.contains("html"), "{html_err}");
        assert!(html_err.contains("0.8.0"), "{html_err}");

        let with_err = edit(json!({
            "type": "SetSvg",
            "id": "badge",
            "svg": {"src": "<svg></svg>", "with": {"opacity": 0.5}}
        }))
        .unwrap_err();
        assert!(with_err.contains("with"), "{with_err}");

        for variant in ["dissolve", "dip"] {
            let tr_err = edit(json!({
                "type": "SetShots",
                "shots": [{"name": "A", "duration": 1.0, "transition": {variant: {"duration": 0.3}}}]
            }))
            .unwrap_err();
            assert!(
                tr_err.contains("dissolve") || tr_err.contains("dip"),
                "{tr_err}"
            );
            assert!(tr_err.contains("flash, fade, wipe or whip"), "{tr_err}");
        }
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
