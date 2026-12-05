//! Rigging (authoring builds): a few goals drive the whole rig.
//!
//! `ik` on a chain's end node (a wrist, an ankle) turns the bones above it
//! so the end reaches a goal node; `constrain` pins a node to another
//! (`attach`), turns it toward one (`aim`) or clamps its turn (`limit`);
//! `plant` holds a goal still while a foot is on the ground. The evaluator
//! solves them every frame after the keyed pose, so keyed rotations on the
//! chain are the starting pose and goals win.
//!
//! ```json
//! {"nodes": {
//!   "goal": {"transform": {"position": [1, -2, 0]}},
//!   "hero": {"svg": {"src": "hero.svg", "bones": {"leg": {"joints": [[50, 80], [50, 110]]}}},
//!            "with": {"leg.joint2": {"ik": {"target": "goal", "bend": "ccw"}}}}}}
//! ```

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Inverse kinematics: turn the bones above this node (the chain's end,
/// e.g. an ankle) so it reaches `target`. Without a `pole` the chain bends
/// in the screen plane (2D rigs).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Ik {
    /// Node to reach: its world position (usually an empty goal node keyed
    /// on the timeline, or one that `plant` holds still).
    pub target: String,
    /// Bones above this node that turn: 1 aims the parent, 2 (default)
    /// bends parent and grandparent (thigh and shin, upper arm and
    /// forearm), more are solved with FABRIK.
    #[serde(default = "two", skip_serializing_if = "is_two")]
    #[schemars(range(min = 1, max = 16))]
    pub chain: u32,
    /// Which way a 2D chain bends at its joints, as seen on screen.
    /// Default: the way the keyed pose already bends (counter-clockwise
    /// when straight).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bend: Option<Bend>,
    /// 3D limbs: a node the middle joint points toward (a knee or elbow
    /// hint). The chain then bends in 3D instead of the screen plane.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pole: Option<String>,
    /// How much the solve wins over the keyed pose, 0..1 (blends joint
    /// angles). Animate it with an `ik_mix` track to switch between IK
    /// and keyed (FK) motion.
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub mix: f32,
    /// Ease into full reach over this fraction of the chain's length
    /// (0..0.5), so knees and elbows don't snap straight. The end then
    /// stops just short of far goals.
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0, max = 0.5))]
    pub soft: f32,
    /// FABRIK passes for chains longer than 2 (default 12).
    #[serde(default = "twelve", skip_serializing_if = "is_twelve")]
    #[schemars(range(min = 1, max = 64))]
    pub iterations: u32,
}

/// Bend direction of a 2D chain at its joints.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Bend {
    /// Clockwise: each bone turns right from the one before.
    Cw,
    /// Counter-clockwise: each bone turns left from the one before.
    Ccw,
}

/// One constraint on a node; a node's `constrain` list applies in order,
/// after its parents' and after any IK that moves it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Constraint {
    /// Move with another node as if parented to it (a spear in a hand, a
    /// hand on an oar).
    Attach(Attach),
    /// Turn so an axis points at another node (eyes, heads, turrets).
    Aim(Aim),
    /// Turn in 3D so an axis points at another node, keeping a second
    /// axis toward world up (Blender's Track To): heads, eyes, cameras,
    /// turrets and spotlights in 3D scenes.
    LookAt(LookAt),
    /// Clamp the node's in-plane turn relative to its parent.
    Limit(Limit),
}

/// Move with `to` as if parented to it in the rest pose; the node's own
/// keyed motion still plays on top.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Attach {
    /// Node to follow.
    pub to: String,
    /// `offset` (default) keeps where the node sits relative to `to` in
    /// the rest pose; `snap` puts its origin on `to`'s origin.
    #[serde(default, skip_serializing_if = "Keep::is_offset")]
    pub keep: Keep,
    /// 0..1: how far the node follows (0 = not at all).
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub influence: f32,
}

/// What `attach` keeps from the rest pose.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Keep {
    /// The node's offset and turn relative to the target in the rest pose.
    #[default]
    Offset,
    /// Only the turn: the node's origin sits on the target's origin.
    Snap,
}

impl Keep {
    fn is_offset(&self) -> bool {
        *self == Keep::Offset
    }
}

/// Turn in the screen plane so `axis` points at `at` (Blender's Damped
/// Track).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Aim {
    /// Node to point at.
    pub at: String,
    /// The node's own axis that points (default `x`).
    #[serde(default, skip_serializing_if = "AimAxis::is_x")]
    pub axis: AimAxis,
    /// Extra turn in degrees on top (positive is counter-clockwise).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub offset: f32,
    /// 0..1: how far it turns toward the target.
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub influence: f32,
}

