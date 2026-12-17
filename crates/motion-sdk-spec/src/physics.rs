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
/// sphere for spheres and icosahedra, a capsule for capsules, else the box
/// around it) unless `shape` or `collider` says otherwise. Until `start` it
/// follows its keyframes; then it is released with the speed it had (plus
/// `velocity` and `spin`). Put bodies at the top level or under unmoving
/// groups.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Body {
    #[serde(rename = "type", default, skip_serializing_if = "BodyType::is_dynamic")]
    pub body_type: BodyType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shape: Option<BodyShape>,
    /// Build the collision shape from the node's mesh: `"convex"` for an
    /// auto-generated convex hull (simplified to at most 64 vertices), or
    /// `"mesh"` for an exact static triangle mesh (requires `type: "static"`).
    /// Omit to use `shape`, or the automatic sphere/capsule/box fast path.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collider: Option<Collider>,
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

/// How a [`Body`]'s collision shape is built from its node's mesh.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Collider {
    /// Auto-generated convex hull fitted to the node's mesh (simplified to at
    /// most 64 vertices for fast, stable rigid-body contacts). Works on
    /// `dynamic`, `kinematic` and `static` bodies.
    Convex,
    /// Exact static triangle-mesh collider built from the node's mesh with a
    /// bounding-volume hierarchy. Only allowed on `static` bodies.
    Mesh,
}

/// An explicit collision shape, in the node's local units (before scale).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum BodyShape {
    Box {
        size: Vec3,
    },
    Sphere {
        radius: f32,
    },
    /// Capsule along the local Y axis: cylinder of `length` capped by hemispheres of `radius`.
    Capsule {
        /// Radius of the cylindrical body and the hemispherical caps, in the node's local units.
        radius: f32,
        /// Length of the straight middle part, along the local Y axis, in the node's local units.
        length: f32,
    },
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

/// Material preset for a [`Cloth`] node: tuned defaults for stretch,
/// bending, mass, damping and wind drag.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ClothPreset {
    #[default]
    Cotton,
    Silk,
    Denim,
    Flag,
    Curtain,
}

impl ClothPreset {
    fn is_cotton(&self) -> bool {
        *self == ClothPreset::Cotton
    }
}

/// Edge or corner shorthand for pinning vertices of a [`Cloth`] sheet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ClothPinEdge {
    TopEdge,
    BottomEdge,
    LeftEdge,
    RightEdge,
    TopCorners,
    AllCorners,
}

/// Pins vertices of a [`Cloth`] sheet in place, or attaches them to another
/// node so the cloth moves with an animated/kinematic carrier (e.g. a
/// flagpole, curtain rod, or character shoulder).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ClothPin {
    /// Preset edge or corner selection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edge: Option<ClothPinEdge>,
    /// Pin the vertex nearest to normalized `[u, v]` (`0..=1` across width
    /// and height, where `v = 0` is the top edge and `v = 1` is the bottom).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uv: Option<[f32; 2]>,
    /// Optional node id whose world transform carries the pinned vertices.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node: Option<String>,
}

/// Wind field acting on a [`Cloth`] sheet via aerodynamic drag and lift.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct ClothWind {
    /// World-space wind direction (normalized by the solver).
    pub direction: Vec3,
    /// Wind speed in m/s.
    pub strength: f32,
    /// Deterministic gust/turbulence amplitude (`0` = steady wind).
    pub turbulence: f32,
}

impl Default for ClothWind {
    fn default() -> Self {
        Self {
            direction: [1.0, 0.0, 0.0],
            strength: 0.0,
            turbulence: 0.3,
        }
    }
}

/// Resolved physical parameters for a [`Cloth`] sheet (preset defaults with
/// any per-field overrides applied).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ClothParams {
    pub mass: f32,
    pub stretch: f32,
    pub weft_stretch: f32,
    pub bend: f32,
    pub damping: f32,
    pub drag: f32,
}

