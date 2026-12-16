//! Timelines, tracks and keyframes.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{Color, Easing, Spring, Vec3};

/// Reserved track target that animates the camera instead of a node.
pub const CAMERA_TARGET: &str = "$camera";

/// A timeline of keyframed property tracks.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Timeline {
    /// Length in seconds.
    #[schemars(range(min = 0.0))]
    pub duration: f64,
    /// What happens after `duration`.
    #[serde(rename = "loop")]
    pub loop_mode: LoopMode,
    /// Start playing immediately (main timeline) / when the state is entered (clips).
    pub autoplay: bool,
    /// Tracks keyed by id (patch-friendly: `/timeline/tracks/<id>`).
    pub tracks: BTreeMap<String, Track>,
    /// The music's beat grid, for tracks with `in_beats` or `pulse`.
    #[cfg(feature = "authoring")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub beats: Option<crate::Beats>,
    /// Lip sync: mouths that move to `audio` clips, keyed by id (main timeline).
    #[cfg(feature = "face")]
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub lipsync: BTreeMap<String, crate::LipSync>,
    /// Animate-on-twos / stepped playback rate in frames per second (e.g. `12`
    /// for animating on twos at 24 fps, or `8` for claymation threes). `None`
    /// evaluates smoothly at every render frame.
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.5, max = 120.0))]
    pub hold_fps: Option<f32>,
}

impl Default for Timeline {
    fn default() -> Self {
        Self {
            duration: 5.0,
            loop_mode: LoopMode::Loop,
            autoplay: true,
            tracks: BTreeMap::new(),
            #[cfg(feature = "authoring")]
            beats: None,
            #[cfg(feature = "face")]
            lipsync: BTreeMap::new(),
            #[cfg(feature = "print")]
            hold_fps: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum LoopMode {
    /// Play once and hold the last frame.
    Once,
    /// Restart from 0 (seamless loops for X/GIF).
    #[default]
    Loop,
    /// Play forward then backward.
    PingPong,
}

impl Timeline {
    /// Map a global time in seconds to local timeline time, honoring the loop mode
    /// and optional `hold_fps` stepped playback.
    pub fn local_time(&self, t: f64) -> f64 {
        let d = self.duration;
        if d <= 0.0 || t <= 0.0 {
            return 0.0;
        }
        let lt = match self.loop_mode {
            LoopMode::Once => t.min(d),
            LoopMode::Loop => t.rem_euclid(d),
            LoopMode::PingPong => {
                let p = t.rem_euclid(2.0 * d);
                if p <= d {
                    p
                } else {
                    2.0 * d - p
                }
            }
        };
        #[cfg(feature = "print")]
        if let Some(fps) = self.hold_fps {
            if fps.is_finite() && fps > 0.0 {
                let f = fps as f64;
                return ((lt * f + 1e-9).floor() / f).clamp(0.0, d);
            }
        }
        lt
    }
}

/// Animates one property of one target over time.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Track {
    /// Node id, or `"$camera"`.
    pub target: String,
    pub property: Property,
    /// Keyframes sorted by `t`.
    #[cfg_attr(feature = "authoring", serde(default))]
    pub keyframes: Vec<Keyframe>,
    /// Keyframe `t` counts beats of `timeline.beats` instead of seconds.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub in_beats: bool,
    /// Kick to a value on the beat and fall back, instead of keyframes.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pulse: Option<crate::Pulse>,
    /// Procedural motion: seeded noise added to the keyed value (hand-held
    /// wobble, flicker, boil). Baked into keyframes on expansion.
    #[cfg(all(feature = "authoring", feature = "stylise"))]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wiggle: Option<crate::Wiggle>,
    /// How the value travels between keys. `linear` (default) goes from key to key, each key's
    /// `easing` shaping the timing. `smooth` draws one flowing curve through every key with no
    /// corners or stops in between (it eases in at the first key and out at the last; when the
    /// first and last values match it loops seamlessly). Keys' easings are ignored.
    #[serde(default, skip_serializing_if = "Curve::is_linear")]
    pub curve: Curve,
    /// Follow-through: the value chases the keyed curve like a mass on a
    /// spring, so it overshoots and settles after each change. Lower
    /// `damping` for more wobble (critical damping is 2 * sqrt(stiffness *
    /// mass)). The spring starts at rest on the first key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spring: Option<Spring>,
    /// Per-track stepped playback rate in frames per second (e.g. `12` to
    /// animate this node on twos while the camera moves smoothly on ones).
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.5, max = 120.0))]
    pub hold_fps: Option<f32>,
}

