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
    /// How it floats in a `flood`: 1 rides half under the surface (wood,
    /// a crate), 2 bobs high (a beach ball), below 0.5 sinks (stone), 0
    /// sinks like a rock (water still drags it).
    #[serde(default = "one", skip_serializing_if = "is_one")]
    pub buoyancy: f32,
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
fn is_one(v: &f32) -> bool {
    *v == 1.0
}
fn is_zero(v: &f64) -> bool {
    *v == 0.0
}
fn is_zero3(v: &Vec3) -> bool {
    *v == [0.0; 3]
}

/// Simulated water over an area centred on the node and aligned with world
/// x and z: it pours in from `sources`, spills from `fill` blocks, flows
/// downhill around static bodies and over terrain, and floats dynamic
/// bodies (see `buoyancy`). Simulated once on load with the bodies, so it
/// scrubs like keyframes. The basin floor is the physics `ground` (or the
/// node's height without one); put the node at the floor's height.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Flood {
    /// Width (x) and depth (z) of the area, world units.
    pub size: [f32; 2],
    /// Grid cells along the longer side (8..160). More is finer and slower.
    #[serde(default = "cells")]
    pub cells: u32,
    /// Starting still-water surface height above the node (none: dry).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub level: Option<f32>,
    /// Blocks of water standing at the start, held by nothing: a dam
    /// breaking, a wave from one side.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fill: Vec<FloodFill>,
    /// Places water pours in: a burst main, a river mouth, rain on a spot.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sources: Vec<FloodSource>,
    /// What the area's border does: walls keep water in, `open` drains.
    #[serde(default, skip_serializing_if = "FloodEdges::is_closed")]
    pub edges: FloodEdges,
    /// Material for the surface (a `water` material looks best).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material: Option<String>,
}

/// A box of standing water at the start of a [`Flood`], in the node's
/// local x/z.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FloodFill {
    /// Corners `[x, z]`.
    pub from: [f32; 2],
    pub to: [f32; 2],
    /// Surface height above the node.
    pub height: f32,
}

/// Water pouring into a [`Flood`] over a disc.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FloodSource {
    /// Centre `[x, z]` in the node's local space.
    pub position: [f32; 2],
    #[serde(default = "one")]
    pub radius: f32,
    /// Cubic metres per second.
    #[serde(default = "rate")]
    pub rate: f32,
    /// When it starts, seconds.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub start: f64,
    /// How long it runs, seconds (none: to the end).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
}

/// The border of a [`Flood`].
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum FloodEdges {
    /// Water stays in (it piles up against the border).
    #[default]
    Closed,
    /// Water runs off and is gone.
    Open,
}

impl Flood {
    /// Grid points along x and z, and the spacing between them.
    pub fn grid(&self) -> (usize, usize, f32) {
        let (sx, sz) = (self.size[0].max(0.1), self.size[1].max(0.1));
        let dx = sx.max(sz) / self.cells.clamp(8, 160) as f32;
        let nx = ((sx / dx).round() as usize).max(2);
        let nz = ((sz / dx).round() as usize).max(2);
        (nx, nz, dx)
    }
}

impl FloodEdges {
    fn is_closed(&self) -> bool {
        *self == FloodEdges::Closed
    }
}

fn cells() -> u32 {
    64
}
fn rate() -> f32 {
    4.0
}
