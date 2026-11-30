//! Timelines, tracks and keyframes.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{Color, Easing, Vec3};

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
    /// Start playing immediately (main timeline) / when the state is entered
    /// (clips).
    pub autoplay: bool,
    /// Tracks keyed by id (patch-friendly: `/timeline/tracks/<id>`).
    pub tracks: BTreeMap<String, Track>,
}

impl Default for Timeline {
    fn default() -> Self {
        Self {
            duration: 5.0,
            loop_mode: LoopMode::Loop,
            autoplay: true,
            tracks: BTreeMap::new(),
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
    /// Map a global time in seconds to local timeline time, honoring the
    /// loop mode.
    pub fn local_time(&self, t: f64) -> f64 {
        let d = self.duration;
        if d <= 0.0 || t <= 0.0 {
            return 0.0;
        }
        match self.loop_mode {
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
        }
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
    pub keyframes: Vec<Keyframe>,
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
        }
    }

    pub fn value_kind(self) -> ValueKind {
        match self {
            Property::Position | Property::Rotation | Property::Scale | Property::LookAt => {
                ValueKind::Vec3
            }
            Property::Opacity | Property::EmissiveIntensity | Property::Fov => ValueKind::Scalar,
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

impl Track {
    /// Sample the track at local time `t`. Holds the first/last value outside
    /// the keyframe range. Returns `None` if there are no keyframes.
    pub fn sample(&self, t: f64) -> Option<AnimValue> {
        let first = self.keyframes.first()?;
        if t <= first.t {
            return Some(first.value);
        }
        for pair in self.keyframes.windows(2) {
            let (a, b) = (&pair[0], &pair[1]);
            if t <= b.t {
                let span = b.t - a.t;
                if span <= 0.0 {
                    return Some(b.value);
                }
                let k = a.easing.eval(((t - a.t) / span) as f32);
                return Some(a.value.lerp(&b.value, k));
            }
        }
        self.keyframes.last().map(|k| k.value)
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