/// Turn in 3D so `axis` points at `at`, rolled so the node's up axis
/// (local +Y, or +Z when `axis` is along Y) stays as close to `up` as it
/// can.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct LookAt {
    /// Node to look at.
    pub at: String,
    /// The node's own axis that points (default `z`: glTF models and
    /// most meshes face +Z).
    #[serde(default, skip_serializing_if = "LookAxis::is_z")]
    pub axis: LookAxis,
    /// World direction the node's up axis keeps toward (default +Y).
    #[serde(default = "world_up", skip_serializing_if = "is_world_up")]
    pub up: crate::Vec3,
    /// 0..1: how far it turns toward the target.
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub influence: f32,
}

fn world_up() -> crate::Vec3 {
    [0.0, 1.0, 0.0]
}

fn is_world_up(v: &crate::Vec3) -> bool {
    *v == world_up()
}

/// The local axis a `look_at` points.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum LookAxis {
    X,
    Y,
    /// Local +Z (default).
    #[default]
    Z,
    NegX,
    NegY,
    /// Local -Z (cameras and lights look down -Z).
    NegZ,
}

impl LookAxis {
    fn is_z(&self) -> bool {
        *self == LookAxis::Z
    }

    /// The axis as a unit vector.
    pub fn vector(self) -> [f32; 3] {
        match self {
            LookAxis::X => [1.0, 0.0, 0.0],
            LookAxis::Y => [0.0, 1.0, 0.0],
            LookAxis::Z => [0.0, 0.0, 1.0],
            LookAxis::NegX => [-1.0, 0.0, 0.0],
            LookAxis::NegY => [0.0, -1.0, 0.0],
            LookAxis::NegZ => [0.0, 0.0, -1.0],
        }
    }
}

/// The local axis an `aim` points.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum AimAxis {
    /// Local +X.
    #[default]
    X,
    /// Local +Y.
    Y,
}

impl AimAxis {
    fn is_x(&self) -> bool {
        *self == AimAxis::X
    }
}

/// Keep the node's in-plane rotation relative to its parent within
/// `rotation` (applied after IK, so a solved knee can't bend backwards).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Limit {
    /// `[min, max]` degrees about Z, relative to the parent (positive is
    /// counter-clockwise).
    pub rotation: [f32; 2],
    /// 0..1: how strongly the limit holds.
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub influence: f32,
}

/// The floor for planted goals: `plant` goals' position keys never go
/// below `y`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Ground {
    /// World height of the floor.
    pub y: f32,
}

fn one() -> f32 {
    1.0
}
fn is_one(v: &f32) -> bool {
    *v == 1.0
}
fn is_zero(v: &f32) -> bool {
    *v == 0.0
}
fn two() -> u32 {
    2
}
fn is_two(v: &u32) -> bool {
    *v == 2
}
fn twelve() -> u32 {
    12
}
fn is_twelve(v: &u32) -> bool {
    *v == 12
}