/// Interpolation between keyframes.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Curve {
    #[default]
    Linear,
    Smooth,
}

impl Curve {
    fn is_linear(&self) -> bool {
        *self == Curve::Linear
    }
}

/// Animatable properties.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Property {
    /// `[x,y,z]` (nodes and camera).
    Position,
    /// `[x,y,z]` Euler degrees.
    Rotation,
    /// `[x,y,z]`.
    Scale,
    /// Number 0..1.
    Opacity,
    /// Hex color; overrides the node's material color.
    Color,
    /// Number.
    EmissiveIntensity,
    /// `[x,y,z]` camera look-at point (camera only).
    LookAt,
    /// Number, degrees (camera only).
    Fov,
    /// Number: blend a shape through its `morph` outlines (0 is the shape's own points, 1 the first
    /// morph, 1.5 halfway to the second, ...). Authoring builds.
    #[cfg(feature = "authoring")]
    Morph,
    /// Number 0..1: where a shape's stroke starts, as a fraction of its
    /// length (overrides `trim[0]`). Authoring builds.
    #[cfg(feature = "authoring")]
    TrimStart,
    /// Number 0..1: where a shape's stroke ends, as a fraction of its length (overrides `trim[1]`);
    /// animate 0 to 1 to draw a stroke on. Authoring builds.
    #[cfg(feature = "authoring")]
    TrimEnd,
    /// Number, degrees: curl a skinned limb. On a bone in a mesh's
    /// `skin.bones` (or an `svg` part with `joints`), every bone after it in
    /// the chain turns by an equal share, so the limb curves smoothly at its
    /// joints (positive bends counter-clockwise). Becomes rotation tracks on
    /// those bones when the scene expands. Authoring builds.
    #[cfg(feature = "authoring")]
    Bend,
    /// Number 0..1: how much a node's `ik` wins over its keyed pose (overrides `ik.mix`): 0 is
    /// keyed (FK) motion, 1 the full solve. Authoring builds.
    #[cfg(feature = "authoring")]
    IkMix,
}

/// The JSON shape a property's keyframe values must have.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ValueKind {
    Scalar,
    Vec3,
    Color,
}

impl ValueKind {
    pub fn describe(self) -> &'static str {
        match self {
            ValueKind::Scalar => "a number",
            ValueKind::Vec3 => "an [x, y, z] array",
            ValueKind::Color => "a hex color string like \"#ff3366\"",
        }
    }
}

impl Property {
    pub fn name(self) -> &'static str {
        match self {
            Property::Position => "position",
            Property::Rotation => "rotation",
            Property::Scale => "scale",
            Property::Opacity => "opacity",
            Property::Color => "color",
            Property::EmissiveIntensity => "emissive_intensity",
            Property::LookAt => "look_at",
            Property::Fov => "fov",
            #[cfg(feature = "authoring")]
            Property::Morph => "morph",
            #[cfg(feature = "authoring")]
            Property::TrimStart => "trim_start",
            #[cfg(feature = "authoring")]
            Property::TrimEnd => "trim_end",
            #[cfg(feature = "authoring")]
            Property::Bend => "bend",
            #[cfg(feature = "authoring")]
            Property::IkMix => "ik_mix",
        }
    }

    pub fn value_kind(self) -> ValueKind {
        match self {
            Property::Position | Property::Rotation | Property::Scale | Property::LookAt => {
                ValueKind::Vec3
            }
            Property::Opacity | Property::EmissiveIntensity | Property::Fov => ValueKind::Scalar,
            #[cfg(feature = "authoring")]
            Property::Morph
            | Property::TrimStart
            | Property::TrimEnd
            | Property::Bend
            | Property::IkMix => ValueKind::Scalar,
            Property::Color => ValueKind::Color,
        }
    }

    /// Whether this property can be applied to the camera.
    pub fn applies_to_camera(self) -> bool {
        matches!(self, Property::Position | Property::LookAt | Property::Fov)
    }

    /// Whether this property can be applied to a node.
    pub fn applies_to_node(self) -> bool {
        !matches!(self, Property::LookAt | Property::Fov)
    }
}