/// Simulated cloth sheet lying in the node's local XY plane (like `plane`,
/// rotate `[-90, 0, 0]` to lay flat for a drape or tablecloth). Simulated
/// once on load with rigid bodies using deterministic substepped XPBD, so
/// every frame scrubs like keyframes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Cloth {
    /// Width (local x) and height (local y) of the sheet, world units.
    #[serde(default = "cloth_size")]
    pub size: [f32; 2],
    /// Grid subdivisions `[cols, rows]` (`2..=64` each). More is finer and slower.
    #[serde(default = "cloth_segments")]
    pub segments: [u32; 2],
    /// Material preset controlling default stiffness, mass, damping and drag.
    #[serde(default, skip_serializing_if = "ClothPreset::is_cotton")]
    pub preset: ClothPreset,
    /// Total cloth mass in kg (overrides preset).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mass: Option<f32>,
    /// Structural (warp) stretch compliance (`0` = inextensible; overrides preset).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stretch: Option<f32>,
    /// Horizontal (weft) stretch compliance for anisotropic weaves (defaults to `stretch`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weft_stretch: Option<f32>,
    /// Bending compliance (`0` = stiff cardboard, higher = softer drape; overrides preset).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bend: Option<f32>,
    /// Velocity damping fraction (`0..=1`; overrides preset).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub damping: Option<f32>,
    /// Aerodynamic drag coefficient (overrides preset).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drag: Option<f32>,
    /// Pinned edges, corners, UV points, or attachments to animated nodes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pins: Vec<ClothPin>,
    /// Optional wind blowing on the cloth.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wind: Option<ClothWind>,
    /// Enable deterministic spatial-hash self-collision (off by default).
    #[serde(default, skip_serializing_if = "is_false")]
    pub self_collide: bool,
    /// Collision thickness / offset in world units.
    #[serde(default = "cloth_thickness")]
    pub thickness: f32,
    /// XPBD substeps per physics tick (`1..=20`, default `6`).
    #[serde(default = "cloth_substeps")]
    pub substeps: u32,
    /// Release time in seconds (stays in rest pose until `start`).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub start: f64,
    /// Material reference for rendering the cloth surface.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material: Option<String>,
}

impl Cloth {
    /// Clamped grid subdivisions `(cols, rows)`.
    pub fn grid(&self) -> (usize, usize) {
        (
            self.segments[0].clamp(2, 64) as usize,
            self.segments[1].clamp(2, 64) as usize,
        )
    }

    /// Resolve preset defaults merged with any explicit field overrides.
    pub fn resolved_params(&self) -> ClothParams {
        let base = match self.preset {
            ClothPreset::Cotton => ClothParams {
                mass: 0.6,
                stretch: 0.0005,
                weft_stretch: 0.0005,
                bend: 0.04,
                damping: 0.015,
                drag: 0.35,
            },
            ClothPreset::Silk => ClothParams {
                mass: 0.25,
                stretch: 0.0008,
                weft_stretch: 0.0008,
                bend: 0.25,
                damping: 0.01,
                drag: 0.55,
            },
            ClothPreset::Denim => ClothParams {
                mass: 1.4,
                stretch: 0.0001,
                weft_stretch: 0.00015,
                bend: 0.004,
                damping: 0.025,
                drag: 0.25,
            },
            ClothPreset::Flag => ClothParams {
                mass: 0.35,
                stretch: 0.0003,
                weft_stretch: 0.0003,
                bend: 0.12,
                damping: 0.008,
                drag: 0.7,
            },
            ClothPreset::Curtain => ClothParams {
                mass: 1.1,
                stretch: 0.0004,
                weft_stretch: 0.0004,
                bend: 0.06,
                damping: 0.02,
                drag: 0.4,
            },
        };
        let stretch = self.stretch.unwrap_or(base.stretch).max(0.0);
        let weft_stretch = self
            .weft_stretch
            .unwrap_or_else(|| self.stretch.unwrap_or(base.weft_stretch))
            .max(0.0);
        ClothParams {
            mass: self.mass.unwrap_or(base.mass).max(1e-4),
            stretch,
            weft_stretch,
            bend: self.bend.unwrap_or(base.bend).max(0.0),
            damping: self.damping.unwrap_or(base.damping).clamp(0.0, 1.0),
            drag: self.drag.unwrap_or(base.drag).max(0.0),
        }
    }
}

