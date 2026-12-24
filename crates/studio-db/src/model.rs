//! The serialisable scene document. Field names are shared with the TypeScript engine.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ObjectKind {
    Root,
    Group,
    Mesh,
    Floor,
    Light,
    Camera,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Transform {
    /// Metres.
    pub position: [f64; 3],
    /// Degrees, XYZ order.
    pub rotation: [f64; 3],
    pub scale: [f64; 3],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ModifierKind {
    Bevel,
    RadialKnurl,
    Subdivision,
    Mirror,
    Array,
}

impl ModifierKind {
    pub fn id(self) -> &'static str {
        match self {
            Self::Bevel => "bevel",
            Self::RadialKnurl => "radial_knurl",
            Self::Subdivision => "subdivision",
            Self::Mirror => "mirror",
            Self::Array => "array",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Bevel => "Bevel",
            Self::RadialKnurl => "Radial Knurl",
            Self::Subdivision => "Subdivision",
            Self::Mirror => "Mirror",
            Self::Array => "Array",
        }
    }

    pub fn default_params(self) -> BTreeMap<String, f64> {
        let entries: &[(&str, f64)] = match self {
            Self::Bevel => &[("segments", 3.0), ("width_mm", 0.6)],
            Self::RadialKnurl => &[("depth_mm", 0.35), ("pitch_mm", 0.8), ("teeth", 48.0)],
            Self::Subdivision => &[("levels", 2.0)],
            Self::Mirror => &[("axis", 0.0)],
            Self::Array => &[("count", 3.0), ("offset_mm", 20.0)],
        };
        entries.iter().map(|(k, v)| (k.to_string(), *v)).collect()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Modifier {
    pub id: String,
    pub kind: ModifierKind,
    pub label: String,
    pub enabled: bool,
    pub params: BTreeMap<String, f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum LightKind {
    Directional,
    Spot,
    Point,
    /// A softbox: wide, soft-edged and aimed at its target.
    Area,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct LightProps {
    /// Relative intensity, 1.0 is the rig default.
    pub intensity: f64,
    pub kelvin: f64,
    /// Unset means `area`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<LightKind>,
    /// `#rrggbb` that replaces the colour derived from `kelvin`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// Where the light points, in metres. Unset means the origin.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<[f64; 3]>,
    /// Cone half-angle in degrees for spot lights.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub angle: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct CameraProps {
    pub focal_mm: f64,
    pub aperture: f64,
    pub iso: f64,
    /// Look-at point in metres. Unset means the camera's rotation aims it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<[f64; 3]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub near: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub far: Option<f64>,
}

fn one() -> f64 {
    1.0
}

fn half() -> f64 {
    0.5
}

fn quarter() -> f64 {
    0.25
}

fn unit_box() -> [f64; 3] {
    [1.0, 1.0, 1.0]
}

fn unit_plane() -> [f64; 2] {
    [1.0, 1.0]
}

fn lathe_segments() -> u32 {
    64
}

fn cyc_width() -> f64 {
    12.0
}

fn cyc_depth() -> f64 {
    9.0
}

fn cyc_height() -> f64 {
    6.0
}

fn cyc_radius() -> f64 {
    1.6
}

/// Real geometry drawn by the 3D viewport. Sizes are metres. Primitives are
/// centred on the object's origin, `lathe` points are measured from it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Geometry {
    Box {
        #[serde(default = "unit_box")]
        size: [f64; 3],
        /// Radius that rounds the edges, in metres.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bevel: Option<f64>,
        /// 0..1; above zero the box is a faceted, uneven block such as ice.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        irregularity: Option<f64>,
        /// Picks which uneven shape `irregularity` makes.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        seed: Option<u32>,
    },
    Sphere {
        #[serde(default = "half")]
        radius: f64,
    },
    Cylinder {
        #[serde(default = "half")]
        radius: f64,
        #[serde(default = "one")]
        height: f64,
    },
    Cone {
        #[serde(default = "half")]
        radius: f64,
        #[serde(default = "one")]
        height: f64,
    },
    Torus {
        #[serde(default = "half")]
        radius: f64,
        #[serde(default = "quarter")]
        tube: f64,
    },
    /// A horizontal sheet, `[width, depth]`.
    Plane {
        #[serde(default = "unit_plane")]
        size: [f64; 2],
    },
    Capsule {
        #[serde(default = "quarter")]
        radius: f64,
        #[serde(default = "one")]
        length: f64,
    },
    /// A profile of `[radius, height]` points, bottom to top, revolved about Y.
    Lathe {
        points: Vec<[f64; 2]>,
        #[serde(default = "lathe_segments")]
        segments: u32,
    },
    /// A seamless studio floor that curves up into a back wall.
    Cyclorama {
        #[serde(default = "cyc_width")]
        width: f64,
        #[serde(default = "cyc_depth")]
        depth: f64,
        #[serde(default = "cyc_height")]
        height: f64,
        #[serde(default = "cyc_radius")]
        radius: f64,
    },
}

impl Geometry {
    pub fn kind_name(&self) -> &'static str {
        match self {
            Self::Box { .. } => "box",
            Self::Sphere { .. } => "sphere",
            Self::Cylinder { .. } => "cylinder",
            Self::Cone { .. } => "cone",
            Self::Torus { .. } => "torus",
            Self::Plane { .. } => "plane",
            Self::Capsule { .. } => "capsule",
            Self::Lathe { .. } => "lathe",
            Self::Cyclorama { .. } => "cyclorama",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct SizeMm {
    /// The width when `rectangular`.
    pub diameter: f64,
    pub height: f64,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub rectangular: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct SceneObject {
    pub id: String,
    pub name: String,
    pub kind: ObjectKind,
    pub parent: Option<String>,
    pub visible: bool,
    pub locked: bool,
    pub transform: Transform,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub modifiers: Vec<Modifier>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub light: Option<LightProps>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub camera: Option<CameraProps>,
    /// Position of the object in the sample render, in percent of width and height.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<[f64; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size_mm: Option<SizeMm>,
    /// Short name used in scene diffs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diff_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub geometry: Option<Geometry>,
    /// Part of a pre-rendered sample picture, so it cannot be moved on that picture.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub baked: bool,
}

/// Image files under `assets/` bound to a material.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TextureSet {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub albedo: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub normal: Option<String>,
    /// Multiplies `roughness`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roughness: Option<String>,
    /// Multiplies `metallic`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metallic: Option<String>,
    /// A label laid over the albedo (or base colour) inside `decal_rect`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decal: Option<String>,
}

impl TextureSet {
    pub const SLOTS: [&'static str; 5] = ["albedo", "normal", "roughness", "metallic", "decal"];

    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    pub fn slot(&self, name: &str) -> Option<&String> {
        match name {
            "albedo" => self.albedo.as_ref(),
            "normal" => self.normal.as_ref(),
            "roughness" => self.roughness.as_ref(),
            "metallic" => self.metallic.as_ref(),
            "decal" => self.decal.as_ref(),
            _ => None,
        }
    }

    pub fn slot_mut(&mut self, name: &str) -> Option<&mut Option<String>> {
        match name {
            "albedo" => Some(&mut self.albedo),
            "normal" => Some(&mut self.normal),
            "roughness" => Some(&mut self.roughness),
            "metallic" => Some(&mut self.metallic),
            "decal" => Some(&mut self.decal),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Material {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub base_color: String,
    pub metallic: f64,
    pub roughness: f64,
    pub anisotropy: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bump: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub diff_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clearcoat: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clearcoat_roughness: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transmission: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ior: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f64>,
    /// Strength of the normal map, 0..10; 1 as baked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub normal_scale: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emissive: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emissive_intensity: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub textures: Option<TextureSet>,
    /// `[u0, v0, u1, v1]` region the decal covers, v measured from the top of the image.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decal_rect: Option<[f64; 4]>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct PostSettings {
    pub ao: Option<f64>,
    pub ao_enabled: bool,
    pub exposure_ev: f64,
    pub tonemap: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Shading {
    Solid,
    Lit,
    /// The final raster mode. Saved as `path_trace`, a name that predates the honest label.
    PathTrace,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct RenderSettings {
    /// Saved with the project, like `spp`, `max_spp` and `bounces`. The renderer reads none
    /// of the four: it rasterises, and only `shading` changes the picture.
    pub path_tracer: bool,
    pub shading: Shading,
    pub spp: u32,
    pub max_spp: u32,
    pub bounces: u32,
}

/// How a value travels from a keyframe to the next one. Unset means `ease_in_out`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Easing {
    Linear,
    EaseIn,
    EaseOut,
    EaseInOut,
    Hold,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Keyframe {
    pub frame: f64,
    pub value: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub easing: Option<Easing>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Track {
    pub id: String,
    pub object: String,
    pub property: String,
    pub label: String,
    pub keys: Vec<Keyframe>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Timeline {
    pub fps: u32,
    pub frames: u32,
    #[serde(default)]
    pub markers: Vec<f64>,
    pub tracks: Vec<Track>,
    /// Whether playback and export wrap around. Unset means `true`.
    #[serde(default, rename = "loop", skip_serializing_if = "Option::is_none")]
    pub looped: Option<bool>,
}

fn full_intensity() -> f64 {
    1.0
}

/// The sky and backdrop around the subject.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Environment {
    /// Equirectangular image under `assets/`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sky_asset: Option<String>,
    #[serde(default = "full_intensity")]
    pub intensity: f64,
    /// Degrees about Y.
    #[serde(default)]
    pub rotation: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cyclorama_color: Option<String>,
}

impl Default for Environment {
    fn default() -> Self {
        Self {
            sky_asset: None,
            intensity: 1.0,
            rotation: 0.0,
            cyclorama_color: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Script {
    pub name: String,
    pub source: String,
}

/// Which document value a literal in a scene script is bound to.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum BindingTarget {
    Material {
        material: String,
        param: String,
    },
    Modifier {
        object: String,
        modifier: String,
        param: String,
    },
    Position {
        object: String,
    },
    Light {
        light: String,
        param: String,
    },
    Camera {
        camera: String,
        param: String,
    },
    Post {
        param: String,
    },
    Size {
        object: String,
        dim: String,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct ScriptBinding {
    pub script: String,
    /// Text that starts the block containing the literal.
    pub block: String,
    pub key: String,
    pub min_decimals: usize,
    pub target: BindingTarget,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Document {
    pub id: String,
    pub name: String,
    pub template: String,
    pub render_asset: Option<String>,
    pub verify_asset: Option<String>,
    pub thumb_position: String,
    pub updated: String,
    pub loc: u32,
    pub tris: u32,
    pub default_selection: Option<String>,
    pub main_script: String,
    pub graph_file: String,
    pub objects: Vec<SceneObject>,
    pub materials: Vec<Material>,
    pub post: PostSettings,
    pub render: RenderSettings,
    pub timeline: Timeline,
    pub scripts: Vec<Script>,
    pub bindings: Vec<ScriptBinding>,
    /// Node graph layout, interpreted by the UI.
    pub graph: serde_json::Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub environment: Option<Environment>,
    /// Camera the viewport and exports look through. Unset means the first camera.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_camera: Option<String>,
}
