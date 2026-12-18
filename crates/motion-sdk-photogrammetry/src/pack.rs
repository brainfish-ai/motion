//! The head pack (`<name>.pack.json`), the solved cameras (`cameras.json`)
//! and the Motion SDK scenes written next to them.
//!
//! The scenes use only fields the renderer already has: the albedo as
//! `map`, the detail normal as `normal_map`, roughness in
//! `metallic_roughness_map`, and `sheen` standing in for subsurface
//! scattering. Thickness, the lip mask and the wrinkle maps are described
//! in the pack, with the ARKit blendshapes that drive each wrinkle map, for
//! hosts and future renderer support; the preview scene shows every
//! expression with its wrinkles composited at full weight.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::arkit::Side;
use crate::camera::CameraPose;
use crate::regions::Region;

/// A file in the output directory and its hash.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PackFile {
    /// Relative to the pack file.
    pub path: String,
    /// SHA-256 of the file.
    pub sha256: String,
}

/// How a map's values are encoded.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ColorSpace {
    /// Colour, sRGB encoded.
    Srgb,
    /// Data: normals, masks, roughness.
    Linear,
}

/// A baked map.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PackMap {
    /// Relative to the pack file.
    pub path: String,
    /// SHA-256 of the PNG.
    pub sha256: String,
    /// How to sample it.
    pub color_space: ColorSpace,
    /// What the channels hold.
    pub channels: String,
}

/// Every map of the pack.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PackMaps {
    /// Delit base colour, blended from every view.
    pub albedo: PackMap,
    /// Tangent-space detail normal (+Y green up).
    pub normal_detail: PackMap,
    /// Grey roughness.
    pub roughness: PackMap,
    /// Roughness in green, ready for a material's `metallic_roughness_map`.
    pub metallic_roughness: PackMap,
    /// Grey thickness for subsurface: white is thin (ears, nostrils).
    pub thickness: PackMap,
    /// Grey mask of the lips' red.
    pub lip_mask: PackMap,
    /// How well the views saw each texel (green), its best view (blue).
    pub coverage: PackMap,
    /// Left/right split for one-sided wrinkle drivers (present with
    /// expressions).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wrinkle_sides: Option<PackMap>,
}

/// An ARKit blendshape driving a wrinkle map.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Driver {
    /// ARKit blendshape name.
    pub blendshape: String,
    /// The blendshape's weight in the photographed expression: the map
    /// shows at full strength when the live weight reaches it.
    pub peak: f32,
    /// `left`: only where `wrinkle_sides` is white; `right`: where it is
    /// black; `both`: everywhere.
    pub side: Side,
}

/// Wrinkle maps for one expression. At runtime, per texel:
/// `w = clamp(max over drivers of (weight / peak) * side, 0, 1)`, then
/// `normal = blend(normal_detail, slerp(flat, wrinkle normal, w))` and
/// `albedo += w * albedo_range * (wrinkle albedo * 2 - 1)` in linear light.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PackWrinkle {
    /// Expression name from the recipe.
    pub name: String,
    /// The ARKit weights of the photographed expression.
    pub weights: BTreeMap<String, f32>,
    /// Regions the maps were kept to.
    pub regions: Vec<Region>,
    /// Blendshapes that fade the maps in: the strongest wins.
    pub drivers: Vec<Driver>,
    /// Tangent-space normal delta (flat `128, 128, 255` where nothing
    /// changes).
    pub normal: PackMap,
    /// Linear albedo delta, `128` = no change.
    pub albedo: PackMap,
    /// Linear albedo change at `0` or `255` in `albedo`.
    pub albedo_range: f32,
    /// The albedo and normal with this expression applied at full weight.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_albedo: Option<PackMap>,
    /// The detail normal with this expression applied at full weight.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_normal: Option<PackMap>,
}

/// A landmark in model space.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PackLandmark {
    /// Model-space position.
    pub position: [f64; 3],
    /// Estimated from the mesh bounds rather than given in the recipe.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub estimated: bool,
}

/// Landmark fit of a camera.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FitStats {
    /// Landmarks the fit used.
    pub landmarks: u32,
    /// RMS reprojection error of the nominal pose, in pixels.
    pub rms_before_px: f64,
    /// RMS reprojection error after the fit, in pixels.
    pub rms_after_px: f64,
}