/// Hold a root-level goal's keyed position still inside each `[start, end]`
/// window (seconds): the value at `start` is kept until `end`, and keys in
/// between are dropped. With `ground`, its keys never go below the floor.
/// Run when the scene expands.
pub(crate) fn plant_track(track: &mut crate::Track, windows: &[[f64; 2]], ground: Option<f32>) {
    use crate::{AnimValue, Curve, Easing, Keyframe};
    if track.keyframes.is_empty() {
        return;
    }
    // A smooth curve or spring would swing through held keys: bake it to
    // linear keys first (60 per second).
    if track.curve != Curve::Linear || track.spring.is_some() {
        let (a, b) = (
            track.keyframes[0].t,
            track.keyframes[track.keyframes.len() - 1].t,
        );
        let n = ((b - a) * 60.0).ceil().max(1.0) as usize;
        let keys: Vec<Keyframe> = (0..=n)
            .filter_map(|k| {
                let t = a + (b - a) * k as f64 / n as f64;
                Some(Keyframe {
                    t,
                    value: track.sample(t)?,
                    easing: Easing::Linear,
                })
            })
            .collect();
        track.keyframes = keys;
        track.curve = Curve::Linear;
        track.spring = None;
    }
    for w in windows {
        let (a, b) = (w[0], w[1]);
        let Some(v) = track.sample(a) else { continue };
        let after = track
            .keyframes
            .iter()
            .rev()
            .find(|k| k.t <= b)
            .map_or(Easing::Linear, |k| k.easing);
        track.keyframes.retain(|k| k.t < a || k.t > b);
        let at = track.keyframes.partition_point(|k| k.t < a);
        track.keyframes.insert(
            at,
            Keyframe {
                t: b,
                value: v,
                easing: after,
            },
        );
        track.keyframes.insert(
            at,
            Keyframe {
                t: a,
                value: v,
                easing: Easing::Linear,
            },
        );
    }
    if let Some(g) = ground {
        for k in &mut track.keyframes {
            if let AnimValue::Vec3(p) = &mut k.value {
                p[1] = p[1].max(g);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::{validate_str, AnimValue, Mode, Property, Scene};

    fn codes(json: &str) -> Vec<String> {
        validate_str(json, Mode::Final)
            .report
            .issues
            .iter()
            .map(|i| i.code.clone())
            .collect()
    }

    #[test]
    fn plant_holds_keys_inside_windows_and_respects_ground() {
        let s: Scene = serde_json::from_str(
            r#"{"ground": {"y": 0}, "nodes": {"goal": {"plant": [[0.5, 1.5]]}},
                "timeline": {"duration": 2, "tracks": {"g": {"target": "goal", "property": "position", "curve": "smooth",
                "keyframes": [{"t": 0, "value": [0, 1, 0]}, {"t": 1, "value": [1, -1, 0]}, {"t": 2, "value": [2, 1, 0]}]}}}}"#,
        )
        .unwrap();
        let x = s.expanded();
        let t = &x.timeline.tracks["g"];
        assert_eq!(t.property, Property::Position);
        let at = |s: f64| match t.sample(s).unwrap() {
            AnimValue::Vec3(v) => v,
            v => panic!("{v:?}"),
        };
        let held = at(0.5);
        for k in 0..=10 {
            assert_eq!(at(0.5 + 0.1 * k as f64), held);
        }
        assert!(at(1.8)[0] > held[0] + 0.5);
        for k in 0..=20 {
            assert!(at(0.1 * k as f64)[1] >= 0.0);
        }
    }

    #[test]
    fn validation_catches_bad_rigs() {
        let ok = r#"{"nodes": {"thigh": {}, "shin": {"parent": "thigh"},
            "foot": {"parent": "shin", "ik": {"target": "goal", "bend": "cw", "soft": 0.1}},
            "goal": {"plant": [[0, 0.5]]},
            "spear": {"constrain": [{"attach": {"to": "foot"}}, {"limit": {"rotation": [-20, 20]}}, {"aim": {"at": "goal", "influence": 0.5}},
                {"look_at": {"at": "goal", "axis": "neg_z", "up": [0, 0, 1]}}]}}}"#;
        assert_eq!(codes(ok), Vec::<String>::new());
        let has = |json: &str, code: &str| {
            let c = codes(json);
            assert!(c.iter().any(|x| x == code), "{code} not in {c:?}");
        };
        has(
            r#"{"nodes": {"a": {}, "b": {"parent": "a", "ik": {"target": "nope", "chain": 1}}}}"#,
            "dangling_ref",
        );
        has(
            r#"{"nodes": {"a": {}, "b": {"parent": "a", "ik": {"target": "b", "chain": 1}}}}"#,
            "rig_bad_target",
        );
        has(
            r#"{"nodes": {"a": {}, "c": {"parent": "a"}, "b": {"parent": "a", "ik": {"target": "c", "chain": 1}}}}"#,
            "rig_bad_target",
        );
        has(
            r#"{"nodes": {"b": {"ik": {"target": "g"}}, "g": {}}}"#,
            "ik_chain_too_long",
        );
        has(
            r#"{"nodes": {"a": {}, "b": {"parent": "a", "ik": {"target": "g", "chain": 1, "mix": 2}}, "g": {}}}"#,
            "out_of_range",
        );
        has(
            r#"{"nodes": {"a": {"constrain": [{"limit": {"rotation": [30, -30]}}]}}}"#,
            "out_of_range",
        );
        has(
            r#"{"nodes": {"a": {"constrain": [{"attach": {"to": "b", "influence": -1}}]}, "b": {}}}"#,
            "out_of_range",
        );
        has(
            r#"{"nodes": {"a": {}, "g": {"parent": "a", "plant": [[0, 1]]}}}"#,
            "plant_not_root",
        );
        has(r#"{"nodes": {"g": {"plant": [[1, 0.5]]}}}"#, "out_of_range");
        has(
            r#"{"nodes": {"a": {"constrain": [{"look_at": {"at": "nope"}}]}}}"#,
            "dangling_ref",
        );
        has(
            r#"{"nodes": {"a": {"constrain": [{"look_at": {"at": "b", "up": [0, 0, 0]}}]}, "b": {}}}"#,
            "out_of_range",
        );
        has(
            r#"{"nodes": {"a": {"constrain": [{"look_at": {"at": "b", "influence": 2}}]}, "b": {}}}"#,
            "out_of_range",
        );
    }

    #[test]
    fn prefab_copies_keep_their_own_goals() {
        let s: Scene = serde_json::from_str(
            r#"{"prefabs": {"arm": {"nodes": {"up": {"constrain": [{"look_at": {"at": "goal"}}]}, "low": {"parent": "up"},
                "hand": {"parent": "low", "ik": {"target": "goal"}}, "goal": {}}}},
                "nodes": {"a": {"use": "arm"}, "b": {"use": "arm"}}}"#,
        )
        .unwrap();
        let x = s.expanded();
        assert_eq!(x.nodes["a.hand"].ik.as_ref().unwrap().target, "a.goal");
        assert_eq!(x.nodes["b.hand"].ik.as_ref().unwrap().target, "b.goal");
        assert!(
            matches!(&x.nodes["b.up"].constrain[0], crate::Constraint::LookAt(l) if l.at == "b.goal")
        );
    }
}