/// A keyframe: a value at time `t` (seconds).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Keyframe {
    #[schemars(range(min = 0.0))]
    pub t: f64,
    pub value: AnimValue,
    /// Curve used from this keyframe to the next one.
    #[serde(default)]
    pub easing: Easing,
}

/// A keyframe value: number, `[x,y,z]` or hex color.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(untagged)]
pub enum AnimValue {
    Scalar(f32),
    Vec3(Vec3),
    Color(Color),
}

impl AnimValue {
    pub fn kind(&self) -> ValueKind {
        match self {
            AnimValue::Scalar(_) => ValueKind::Scalar,
            AnimValue::Vec3(_) => ValueKind::Vec3,
            AnimValue::Color(_) => ValueKind::Color,
        }
    }

    /// Interpolate toward `other` by `k` (may be outside 0..1 for springs and
    /// back easings). Mismatched kinds hold `self`.
    pub fn lerp(&self, other: &AnimValue, k: f32) -> AnimValue {
        match (self, other) {
            (AnimValue::Scalar(a), AnimValue::Scalar(b)) => AnimValue::Scalar(a + (b - a) * k),
            (AnimValue::Vec3(a), AnimValue::Vec3(b)) => AnimValue::Vec3([
                a[0] + (b[0] - a[0]) * k,
                a[1] + (b[1] - a[1]) * k,
                a[2] + (b[2] - a[2]) * k,
            ]),
            (AnimValue::Color(a), AnimValue::Color(b)) => AnimValue::Color(a.lerp(*b, k)),
            _ => *self,
        }
    }
}

impl AnimValue {
    pub(crate) fn to_array(self) -> [f32; 4] {
        match self {
            AnimValue::Scalar(x) => [x, 0.0, 0.0, 0.0],
            AnimValue::Vec3(v) => [v[0], v[1], v[2], 0.0],
            AnimValue::Color(c) => [c.r, c.g, c.b, c.a],
        }
    }

    /// A value of the same kind as `self` from `to_array` components.
    fn with_array(self, a: [f32; 4]) -> AnimValue {
        match self {
            AnimValue::Scalar(_) => AnimValue::Scalar(a[0]),
            AnimValue::Vec3(_) => AnimValue::Vec3([a[0], a[1], a[2]]),
            AnimValue::Color(_) => AnimValue::Color(Color {
                r: a[0],
                g: a[1],
                b: a[2],
                a: a[3],
            }),
        }
    }
}

/// Simulation step for track springs (seconds), and the longest stretch
/// simulated (later times hold the settled curve).
const SPRING_DT: f64 = 1.0 / 240.0;
const SPRING_MAX: f64 = 600.0;

impl Track {
    /// Sample the track at local time `t`. Holds the first/last value outside
    /// the keyframe range. Returns `None` if there are no keyframes.
    pub fn sample(&self, t: f64) -> Option<AnimValue> {
        #[cfg(feature = "print")]
        let t = match self.hold_fps {
            Some(fps) if fps.is_finite() && fps > 0.0 => {
                let f = fps as f64;
                ((t * f + 1e-9).floor() / f).max(0.0)
            }
            _ => t,
        };
        match &self.spring {
            Some(s) => self.sample_spring(s, t),
            None => self.sample_curve(t),
        }
    }

    /// Integrate the spring from the first key up to `t` (deterministic:
    /// the same `t` always gives the same value, so scrubbing works).
    fn sample_spring(&self, s: &Spring, t: f64) -> Option<AnimValue> {
        let first = self.keyframes.first()?;
        let (k, c, m) = (s.stiffness.max(0.01), s.damping.max(0.0), s.mass.max(0.01));
        let mut x = first.value.to_array();
        let mut v = [0.0f32; 4];
        let end = t.min(first.t + SPRING_MAX);
        let steps = ((end - first.t) / SPRING_DT).floor().max(0.0) as usize;
        let step = |at: f64, dt: f32, x: &mut [f32; 4], v: &mut [f32; 4]| {
            let target = self.sample_curve(at).map_or(*x, AnimValue::to_array);
            for i in 0..4 {
                // Semi-implicit Euler: stable for these stiffnesses at 240 Hz.
                v[i] += (k * (target[i] - x[i]) - c * v[i]) / m * dt;
                x[i] += v[i] * dt;
            }
        };
        for i in 1..=steps {
            step(
                first.t + i as f64 * SPRING_DT,
                SPRING_DT as f32,
                &mut x,
                &mut v,
            );
        }
        let rest = end - (first.t + steps as f64 * SPRING_DT);
        if rest > 1e-9 {
            step(end, rest as f32, &mut x, &mut v);
        }
        Some(first.value.with_array(x))
    }

