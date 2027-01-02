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
    Svg,
    Text,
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Projection {
    Perspective,
    Orthographic,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub projection: Option<Projection>,
    /// Visible height in metres when `projection` is `orthographic`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ortho_height: Option<f64>,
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

fn field_segments() -> u32 {
    96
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

/// A 2D vector shape drawn in the XY plane. Matches `@motion-sdk/scene` 0.8.0 `Shape`.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Shape2d {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rect: Option<[f64; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub circle: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ellipse: Option<[f64; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub polygon: Option<Vec<[f64; 2]>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bezier: Option<Vec<[f64; 2]>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<Vec<[f64; 2]>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub closed: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub radius: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub smooth: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub round: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trim: Option<[f64; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contours: Option<Vec<Vec<[f64; 2]>>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub evenodd: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub morph: Option<Vec<Vec<[f64; 2]>>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub taper: Option<[f64; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pressure: Option<Vec<f64>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wobble: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seed: Option<u32>,
}

/// Real geometry drawn by the viewport. Sizes are metres. Primitives are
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
    /// A 2D vector shape in the XY plane.
    Shape(Box<Shape2d>),
    /// A sheet over `[width, depth]` raised by waves and noise, such as dunes, a beach or water.
    Heightfield {
        #[serde(default = "unit_plane")]
        size: [f64; 2],
        /// Grid cells along the longer side.
        #[serde(default = "field_segments")]
        segments: u32,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        waves: Vec<Wave>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        noise: Option<FieldNoise>,
        /// Rise per metre along x and z.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        slope: Option<[f64; 2]>,
    },
    /// An outline in the XY plane pushed along Z and centred, such as a gear or a feather.
    Extrude {
        points: Vec<[f64; 2]>,
        #[serde(default = "quarter")]
        depth: f64,
        /// Radius that rounds both rims, in metres.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        bevel: Option<f64>,
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        holes: Vec<Vec<[f64; 2]>>,
    },
    /// Merged procedural scatter of many instances stored as `[x, y, z, rx, ry, rz, sx, sy, sz, seed]`.
    Scatter {
        shape: String,
        #[serde(default)]
        items: Vec<[f64; 10]>,
    },
}

/// One train of parallel crests across a height field.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Wave {
    /// Direction of travel in degrees from +x toward +z.
    pub angle: f64,
    pub length: f64,
    pub amplitude: f64,
    /// 0 is a sine; towards 1 the lee side steepens into a dune crest.
    #[serde(default)]
    pub sharpness: f64,
    /// In wavelengths.
    #[serde(default)]
    pub phase: f64,
}

