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

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct LightProps {
    /// Relative intensity, 1.0 is the rig default.
    pub intensity: f64,
    pub kelvin: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct CameraProps {
    pub focal_mm: f64,
    pub aperture: f64,
    pub iso: f64,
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
    PathTrace,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct RenderSettings {
    pub path_tracer: bool,
    pub shading: Shading,
    pub spp: u32,
    pub max_spp: u32,
    pub bounces: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Keyframe {
    pub frame: f64,
    pub value: f64,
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
}