    fn sample_curve(&self, t: f64) -> Option<AnimValue> {
        let first = self.keyframes.first()?;
        if t <= first.t {
            return Some(first.value);
        }
        for (i, pair) in self.keyframes.windows(2).enumerate() {
            let (a, b) = (&pair[0], &pair[1]);
            if t <= b.t {
                let span = b.t - a.t;
                if span <= 0.0 {
                    return Some(b.value);
                }
                let u = ((t - a.t) / span) as f32;
                if self.curve == Curve::Smooth {
                    return Some(self.smooth(i, u));
                }
                let k = a.easing.eval(u);
                return Some(a.value.lerp(&b.value, k));
            }
        }
        self.keyframes.last().map(|k| k.value)
    }

    /// Catmull-Rom (time-aware) between keys `i` and `i + 1` at fraction
    /// `u`: each key's tangent points from its previous key to its next.
    fn smooth(&self, i: usize, u: f32) -> AnimValue {
        let ks = &self.keyframes;
        let n = ks.len() - 1;
        let p = |j: usize| ks[j].value.to_array();
        let looped = n >= 2 && ks[0].value == ks[n].value;
        let tangent = |j: usize| -> [f32; 4] {
            let (prev, next, span) = if j > 0 && j < n {
                (p(j - 1), p(j + 1), ks[j + 1].t - ks[j - 1].t)
            } else if looped {
                // The seam: the key before the last and the one after the first.
                (
                    p(n - 1),
                    p(1),
                    (ks[1].t - ks[0].t) + (ks[n].t - ks[n - 1].t),
                )
            } else {
                return [0.0; 4];
            };
            let span = span.max(1e-9) as f32;
            [0, 1, 2, 3].map(|c| (next[c] - prev[c]) / span)
        };
        let dt = (ks[i + 1].t - ks[i].t) as f32;
        let (p0, p1, m0, m1) = (p(i), p(i + 1), tangent(i), tangent(i + 1));
        let (u2, u3) = (u * u, u * u * u);
        let h = [
            2.0 * u3 - 3.0 * u2 + 1.0,
            (u3 - 2.0 * u2 + u) * dt,
            -2.0 * u3 + 3.0 * u2,
            (u3 - u2) * dt,
        ];
        let v = [0, 1, 2, 3].map(|c| h[0] * p0[c] + h[1] * m0[c] + h[2] * p1[c] + h[3] * m1[c]);
        ks[i].value.with_array(v)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track(json: &str) -> Track {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn samples_with_easing() {
        let tr = track(
            r#"{"target":"orb","property":"position","keyframes":[
                {"t":0,"value":[0,0,0],"easing":"linear"},
                {"t":2,"value":[2,4,0]}]}"#,
        );
        assert_eq!(tr.sample(-1.0), Some(AnimValue::Vec3([0.0, 0.0, 0.0])));
        assert_eq!(tr.sample(1.0), Some(AnimValue::Vec3([1.0, 2.0, 0.0])));
        assert_eq!(tr.sample(5.0), Some(AnimValue::Vec3([2.0, 4.0, 0.0])));
    }

