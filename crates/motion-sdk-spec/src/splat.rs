//! Gaussian splats (`splats` on nodes): a cloud of small oriented, soft
//! discs that together draw a surface. They come from signed-distance
//! shapes sampled at a spacing (procedural, as in pixel-art splat scenes),
//! from a `.ply` or `.splat` file, or both. Opt-in: native tools and the
//! separate splat browser bundles have them; the default bundles do not.

use crate::{Color, Vec3};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// A node's cloud of Gaussian splats.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Splats {
    /// Signed-distance shapes, combined into one surface that is sampled
    /// into splats. Shapes with `subtract` are carved out of the union of
    /// the others.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub shapes: Vec<SplatShape>,
    /// Triangle meshes (glTF or GLB: Blender and modelling-kit exports)
    /// sampled into splats at the cloud's spacing, with the cloud's baked
    /// `light`. The shapes' signed-distance field casts their shadows.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub meshes: Vec<SplatMesh>,
    /// A `.ply` (3D Gaussian Splatting export) or `.splat` file: a path
    /// relative to the scene, a URL (browser) or a data URI. Its splats
    /// are drawn along with the shapes' and are not re-lit.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub src: Option<String>,
    /// Distance between neighbouring splats on a shape's surface, in
    /// world units (0.01 to 2). Smaller is denser and slower.
    #[schemars(range(min = 0.01, max = 2.0))]
    pub spacing: f32,
    /// Edge softness, 0..1. 1 is a Gaussian that fades into its
    /// neighbours (sorted back to front and blended); 0 is a solid disc
    /// that writes depth, with no sorting and no blending, which keeps
    /// pixel-art frames crisp.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub falloff: f32,
    /// Size multiplier for every splat (procedural and loaded).
    #[schemars(range(min = 0.05, max = 20.0))]
    pub scale: f32,
    /// Opacity multiplier, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub opacity: f32,
    /// Light baked into the procedural splats' colours once, when the
    /// scene loads: sun with soft shadows, sky and lamps. Without it the
    /// splats keep their plain shape colours.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub light: Option<SplatLight>,
    /// Brightness in stops, applied when drawing (-4..4; +1 doubles it),
    /// for baked and loaded splats alike, without re-baking.
    #[serde(skip_serializing_if = "is_zero")]
    #[schemars(range(min = -4.0, max = 4.0))]
    pub exposure: f32,
    /// Colour saturation, 0..2 (0 grey, 1 as baked, 2 vivid).
    #[serde(skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 2.0))]
    pub saturation: f32,
    /// Colour the splats are multiplied by (white leaves them as they are).
    #[serde(skip_serializing_if = "is_white")]
    pub tint: Color,
    /// Fade into the scene's `environment.fog` with distance, like meshes
    /// do (default true). `false` keeps the cloud crisp through the fog.
    #[serde(skip_serializing_if = "is_true")]
    pub fog: bool,
}

fn is_one(v: &f32) -> bool {
    *v == 1.0
}
fn is_white(c: &Color) -> bool {
    *c == Color::WHITE
}
fn is_true(b: &bool) -> bool {
    *b
}

impl Default for Splats {
    fn default() -> Self {
        Self {
            shapes: Vec::new(),
            meshes: Vec::new(),
            src: None,
            spacing: 0.08,
            falloff: 1.0,
            scale: 1.0,
            opacity: 1.0,
            light: None,
            exposure: 0.0,
            saturation: 1.0,
            tint: Color::WHITE,
            fog: true,
        }
    }
}

/// A glTF/GLB model whose surface is sampled into splats.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SplatMesh {
    /// The model: a path relative to the scene, a URL (browser) or a
    /// `data:model/gltf-binary;base64,` URI.
    pub src: String,
    /// Colour and noise per glTF mesh or node name. Only the named parts
    /// are sampled; when empty, every part is, in the default grey.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub parts: std::collections::BTreeMap<String, SplatPart>,
    /// Scale the model so its largest side is this long, standing on its
    /// base (as `model.fit` does).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.001, max = 1000.0))]
    pub fit: Option<f32>,
    /// Offset of the model in the node's space.
    #[serde(default)]
    pub position: Vec3,
    /// Euler rotation in degrees (XYZ).
    #[serde(default)]
    pub rotation: Vec3,
    /// Uniform scale.
    #[serde(default = "one")]
    #[schemars(range(min = 0.001, max = 1000.0))]
    pub scale: f32,
    /// Splat spacing for this model. Defaults to the cloud's `spacing`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.01, max = 2.0))]
    pub spacing: Option<f32>,
    /// Play one of the file's clips: the splats stay on the surface they
    /// were sampled from as it moves (skinned joints, morph targets and
    /// animated nodes). Their baked light stays as sampled in the rest
    /// pose. Without it the cloud keeps the rest pose.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub animation: Option<crate::ModelAnimation>,
}

/// Look of one part of a [`SplatMesh`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct SplatPart {
    /// Surface colour.
    pub color: Color,
    /// Colour variation from 3D noise, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub noise: f32,
    /// Size of the noise features in world units.
    #[schemars(range(min = 0.01, max = 100.0))]
    pub noise_scale: f32,
    /// Glows: skips the baked light.
    pub emissive: bool,
}