/// Seeded value noise over a height field.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct FieldNoise {
    pub amplitude: f64,
    /// Size of the largest features, in metres.
    pub scale: f64,
    #[serde(default)]
    pub seed: u32,
    /// How far the noise bends wave crests, in metres.
    #[serde(default)]
    pub warp: f64,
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
            Self::Shape(_) => "shape",
            Self::Heightfield { .. } => "heightfield",
            Self::Extrude { .. } => "extrude",
            Self::Scatter { .. } => "scatter",
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct SvgBone {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pivot: Option<[f64; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<[f64; 2]>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub joints: Vec<[f64; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent: Option<String>,
}

/// An SVG drawing placed as a layered node. `src` accepts inline `<svg>` markup
/// or a project-relative `assets/*.svg` path (inlined before engine compilation).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct SvgProps {
    pub src: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<[f64; 2]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub bones: BTreeMap<String, SvgBone>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub morph: BTreeMap<String, Vec<String>>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum FontFamily {
    Inter,
    InterBold,
    SpaceGrotesk,
    JetbrainsMono,
    PlayfairDisplay,
    DisplayBlack,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum TextAlign {
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum TextAnimationPreset {
    Typewriter,
    FadeUp,
    PopIn,
    BlurIn,
    SplitFlip,
    FlipIn,
    DropIn,
    SpinIn,
    TumbleIn,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TextAnimation {
    pub preset: TextAnimationPreset,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stagger: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TextStroke {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    pub width: f64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TextCounter {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<f64>,
    pub to: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decimals: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prefix: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suffix: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub separator: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub easing: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TextScramble {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rate: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub glitch: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub charset: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TextSwap {
    pub words: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub every: Option<f64>,
    #[serde(default, rename = "loop", skip_serializing_if = "Option::is_none")]
    pub looped: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum TextDynamic {
    Counter(TextCounter),
    Scramble(TextScramble),
    Swap(TextSwap),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TextProps {
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font: Option<FontFamily>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_width: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub align: Option<TextAlign>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub depth: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub letter_spacing: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<TextStroke>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub animate_in: Option<TextAnimation>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dynamic: Option<TextDynamic>,
}

/// Rounded-rectangle clip mask attached to a node.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct ClipRect {
    pub rect: [f64; 2],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub radius: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub offset: Option<[f64; 2]>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct SizeMm {
    /// The width when `rectangular`.
    pub diameter: f64,
    pub height: f64,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub rectangular: bool,
}

/// How a game's physics treats an object.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum BodyType {
    Static,
    Kinematic,
    Dynamic,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct RigidBody {
    #[serde(rename = "type")]
    pub kind: BodyType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mass: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub friction: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub restitution: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ColliderShape {
    Box,
    Sphere,
    Capsule,
    Plane,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Collider {
    pub shape: ColliderShape,
    /// Full extents in metres before scale; the mesh size when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<[f64; 3]>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Controller {
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub params: BTreeMap<String, f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct ScriptRef {
    pub file: String,
}

/// Marks a group as one level of a game.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct LevelMarker {
    pub order: i32,
}

/// What a game reads from an object.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Components {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rigid_body: Option<RigidBody>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collider: Option<Collider>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub controller: Option<Controller>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub script: Option<ScriptRef>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub level: Option<LevelMarker>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub svg: Option<SvgProps>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<TextProps>,
    /// Stacking order for 2D/layered nodes (`-1000..=1000`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer: Option<i32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clip: Option<ClipRect>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// Per-part overrides applied to expanded SVG part ids (maps to `node.with`).
    #[serde(default, rename = "with", skip_serializing_if = "Option::is_none")]
    pub with_overrides: Option<BTreeMap<String, serde_json::Value>>,
    /// Part of a pre-rendered sample picture, so it cannot be moved on that picture.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub baked: bool,
    /// Copies of the mesh, each placed in the object's own space.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub instances: Vec<MeshInstance>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cast_shadows: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub components: Option<Components>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct MeshInstance {
    pub position: [f64; 3],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<[f64; 3]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<[f64; 3]>,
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
    /// Renders flat without scene lighting. Ideal for 2D vector, text and SVG graphics.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unlit: Option<bool>,
    /// Surface detail the engine adds under these values, such as brushing or weathering.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<Finish>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Finish {
    BrushedMetal,
    Gold,
    Ceramic,
    Rock,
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
    /// Built-in studio reflections and fill; `studio` when absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reflections: Option<Reflections>,
    /// A gradient sky in place of the backdrop colour; it also lights the scene.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sky: Option<SkyColors>,
    /// Distance haze, which the Film renderer scatters light through.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub haze: Option<Haze>,
    /// Weather changes on the timeline, each holding from its frame until the next.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub cues: Vec<SkyCue>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct SkyColors {
    pub zenith: String,
    pub horizon: String,
    pub ground: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Haze {
    pub color: String,
    /// Extinction per metre, 0..1.
    pub density: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct SkyCue {
    pub frame: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sky: Option<SkyColors>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub haze: Option<Haze>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum Reflections {
    Studio,
    /// Only the scene's own lights, for night interiors and dusk.
    None,
}

impl Default for Environment {
    fn default() -> Self {
        Self {
            sky_asset: None,
            intensity: 1.0,
            rotation: 0.0,
            cyclorama_color: None,
            reflections: None,
            sky: None,
            haze: None,
            cues: Vec::new(),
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
pub struct MotionBlur {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub samples: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shutter: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct ShotCamera {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub position: Option<[f64; 3]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<[f64; 3]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fov: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focal_length: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub projection: Option<Projection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ortho_height: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TransitionColor {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TransitionWipe {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub angle: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TransitionWhip {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub angle: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub distance: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
}

/// Shot transitions accepted by `@motion-sdk/core` 0.8.0 webgl WASM.
/// (`dissolve` and `dip` exist in the 0.8.0 TS types but are rejected by WASM.)
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ShotTransition {
    Flash(TransitionColor),
    Fade(TransitionColor),
    Wipe(TransitionWipe),
    Whip(TransitionWhip),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Shot {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub duration: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub camera: Option<ShotCamera>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<ShotCamera>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub easing: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transition: Option<ShotTransition>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motion_blur: Option<MotionBlur>,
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
    /// Optional shot sequence with transitions and per-shot motion blur.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub shots: Vec<Shot>,
}