fn cloth_size() -> [f32; 2] {
    [2.0, 2.0]
}
fn cloth_segments() -> [u32; 2] {
    [20, 20]
}
fn cloth_thickness() -> f32 {
    0.02
}
fn cloth_substeps() -> u32 {
    6
}
fn is_false(b: &bool) -> bool {
    !*b
}

/// Type of articulated constraint connecting two rigid bodies.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum JointKind {
    /// 1-DOF revolute hinge about `axis` (e.g. finger PIP/DIP knuckles).
    #[default]
    Hinge,
    /// 2-DOF universal joint about `axis` and `axis2` (e.g. finger MCP knuckle).
    Universal,
    /// 3-DOF ball-and-socket joint with optional swing cone `limits` (e.g. thumb CMC).
    Ball,
    /// 0-DOF rigid attachment (welds two bodies together).
    Fixed,
}

impl JointKind {
    fn is_hinge(&self) -> bool {
        *self == JointKind::Hinge
    }
}

/// Tendon coupling: drives this joint's target angle proportionally to another
/// joint's current flexion angle (e.g. human finger DIP ≈ 0.67 × PIP).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct JointCouple {
    /// Node id of the driving joint.
    pub from: String,
    /// Multiplier applied to `from`'s primary angle (default `0.67`).
    #[serde(default = "default_couple_ratio")]
    pub ratio: f32,
}

/// Articulated rigid-body joint constraint (XPBD) connecting this node's
/// `body` to `parent`'s `body`. Supports angular limits, compliant PD motors,
/// half-physics keyframe tracking, and anatomical tendon coupling.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Joint {
    /// Node id of the parent rigid body this joint attaches to.
    pub parent: String,
    /// Constraint topology: `hinge` (1-DOF), `universal` (2-DOF), `ball` (3-DOF), or `fixed`.
    #[serde(default, skip_serializing_if = "JointKind::is_hinge")]
    pub kind: JointKind,
    /// Local-space anchor point on this node.
    #[serde(default, skip_serializing_if = "is_zero3")]
    pub anchor: Vec3,
    /// Local-space anchor point on `parent`. When omitted, inferred from the
    /// initial world poses at `t = 0` so the joint starts aligned.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_anchor: Option<Vec3>,
    /// Primary rotation axis in this node's local space (default `[1, 0, 0]`).
    #[serde(default = "axis_x", skip_serializing_if = "is_axis_x")]
    pub axis: Vec3,
    /// Secondary rotation axis for `universal` joints (default `[0, 0, 1]`).
    #[serde(default = "axis_z", skip_serializing_if = "is_axis_z")]
    pub axis2: Vec3,
    /// Primary angular limits `[min_deg, max_deg]` (for `ball`, `max_deg` is the swing cone).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limits: Option<[f32; 2]>,
    /// Secondary angular limits `[min_deg, max_deg]` for `universal` joints.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limits2: Option<[f32; 2]>,
    /// Compliant angular PD motor stiffness (0 = passive/free, higher = stiffer tracking).
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    pub stiffness: f32,
    /// Angular velocity damping across the joint (`0..=10`, default `0.15`).
    #[serde(default = "joint_damping")]
    pub damping: f32,
    /// Fixed motor target angle in degrees along `axis`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<f32>,
    /// Half-physics mode: when `true`, the PD motor tracks this node's
    /// keyframed orientation relative to `parent` while still deflecting on contact.
    #[serde(default, skip_serializing_if = "is_false")]
    pub track_keyframes: bool,
    /// Anatomical tendon coupling to another joint's flexion angle.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub couple: Option<JointCouple>,
    /// Allow collision between this body and `parent` (default `false`).
    #[serde(default, skip_serializing_if = "is_false")]
    pub collide_connected: bool,
}

/// Material preset for a [`SoftTissue`] pad (PhysHand-style skin-flesh-bone XPBD).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SoftPreset {
    /// Compliant palmar fingertip pad with stiff dorsal/nail backing.
    #[default]
    Fingertip,
    /// Thicker, firmer palm cushion.
    Palm,
    /// Very soft, bouncy isotropic gel.
    Jelly,
    /// Firm elastomer gripper pad.
    Rubber,
}

