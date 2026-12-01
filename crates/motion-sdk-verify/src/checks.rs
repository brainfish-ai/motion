//! The checks document: what an agent expects its scene to do.

use motion_sdk_spec::Color;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Expectations about a scene's motion, checked by `motion-sdk verify` on
/// the evaluated timeline (no GPU). Write one check per expectation from the
/// brief, then loop: author, verify, fix the failures, verify again.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Checks {
    /// Timeline samples per second (default 60). Window ends are always
    /// sampled exactly.
    #[serde(default = "default_fps", skip_serializing_if = "is_default_fps")]
    #[schemars(range(min = 1, max = 1000))]
    pub fps: u32,
    /// The expectations, each one a single-key object such as
    /// `{"moves": {"node": "ball", "direction": "right"}}`.
    pub checks: Vec<Check>,
}

/// One expectation about a node. Times are seconds on the scene timeline;
/// `during` defaults to the whole timeline `[0, duration]`. Positions are
/// world units; screen predicates (overlap, side, frame) use the camera's
/// view of the scene's canvas.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Check {
    /// The node's net movement over `during`, as seen from the camera, goes
    /// this way by at least `min_distance`.
    Moves(MovesCheck),
    /// The node's world position changes by at most `tol` over `during`.
    StaysStill(StaysStillCheck),
    /// The node's world position at time `at` (default: the end) is `value`.
    Position(PositionCheck),
    /// The node's rotation about `axis` changes by `degrees` over `during`.
    Rotates(RotatesCheck),
    /// The node's scale changes by `factor`, or reaches `to`, over `during`.
    Scales(ScalesCheck),
    /// The node is shown (visible, opacity above 0.01) at every sample of
    /// `during`.
    Visible(SpanCheck),
    /// The node is not shown at any sample of `during`.
    Hidden(SpanCheck),
    /// Opacity starts at or below 0.1 and ends at or above 0.9 over `during`.
    FadesIn(SpanCheck),
    /// Opacity starts at or above 0.9 and ends at or below 0.1 over `during`.
    FadesOut(SpanCheck),
    /// The node is first shown before `other` is first shown (by at least
    /// `gap` seconds).
    AppearsBefore(PairCheck),
    /// The node's animation (position, rotation, scale or opacity) finishes
    /// before `other`'s starts (by at least `gap` seconds).
    Before(PairCheck),
    /// On screen, the node's bounds touch `other`'s at some sample of
    /// `during` (every sample with `throughout`).
    Overlaps(OverlapCheck),
    /// On screen, the node's bounds never touch `other`'s during `during`.
    DoesNotOverlap(OverlapCheck),
    /// On screen, the node's centre is on this side of `other`'s centre at
    /// every sample of `during`.
    Relative(RelativeCheck),
    /// The node's on-screen bounds stay inside the frame (less `margin`)
    /// whenever it is shown during `during`.
    StaysInFrame(InFrameCheck),
    /// The node's color (animated `color`, else node `color`, else its
    /// material's) is `value` at `at`, or at every sample of `during`.
    Color(ColorCheck),
    /// A planted foot (or any node) holds still on screen over `during`:
    /// it slides at most `tol_px` canvas pixels. Use it on the ankle or toe
    /// node for each `plant` window.
    Planted(PlantedCheck),
    /// An IK chain's end node sits on its goal (`target`) at every sample
    /// of `during`, within `tol_px` pixels: fails when the goal is out of
    /// reach.
    Reaches(ReachesCheck),
    /// The node keeps its offset from `to` (as if parented to it) over
    /// `during`, within `tol_px` pixels: a hand stays on an oar, a spear in
    /// a hand.
    Attached(AttachedCheck),
    /// A swing foot rises on screen over `during` (lift-off to strike): its
    /// highest point is at least `min` (a fraction of the frame height)
    /// above the higher of its start and end positions. Use it on the ankle
    /// for each swing window, so a walk visibly lifts its feet.
    Lifts(LiftsCheck),
}

/// Screen direction as seen from the camera.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum MoveDirection {
    /// Toward the right edge of the frame.
    Right,
    /// Toward the left edge of the frame.
    Left,
    /// Toward the top of the frame.
    Up,
    /// Toward the bottom of the frame.
    Down,
    /// Toward the camera.
    Toward,
    /// Away from the camera.
    Away,
}

/// Where a node sits relative to another, as seen from the camera.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SideOf {
    /// Centre further right on screen.
    RightOf,
    /// Centre further left on screen.
    LeftOf,
    /// Centre higher on screen.
    Above,
    /// Centre lower on screen.
    Below,
    /// Closer to the camera.
    InFront,
    /// Further from the camera.
    Behind,
}

/// A rotation axis (the node's Euler angles, relative to its parent).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum RotationAxis {
    /// `rotation[0]`.
    X,
    /// `rotation[1]`.
    Y,
    /// `rotation[2]`: the in-plane spin of a 2D scene (positive is
    /// counter-clockwise).
    #[default]
    Z,
}