    #[test]
    fn color_and_scalar_values() {
        let tr = track(
            r##"{"target":"orb","property":"color","keyframes":[
                {"t":0,"value":"#000000","easing":"linear"},{"t":1,"value":"#ffffff"}]}"##,
        );
        match tr.sample(0.5).unwrap() {
            AnimValue::Color(c) => assert!((c.r - 0.5).abs() < 1e-6),
            v => panic!("{v:?}"),
        }
        let tr = track(r#"{"target":"$camera","property":"fov","keyframes":[{"t":0,"value":40}]}"#);
        assert_eq!(tr.sample(3.0), Some(AnimValue::Scalar(40.0)));
    }

    #[test]
    fn smooth_curve_passes_through_keys_without_corners() {
        let tr = track(
            r#"{"target":"o","property":"position","curve":"smooth","keyframes":[
                {"t":0,"value":[0,0,0]},{"t":1,"value":[1,1,0]},{"t":2,"value":[2,0,0]}]}"#,
        );
        let x = |t: f64| match tr.sample(t).unwrap() {
            AnimValue::Vec3(v) => v,
            v => panic!("{v:?}"),
        };
        assert_eq!(x(1.0), [1.0, 1.0, 0.0]);
        assert_eq!(x(2.0), [2.0, 0.0, 0.0]);
        // x keeps moving through the middle key (linear easing per key
        // would be ease-in-out by default and stop there).
        let speed = (x(1.01)[0] - x(0.99)[0]) / 0.02;
        assert!((speed - 1.0).abs() < 0.05, "{speed}");
        // Velocity is continuous across the key.
        let before = (x(1.0)[1] - x(0.99)[1]) / 0.01;
        let after = (x(1.01)[1] - x(1.0)[1]) / 0.01;
        assert!((before - after).abs() < 0.1, "{before} vs {after}");
        // Eases out of the first key.
        assert!(x(0.01)[0] < 0.01);
    }

    #[test]
    fn smooth_loops_seamlessly_when_ends_match() {
        let tr = track(
            r#"{"target":"o","property":"rotation","curve":"smooth","keyframes":[
                {"t":0,"value":[0,0,0]},{"t":1,"value":[0,0,30]},{"t":2,"value":[0,0,-30]},
                {"t":3,"value":[0,0,0]}]}"#,
        );
        let z = |t: f64| match tr.sample(t).unwrap() {
            AnimValue::Vec3(v) => v[2],
            v => panic!("{v:?}"),
        };
        // Slope leaving t = 0 matches the slope arriving at t = 3.
        let start = (z(0.01) - z(0.0)) / 0.01;
        let end = (z(3.0) - z(2.99)) / 0.01;
        assert!(start > 1.0 && (start - end).abs() < 0.5, "{start} vs {end}");
    }

    #[test]
    fn spring_overshoots_and_settles() {
        let tr = track(
            r#"{"target":"o","property":"opacity","spring":{"stiffness":120,"damping":6},
                "keyframes":[{"t":0,"value":0,"easing":{"steps":1}},{"t":0.001,"value":1}]}"#,
        );
        let v = |t: f64| match tr.sample(t).unwrap() {
            AnimValue::Scalar(x) => x,
            v => panic!("{v:?}"),
        };
        assert_eq!(v(0.0), 0.0);
        let peak = (1..200).map(|i| v(i as f64 * 0.01)).fold(0.0, f32::max);
        assert!(peak > 1.2, "overshoots: {peak}");
        assert!((v(6.0) - 1.0).abs() < 0.01, "settles: {}", v(6.0));
        // Deterministic for scrubbing.
        assert_eq!(v(0.37), v(0.37));
        // Critically damped: no overshoot.
        let crit = track(
            r#"{"target":"o","property":"opacity","spring":{"stiffness":100,"damping":20},
                "keyframes":[{"t":0,"value":0,"easing":{"steps":1}},{"t":0.001,"value":1}]}"#,
        );
        let peak = (1..300)
            .map(|i| match crit.sample(i as f64 * 0.01).unwrap() {
                AnimValue::Scalar(x) => x,
                _ => 0.0,
            })
            .fold(0.0, f32::max);
        assert!(peak <= 1.0005, "{peak}");
    }

    #[test]
    fn loop_modes() {
        let mut tl = Timeline {
            duration: 2.0,
            ..Timeline::default()
        };
        assert_eq!(tl.local_time(5.0), 1.0);
        tl.loop_mode = LoopMode::Once;
        assert_eq!(tl.local_time(5.0), 2.0);
        tl.loop_mode = LoopMode::PingPong;
        assert_eq!(tl.local_time(3.0), 1.0);
        assert_eq!(tl.local_time(1.5), 1.5);
    }
}