impl SoftPreset {
    fn is_fingertip(&self) -> bool {
        *self == SoftPreset::Fingertip
    }
}

/// Resolved physical parameters for a [`SoftTissue`] surface.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SoftParams {
    pub compliance: f32,
    pub damping: f32,
    pub thickness: f32,
    pub bulge: f32,
    pub dorsal_stiff: bool,
}

/// PhysHand-style layered skin–flesh–bone XPBD soft tissue pad attached to a
/// node (typically a phalanx rigid body or kinematic bone). Deforms smoothly
/// on contact with other rigid bodies and the ground while preserving local
/// pad volume, baked deterministically for zero-alloc scrubbing.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SoftTissue {
    /// Tuned material preset (`fingertip`, `palm`, `jelly`, `rubber`).
    #[serde(default, skip_serializing_if = "SoftPreset::is_fingertip")]
    pub preset: SoftPreset,
    /// XPBD bone-anchor compliance override (lower = stiffer).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub compliance: Option<f32>,
    /// Velocity damping (`0..=1`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub damping: Option<f32>,
    /// Maximum soft flesh compression depth in world units.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thickness: Option<f32>,
    /// Lateral volume-preservation bulge factor (`0..=1`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bulge: Option<f32>,
    /// Keep the dorsal (+Z) hemisphere stiff like a fingernail backing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dorsal_stiff: Option<bool>,
    /// Surface subdivision rings (`8..=32`, default `14`).
    #[serde(default = "soft_segments")]
    pub segments: u32,
    /// XPBD substeps per physics tick (`1..=16`, default `4`).
    #[serde(default = "soft_substeps")]
    pub substeps: u32,
    /// Optional material override (defaults to the node's mesh material).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material: Option<String>,
}

impl SoftTissue {
    /// Resolve preset defaults merged with any explicit field overrides.
    pub fn resolved_params(&self) -> SoftParams {
        let base = match self.preset {
            SoftPreset::Fingertip => SoftParams {
                compliance: 0.0025,
                damping: 0.12,
                thickness: 0.08,
                bulge: 0.45,
                dorsal_stiff: true,
            },
            SoftPreset::Palm => SoftParams {
                compliance: 0.0015,
                damping: 0.16,
                thickness: 0.12,
                bulge: 0.35,
                dorsal_stiff: true,
            },
            SoftPreset::Jelly => SoftParams {
                compliance: 0.012,
                damping: 0.04,
                thickness: 0.18,
                bulge: 0.65,
                dorsal_stiff: false,
            },
            SoftPreset::Rubber => SoftParams {
                compliance: 0.0008,
                damping: 0.10,
                thickness: 0.06,
                bulge: 0.30,
                dorsal_stiff: false,
            },
        };
        SoftParams {
            compliance: self.compliance.unwrap_or(base.compliance).max(0.0),
            damping: self.damping.unwrap_or(base.damping).clamp(0.0, 1.0),
            thickness: self.thickness.unwrap_or(base.thickness).max(1e-3),
            bulge: self.bulge.unwrap_or(base.bulge).clamp(0.0, 1.0),
            dorsal_stiff: self.dorsal_stiff.unwrap_or(base.dorsal_stiff),
        }
    }
}

fn default_couple_ratio() -> f32 {
    0.67
}
fn axis_x() -> Vec3 {
    [1.0, 0.0, 0.0]
}
fn is_axis_x(v: &Vec3) -> bool {
    *v == [1.0, 0.0, 0.0]
}
fn axis_z() -> Vec3 {
    [0.0, 0.0, 1.0]
}
fn is_axis_z(v: &Vec3) -> bool {
    *v == [0.0, 0.0, 1.0]
}
fn is_zero_f32(v: &f32) -> bool {
    *v == 0.0
}
fn joint_damping() -> f32 {
    0.15
}
fn soft_segments() -> u32 {
    14
}
fn soft_substeps() -> u32 {
    4
}