/// Net movement in a screen direction.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MovesCheck {
    /// Node id (generated ids such as `painter#arm` work too).
    pub node: String,
    /// Which way it should travel.
    pub direction: MoveDirection,
    /// `[start, end]` seconds (default: the whole timeline).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub during: Option<[f64; 2]>,
    /// Least distance in world units (default: 2% of the frame height at
    /// the node).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_distance: Option<f32>,
}

/// No movement.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct StaysStillCheck {
    /// Node id.
    pub node: String,
    /// `[start, end]` seconds (default: the whole timeline).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub during: Option<[f64; 2]>,
    /// Allowed drift in world units (default: 0.5% of the frame height at
    /// the node).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tol: Option<f32>,
}

/// A world position at one time.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PositionCheck {
    /// Node id.
    pub node: String,
    /// `[x, y]` (z is not checked) or `[x, y, z]`, world units.
    #[schemars(length(min = 2, max = 3))]
    pub value: Vec<f32>,
    /// Seconds (default: the end of the timeline).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<f64>,
    /// Allowed distance in world units (default: 1% of the frame height at
    /// the node).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tol: Option<f32>,
}

/// A change of rotation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RotatesCheck {
    /// Node id.
    pub node: String,
    /// Signed change in degrees between the window's start and end (360 is
    /// one full turn).
    pub degrees: f32,
    /// RotationAxis (default `z`).
    #[serde(default, skip_serializing_if = "is_z")]
    pub axis: RotationAxis,
    /// `[start, end]` seconds (default: the whole timeline).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub during: Option<[f64; 2]>,
    /// Allowed error in degrees (default 2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tol: Option<f32>,
}

/// A change of scale (the mean of the three scale components).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ScalesCheck {
    /// Node id.
    pub node: String,
    /// End scale divided by start scale (2 doubles, 0.5 halves). Give this
    /// or `to`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub factor: Option<f32>,
    /// Scale at the end of the window. Give this or `factor`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<f32>,
    /// `[start, end]` seconds (default: the whole timeline).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub during: Option<[f64; 2]>,
    /// Allowed relative error (default 0.02).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tol: Option<f32>,
}

/// A node over a time window.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SpanCheck {
    /// Node id.
    pub node: String,
    /// `[start, end]` seconds (default: the whole timeline). `[t, t]`
    /// checks one instant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub during: Option<[f64; 2]>,
}

/// Two nodes in time order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PairCheck {
    /// The node that comes first.
    pub node: String,
    /// The node that comes after.
    pub other: String,
    /// Least seconds between them (default 0).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub gap: f64,
}

/// Two nodes' on-screen bounds.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct OverlapCheck {
    /// Node id.
    pub node: String,
    /// The other node.
    pub other: String,
    /// `[start, end]` seconds (default: the whole timeline).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub during: Option<[f64; 2]>,
    /// `overlaps` only: require contact at every sample, not just one.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub throughout: bool,
}

/// One node's side of another.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RelativeCheck {
    /// Node id.
    pub node: String,
    /// Which side of `other` it should be on.
    pub side: SideOf,
    /// The reference node.
    pub other: String,
    /// `[start, end]` seconds (default: the whole timeline).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub during: Option<[f64; 2]>,
}

/// Staying inside the frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct InFrameCheck {
    /// Node id.
    pub node: String,
    /// `[start, end]` seconds (default: the whole timeline).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub during: Option<[f64; 2]>,
    /// Safe margin as a fraction of the frame (0.05 keeps 5% clear on every
    /// side; default 0).
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    #[schemars(range(min = 0.0, max = 0.45))]
    pub margin: f32,
}

/// A color.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ColorCheck {
    /// Node id.
    pub node: String,
    /// Expected color (alpha is ignored).
    pub value: Color,
    /// One time in seconds. Without it, every sample of `during` is
    /// checked.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<f64>,
    /// `[start, end]` seconds (default: the whole timeline).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub during: Option<[f64; 2]>,
    /// Largest allowed difference per channel, 0..1 (default 0.06).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tol: Option<f32>,
}

/// Holding still on screen, in pixels.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PlantedCheck {
    /// Node id (the foot, ankle or toe).
    pub node: String,
    /// `[start, end]` seconds: the plant window (default: the whole
    /// timeline).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub during: Option<[f64; 2]>,
    /// Largest allowed slide in canvas pixels (default 4).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0))]
    pub tol_px: Option<f32>,
}

/// An IK end reaching its goal.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ReachesCheck {
    /// The chain's end node (the one with `ik`).
    pub node: String,
    /// The goal node.
    pub target: String,
    /// `[start, end]` seconds (default: the whole timeline).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub during: Option<[f64; 2]>,
    /// Largest allowed gap in canvas pixels (default 2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0))]
    pub tol_px: Option<f32>,
}