/// A solved neutral view camera.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ViewCamera {
    /// View id from the recipe.
    pub id: String,
    /// The image, as listed in the manifest's inputs.
    pub image: String,
    /// Orbit angles in degrees, after the landmark fit.
    pub yaw: f64,
    /// Degrees; positive looks down on the head.
    pub pitch: f64,
    /// Degrees around the view axis.
    pub roll: f64,
    /// Camera distance from the orbit target in model units.
    pub distance: f64,
    /// The camera the view was projected from.
    pub pose: CameraPose,
    /// Landmark fit, when the view had landmarks.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fit: Option<FitStats>,
}

/// A solved expression view camera.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ExpressionCamera {
    pub expression: String,
    /// The neutral view it matches.
    pub view: String,
    pub image: String,
    /// The camera the expression image was projected from.
    pub pose: CameraPose,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fit: Option<FitStats>,
}

/// `cameras.json`: landmarks and every solved camera.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Cameras {
    /// 3D landmarks on the mesh.
    pub landmarks: BTreeMap<String, PackLandmark>,
    /// Inter-ocular distance in model units.
    pub iod: f64,
    /// Neutral views.
    pub views: Vec<ViewCamera>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub expressions: Vec<ExpressionCamera>,
}

impl Cameras {
    pub fn view(&self, id: &str) -> Option<&ViewCamera> {
        self.views.iter().find(|v| v.id == id)
    }

    pub fn expression(&self, name: &str, view: &str) -> Option<&ExpressionCamera> {
        self.expressions
            .iter()
            .find(|e| e.expression == name && e.view == view)
    }

    /// Model-space landmark positions.
    pub fn points(&self) -> BTreeMap<String, [f64; 3]> {
        self.landmarks
            .iter()
            .map(|(k, v)| (k.clone(), v.position))
            .collect()
    }
}

/// A baked head: the mesh, its maps, its wrinkle maps and how ARKit
/// blendshapes drive them, the landmarks and the cameras it was baked from.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct HeadPack {
    /// `motion-sdk-head-pack/1`.
    pub format: String,
    /// Pack name from the recipe.
    pub name: String,
    /// Edge of every map in texels.
    pub resolution: u32,
    /// The head as GLB, with its morph targets.
    pub mesh: PackFile,
    /// The mesh's morph target names (ARKit names drive `model.morph`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub morph_targets: Vec<String>,
    /// Texture maps, all `resolution` square.
    pub maps: PackMaps,
    /// Expression wrinkle deltas and the blendshapes that drive them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub wrinkles: Vec<PackWrinkle>,
    /// 3D landmarks on the mesh.
    pub landmarks: BTreeMap<String, PackLandmark>,
    /// Inter-ocular distance in model units.
    pub iod: f64,
    /// The solved camera of every view.
    pub views: Vec<ViewCamera>,
    /// Ready-to-render scene with the head and its maps.
    pub scene: String,
    /// The textures and material alone, to merge into another scene.
    pub material: String,
    /// The neutral head next to every expression at full weight.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview: Option<String>,
}

/// Texture size hint for the scene: the renderer stores 1024 unless asked.
fn texture(src: &str, res: u32) -> Value {
    if res > 1024 {
        json!({ "src": src, "size": res.min(4096) })
    } else {
        json!({ "src": src })
    }
}

/// Skin material wired to the given textures.
fn skin(albedo: &str, normal: &str, mr: &str) -> Value {
    json!({
        "color": "#ffffff",
        "roughness": 1,
        "metalness": 0,
        "map": { "texture": albedo },
        "normal_map": { "texture": normal },
        "metallic_roughness_map": { "texture": mr },
        "sheen": 0.3,
        "sheen_color": "#ff9a80",
        "sheen_roughness": 0.55
    })
}

/// Textures and the skin material, keyed by the pack name.
pub fn material_scene(pack: &HeadPack) -> Value {
    let n = &pack.name;
    let r = pack.resolution;
    json!({
        "textures": {
            format!("{n}_albedo"): texture(&pack.maps.albedo.path, r),
            format!("{n}_normal"): texture(&pack.maps.normal_detail.path, r),
            format!("{n}_metal_rough"): texture(&pack.maps.metallic_roughness.path, r),
        },
        "materials": {
            format!("{n}_skin"): skin(&format!("{n}_albedo"), &format!("{n}_normal"), &format!("{n}_metal_rough")),
        }
    })
}

fn scene_base(width: u32, height: u32, position: [f64; 3], target: [f64; 3], fov: f64) -> Value {
    json!({
        "canvas": { "width": width, "height": height },
        "camera": { "fov": fov, "position": position, "target": target },
        "environment": {
            "background": { "radial_gradient": { "inner": "#3b3f47", "outer": "#121418" } }
        },
        "lighting": { "rig": "studio_soft" }
    })
}