impl Default for SplatPart {
    fn default() -> Self {
        Self {
            color: default_color(),
            noise: 0.0,
            noise_scale: default_noise_scale(),
            emissive: false,
        }
    }
}

/// One signed-distance shape of a splat cloud.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SplatShape {
    /// The primitive.
    pub shape: SplatSdf,
    /// Centre of the shape in the node's space.
    #[serde(default)]
    pub position: Vec3,
    /// Euler rotation in degrees (XYZ).
    #[serde(default)]
    pub rotation: Vec3,
    /// Surface colour.
    #[serde(default = "default_color")]
    pub color: Color,
    /// Carve this shape out of the shapes before it instead of adding it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub subtract: bool,
    /// Smooth-union radius with the shapes before it, in world units (0 is
    /// a hard union).
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0, max = 4.0))]
    pub blend: f32,
    /// Colour variation from 3D noise, 0..1: stonework, plaster, grain.
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub noise: f32,
    /// Splat spacing for this shape (a coarse one for a big flat road, a
    /// fine one for a face). Defaults to the cloud's `spacing`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.01, max = 2.0))]
    pub spacing: Option<f32>,
    /// Size of the noise features in world units.
    #[serde(default = "default_noise_scale")]
    #[schemars(range(min = 0.01, max = 100.0))]
    pub noise_scale: f32,
    /// Skip the baked light for this shape: lamp glass, neon or a lit
    /// window keeps its colour, drawn 4x brighter so it can glow.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub emissive: bool,
}

fn default_color() -> Color {
    Color::rgb(0.8, 0.8, 0.8)
}
fn default_noise_scale() -> f32 {
    0.3
}
fn is_zero(v: &f32) -> bool {
    *v == 0.0
}

/// A signed-distance primitive, centred on the shape's position. Single
/// key, like the mesh geometries.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum SplatSdf {
    /// A ball.
    Sphere {
        /// Ball radius in world units.
        #[serde(default = "one")]
        radius: f32,
    },
    /// A box with optionally rounded edges.
    Box {
        /// Width, height and depth in world units.
        #[serde(default = "ones")]
        size: Vec3,
        /// Edge rounding radius.
        #[serde(default)]
        round: f32,
    },
    /// An upright (Y axis) cylinder.
    Cylinder {
        /// Radius in world units.
        #[serde(default = "half")]
        radius: f32,
        /// Height in world units.
        #[serde(default = "one")]
        height: f32,
        /// Edge rounding radius.
        #[serde(default)]
        round: f32,
    },
    /// An upright (Y axis) capsule: a cylinder of `length` between two
    /// hemispheres.
    Capsule {
        /// Radius of the cylinder and its caps, in world units.
        #[serde(default = "half")]
        radius: f32,
        /// Length of the straight part between the caps, in world units.
        #[serde(default = "one")]
        length: f32,
    },
    /// A stretched ball.
    Ellipsoid {
        /// Radius along each axis, in world units.
        #[serde(default = "ones")]
        radii: Vec3,
    },
}

fn one() -> f32 {
    1.0
}
fn half() -> f32 {
    0.5
}
fn ones() -> Vec3 {
    [1.0; 3]
}

/// Light baked into splat colours.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct SplatLight {
    /// Direction toward the sun.
    pub sun_direction: Vec3,
    /// Sunlight colour.
    pub sun_color: Color,
    /// Sun strength (0 turns the sun off).
    #[schemars(range(min = 0.0, max = 16.0))]
    pub sun_intensity: f32,
    /// Ambient light from above (surfaces facing up).
    pub sky: Color,
    /// Ambient light from below (surfaces facing down).
    pub ground: Color,
    /// Soft shadows from the sun and the lamps, marched through the
    /// shapes' distance field.
    pub shadows: bool,
    /// Point lights that colour what is near them.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub lamps: Vec<SplatLamp>,
}

impl Default for SplatLight {
    fn default() -> Self {
        Self {
            sun_direction: [0.45, 0.8, 0.4],
            sun_color: Color::rgb(1.0, 0.95, 0.85),
            sun_intensity: 1.0,
            sky: Color::rgb(0.55, 0.62, 0.8),
            ground: Color::rgb(0.3, 0.28, 0.3),
            shadows: true,
            lamps: Vec::new(),
        }
    }
}

/// A point light baked into splat colours.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SplatLamp {
    /// Where the lamp is, in the node's space.
    pub position: Vec3,
    /// Light colour.
    #[serde(default = "default_color")]
    pub color: Color,
    /// Strength at the lamp's own surface.
    #[serde(default = "one")]
    #[schemars(range(min = 0.0, max = 64.0))]
    pub intensity: f32,
    /// Distance at which its light has faded out, in world units.
    #[serde(default = "default_radius")]
    #[schemars(range(min = 0.05, max = 100.0))]
    pub radius: f32,
}

fn default_radius() -> f32 {
    3.0
}