/// Staying attached to another node.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AttachedCheck {
    /// Node id (the held thing, or the hand).
    pub node: String,
    /// The node it should move with.
    pub to: String,
    /// `[start, end]` seconds (default: the whole timeline). The offset at
    /// the start is the one kept.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub during: Option<[f64; 2]>,
    /// Largest allowed drift in canvas pixels (default 2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0))]
    pub tol_px: Option<f32>,
}

/// A swing foot lifting clear on screen.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct LiftsCheck {
    /// Node id (the ankle or foot).
    pub node: String,
    /// `[start, end]` seconds: one swing, lift-off to strike (default: the
    /// whole timeline).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub during: Option<[f64; 2]>,
    /// Smallest rise, as a fraction of the frame height (default 0.02:
    /// about 22 px on a 1080 px canvas).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub min: Option<f32>,
}

impl Check {
    /// The predicate's key, such as `"moves"`.
    pub fn name(&self) -> &'static str {
        match self {
            Check::Moves(_) => "moves",
            Check::StaysStill(_) => "stays_still",
            Check::Position(_) => "position",
            Check::Rotates(_) => "rotates",
            Check::Scales(_) => "scales",
            Check::Visible(_) => "visible",
            Check::Hidden(_) => "hidden",
            Check::FadesIn(_) => "fades_in",
            Check::FadesOut(_) => "fades_out",
            Check::AppearsBefore(_) => "appears_before",
            Check::Before(_) => "before",
            Check::Overlaps(_) => "overlaps",
            Check::DoesNotOverlap(_) => "does_not_overlap",
            Check::Relative(_) => "relative",
            Check::StaysInFrame(_) => "stays_in_frame",
            Check::Color(_) => "color",
            Check::Planted(_) => "planted",
            Check::Reaches(_) => "reaches",
            Check::Attached(_) => "attached",
            Check::Lifts(_) => "lifts",
        }
    }

    /// The node the check is about.
    pub fn node(&self) -> &str {
        match self {
            Check::Moves(c) => &c.node,
            Check::StaysStill(c) => &c.node,
            Check::Position(c) => &c.node,
            Check::Rotates(c) => &c.node,
            Check::Scales(c) => &c.node,
            Check::Visible(c) | Check::Hidden(c) | Check::FadesIn(c) | Check::FadesOut(c) => {
                &c.node
            }
            Check::AppearsBefore(c) | Check::Before(c) => &c.node,
            Check::Overlaps(c) | Check::DoesNotOverlap(c) => &c.node,
            Check::Relative(c) => &c.node,
            Check::StaysInFrame(c) => &c.node,
            Check::Color(c) => &c.node,
            Check::Planted(c) => &c.node,
            Check::Reaches(c) => &c.node,
            Check::Attached(c) => &c.node,
            Check::Lifts(c) => &c.node,
        }
    }

    /// The second node, for checks that compare two.
    pub fn other(&self) -> Option<&str> {
        match self {
            Check::AppearsBefore(c) | Check::Before(c) => Some(&c.other),
            Check::Overlaps(c) | Check::DoesNotOverlap(c) => Some(&c.other),
            Check::Relative(c) => Some(&c.other),
            Check::Reaches(c) => Some(&c.target),
            Check::Attached(c) => Some(&c.to),
            _ => None,
        }
    }

    /// The `during` window, if the check has one.
    pub fn during(&self) -> Option<[f64; 2]> {
        match self {
            Check::Moves(c) => c.during,
            Check::StaysStill(c) => c.during,
            Check::Rotates(c) => c.during,
            Check::Scales(c) => c.during,
            Check::Visible(c) | Check::Hidden(c) | Check::FadesIn(c) | Check::FadesOut(c) => {
                c.during
            }
            Check::Overlaps(c) | Check::DoesNotOverlap(c) => c.during,
            Check::Relative(c) => c.during,
            Check::StaysInFrame(c) => c.during,
            Check::Color(c) => c.during,
            Check::Planted(c) => c.during,
            Check::Reaches(c) => c.during,
            Check::Attached(c) => c.during,
            Check::Lifts(c) => c.during,
            Check::Position(_) | Check::AppearsBefore(_) | Check::Before(_) => None,
        }
    }

    /// Single instant the check looks at, if any.
    pub fn at(&self) -> Option<f64> {
        match self {
            Check::Position(c) => c.at,
            Check::Color(c) => c.at,
            _ => None,
        }
    }
}

fn default_fps() -> u32 {
    60
}
fn is_default_fps(v: &u32) -> bool {
    *v == 60
}
fn is_z(a: &RotationAxis) -> bool {
    *a == RotationAxis::Z
}
fn is_zero(v: &f64) -> bool {
    *v == 0.0
}
fn is_zero_f32(v: &f32) -> bool {
    *v == 0.0
}