fn merge(into: &mut Value, from: Value) {
    if let (Value::Object(a), Value::Object(b)) = (into, from) {
        for (k, v) in b {
            a.insert(k, v);
        }
    }
}

/// The front camera of the bake (the first view facing within 20 degrees
/// of the face, else the first view).
fn front(pack: &HeadPack) -> Option<&ViewCamera> {
    pack.views
        .iter()
        .find(|v| v.yaw.abs() <= 20.0 && v.pitch.abs() <= 20.0)
        .or(pack.views.first())
}

/// The head under a studio rig, seen from the front view's camera.
pub fn scene(pack: &HeadPack) -> Value {
    let (pos, target, fov) = match front(pack) {
        Some(v) => (v.pose.position, v.pose.target, v.pose.fov),
        None => ([0.0, 0.0, 1.0], [0.0; 3], 20.0),
    };
    let mut s = scene_base(1024, 1024, pos, target, fov);
    merge(&mut s, material_scene(pack));
    merge(
        &mut s,
        json!({
            "nodes": {
                pack.name.clone(): {
                    "mesh": {
                        "geometry": { "model": { "src": pack.mesh.path } },
                        "material": format!("{}_skin", pack.name)
                    }
                }
            }
        }),
    );
    s
}

/// The neutral head and each expression side by side, every expression
/// with its wrinkle maps applied at full weight and, where the mesh has
/// them, its ARKit morph targets set.
pub fn preview_scene(pack: &HeadPack, head_width: f64, head_height: f64) -> Value {
    let n = &pack.name;
    let r = pack.resolution;
    let count = 1 + pack.wrinkles.len();
    let spacing = head_width * 1.3;
    let target = front(pack).map(|v| v.pose.target).unwrap_or([0.0; 3]);
    let half_fov = 10.0f64.to_radians();
    let tan = libm::tan(half_fov);
    let dist = (spacing / (2.0 * tan)).max(0.65 * head_height / tan);
    let mid = (count - 1) as f64 * spacing * 0.5;
    let centre = [target[0] + mid, target[1], target[2]];
    let mut s = scene_base(
        640 * count as u32,
        640,
        [centre[0], centre[1], centre[2] + dist],
        centre,
        20.0,
    );
    merge(&mut s, material_scene(pack));
    let mut textures = serde_json::Map::new();
    let mut materials = serde_json::Map::new();
    let mut nodes = serde_json::Map::new();
    nodes.insert(
        format!("{n}_neutral"),
        json!({
            "mesh": {
                "geometry": { "model": { "src": pack.mesh.path } },
                "material": format!("{n}_skin")
            }
        }),
    );
    for (i, w) in pack.wrinkles.iter().enumerate() {
        let (Some(pa), Some(pn)) = (&w.preview_albedo, &w.preview_normal) else {
            continue;
        };
        let ta = format!("{n}_{}_albedo", w.name);
        let tn = format!("{n}_{}_normal", w.name);
        textures.insert(ta.clone(), texture(&pa.path, r));
        textures.insert(tn.clone(), texture(&pn.path, r));
        let mat = format!("{n}_{}_skin", w.name);
        materials.insert(mat.clone(), skin(&ta, &tn, &format!("{n}_metal_rough")));
        let morph: BTreeMap<&String, f32> = w
            .weights
            .iter()
            .filter(|(k, _)| pack.morph_targets.contains(k))
            .map(|(k, v)| (k, *v))
            .collect();
        let mut model = json!({ "src": pack.mesh.path });
        if !morph.is_empty() {
            model["morph"] = json!(morph);
        }
        nodes.insert(
            format!("{n}_{}", w.name),
            json!({
                "mesh": { "geometry": { "model": model }, "material": mat },
                "transform": { "position": [spacing * (i + 1) as f64, 0, 0] }
            }),
        );
    }
    if let Some(Value::Object(t)) = s.get_mut("textures") {
        t.extend(textures);
    }
    if let Some(Value::Object(m)) = s.get_mut("materials") {
        m.extend(materials);
    }
    s["nodes"] = Value::Object(nodes);
    s
}

/// Pretty JSON with a trailing newline.
pub fn pretty(v: &impl Serialize) -> String {
    let mut s = serde_json::to_string_pretty(v).expect("serialises");
    s.push('\n');
    s
}
