//! Rigid-body physics: bodies on nodes, simulated once when the scene loads
//! and played back on the timeline (deterministic and scrubbable).

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::Vec3;

/// World settings for every `body`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Physics {
    /// Acceleration in m/s² (default Earth gravity, down).
    pub gravity: Vec3,
    /// Height of an endless solid floor; `null` for none.
    pub ground: Option<f32>,
    /// Bounce and friction of the floor.
    pub ground_bounce: f32,
    pub ground_friction: f32,
}

impl Default for Physics {
    fn default() -> Self {
        Self {
            gravity: [0.0, -9.81, 0.0],
            ground: Some(0.0),
            ground_bounce: 0.2,
            ground_friction: 0.6,
        }
    }
}

impl Physics {
    pub fn is_default(&self) -> bool {
        *self == Self::default()
    }
}

/// Makes a node a rigid body. Its collision shape comes from its mesh (a
/// sphere for spheres and icosahedra, else the box around it) unless
/// `shape` says otherwise. Until `start` it follows its keyframes; then it
/// is released with the speed it had (plus `velocity` and `spin`). Put
/// bodies at the top level or under unmoving groups.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Body {
    #[serde(rename = "type", default, skip_serializing_if = "BodyType::is_dynamic")]
    pub body_type: BodyType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shape: Option<BodyShape>,
    /// Kilograms (only ratios between bodies matter).
    #[serde(default = "one")]
    pub mass: f32,
    /// 0 = dead stop, 1 = bounces back to full height.
    #[serde(default = "bounce")]
    pub bounce: f32,
    #[serde(default = "friction")]
    pub friction: f32,
    /// Extra launch velocity at release, m/s.
    #[serde(default, skip_serializing_if = "is_zero3")]
    pub velocity: Vec3,
    /// Extra launch spin at release, degrees/s about x, y, z.
    #[serde(default, skip_serializing_if = "is_zero3")]
    pub spin: Vec3,
    /// Release time, seconds (dynamic bodies).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub start: f64,
}

/// Break a box into a grid of chunks that burst apart at `start` and fall
/// as rigid bodies (a wall smashed, a crate blown open). Until then the
/// chunks sit together and look like the whole box. Needs a `box` mesh.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Shatter {
    /// Seconds into the timeline when it breaks.
    pub start: f64,
    /// Chunks along x, y and z (1 to 12 each).
    #[serde(default = "pieces")]
    pub pieces: [u32; 3],
    /// Burst speed in m/s, away from `from`.
    #[serde(default = "speed")]
    pub speed: f32,
    /// Where the blow lands, in the node's local space (default: its
    /// centre, so it bursts evenly). Chunks fly away from it.
    #[serde(default, skip_serializing_if = "is_zero3")]
    pub from: Vec3,
    /// Random tumble, degrees/s.
    #[serde(default = "spin")]
    pub spin: f32,
}

fn pieces() -> [u32; 3] {
    [4, 3, 2]
}
fn speed() -> f32 {
    4.0
}
fn spin() -> f32 {
    240.0
}

/// How a body moves.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum BodyType {
    /// Falls, tumbles and collides.
    #[default]
    Dynamic,
    /// Never moves; others collide with it (walls, ramps).
    Static,
    /// Moves only by its keyframes and pushes dynamic bodies out of the
    /// way (a wrecking ball, a bulldozer blade).
    Kinematic,
}

impl BodyType {
    fn is_dynamic(&self) -> bool {
        *self == BodyType::Dynamic
    }
}

/// An explicit collision shape, in the node's local units (before scale).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum BodyShape {
    Box { size: Vec3 },
    Sphere { radius: f32 },
}

fn one() -> f32 {
    1.0
}
fn bounce() -> f32 {
    0.3
}
fn friction() -> f32 {
    0.6
}
fn is_zero(v: &f64) -> bool {
    *v == 0.0
}
fn is_zero3(v: &Vec3) -> bool {
    *v == [0.0; 3]
}
