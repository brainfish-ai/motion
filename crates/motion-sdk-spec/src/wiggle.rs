//! Procedural motion on a track (`wiggle`): smooth seeded noise added to
//! the keyed value, baked into keyframes when the scene is expanded. With
//! `hold` the value jumps between drawings instead of gliding, for flicker
//! and the on-twos jitter of hand-drawn animation.

use crate::{AnimValue, Easing, Keyframe, Property, Timeline, Track};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Noise added to a track's value.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Wiggle {
    /// Largest offset: a number (every component) or `[x, y, z]`.
    pub amount: AnimValue,
    /// Wobbles per second.
    #[serde(default = "two")]
    #[schemars(range(min = 0.0, max = 60.0))]
    pub frequency: f32,
    /// New values per second (24 = every frame, 12 = on twos).
    #[serde(default = "fps")]
    #[schemars(range(min = 1.0, max = 120.0))]
    pub fps: f32,
    /// Hold each value until the next one (flicker, boil) instead of
    /// gliding between them.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hold: bool,
    /// Noise seed: tracks with different seeds wiggle differently.
    #[serde(default)]
    pub seed: u32,
    /// Wiggle only from this time (seconds).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<f64>,
    /// Wiggle only until this time (seconds).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<f64>,
}

fn two() -> f32 {
    2.0
}
fn fps() -> f32 {
    24.0
}

impl Timeline {
    /// Whether any track wiggles.
    pub fn uses_wiggle(&self) -> bool {
        self.tracks.values().any(|t| t.wiggle.is_some())
    }

    /// Bake every `wiggle` into plain keyframes.
    pub fn resolve_wiggles(&mut self) {
        let duration = self.duration;
        for track in self.tracks.values_mut() {
            track.resolve_wiggle(duration);
        }
    }
}

/// Smooth noise in -1..1.
fn n(t: f32, lane: u32, seed: u32) -> f32 {
    crate::noise::value(t, lane as f32 * 17.31 + 3.7, seed) * 2.0 - 1.0
}

impl Track {
    fn resolve_wiggle(&mut self, duration: f64) {
        let Some(w) = self.wiggle.take() else {
            return;
        };
        let rest = match self.property {
            Property::Scale => AnimValue::Vec3([1.0; 3]),
            Property::Opacity => AnimValue::Scalar(1.0),
            _ => match w.amount {
                AnimValue::Scalar(_) => AnimValue::Scalar(0.0),
                _ => AnimValue::Vec3([0.0; 3]),
            },
        };
        let amount = match (w.amount, rest) {
            (AnimValue::Scalar(a), AnimValue::Vec3(_)) => [a; 3],
            (AnimValue::Vec3(a), _) => a,
            (AnimValue::Scalar(a), _) => [a; 3],
            (AnimValue::Color(_), _) => [0.0; 3],
        };
        let (from, to) = (
            w.from.unwrap_or(0.0).max(0.0),
            w.to.unwrap_or(duration).min(duration.max(0.0)),
        );
        let dt = 1.0 / w.fps.max(1.0) as f64;
        let easing = if w.hold {
            Easing::Steps(1)
        } else {
            Easing::Linear
        };
        let base = |t: f64| self.sample(t).unwrap_or(rest);
        let mut keys: Vec<Keyframe> = Vec::new();
        let mut t = 0.0;
        // Bake the whole track so springs and smooth curves keep their
        // shape; cap the count so a tiny step can't explode it.
        for _ in 0..20_000 {
            if t > duration + 1e-9 {
                break;
            }
            let mut v = base(t);
            if t >= from - 1e-9 && t <= to + 1e-9 {
                let x = t as f32 * w.frequency;
                v = match v {
                    AnimValue::Scalar(s) => AnimValue::Scalar(s + amount[0] * n(x, 0, w.seed)),
                    AnimValue::Vec3(a) => AnimValue::Vec3([
                        a[0] + amount[0] * n(x, 0, w.seed),
                        a[1] + amount[1] * n(x, 1, w.seed),
                        a[2] + amount[2] * n(x, 2, w.seed),
                    ]),
                    AnimValue::Color(c) => {
                        let k = 1.0 + amount[0] * n(x, 0, w.seed);
                        AnimValue::Color(crate::Color {
                            r: c.r * k,
                            g: c.g * k,
                            b: c.b * k,
                            a: c.a,
                        })
                    }
                };
            }
            keys.push(Keyframe {
                t,
                value: v,
                easing,
            });
            t += dt;
        }
        self.keyframes = keys;
        self.spring = None;
        self.curve = crate::Curve::Linear;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_wiggle_moves_around_the_keyed_value() {
        let mut tl: Timeline = serde_json::from_str(
            r#"{"duration": 2, "tracks": {"w": {"target": "a", "property": "rotation",
                "keyframes": [{"t": 0, "value": [0, 0, 10]}, {"t": 2, "value": [0, 0, 10]}],
                "wiggle": {"amount": [0, 0, 5], "frequency": 3, "fps": 12, "seed": 4}}}}"#,
        )
        .unwrap();
        assert!(tl.uses_wiggle());
        tl.resolve_wiggles();
        let t = &tl.tracks["w"];
        assert!(t.wiggle.is_none());
        assert_eq!(t.keyframes.len(), 25);
        let zs: Vec<f32> = t.keyframes.iter().map(|k| k.value.to_array()[2]).collect();
        assert!(zs.iter().all(|z| (5.0..=15.0).contains(z)), "{zs:?}");
        assert!(
            zs.iter().any(|z| (z - 10.0).abs() > 0.5),
            "it moves: {zs:?}"
        );
        assert!(t.keyframes.iter().all(|k| k.value.to_array()[0] == 0.0));
    }

    #[test]
    fn a_held_wiggle_flickers_in_a_window() {
        let mut tl: Timeline = serde_json::from_str(
            r#"{"duration": 1, "tracks": {"f": {"target": "a", "property": "opacity",
                "wiggle": {"amount": 0.4, "frequency": 9, "fps": 8, "hold": true, "from": 0.5}}}}"#,
        )
        .unwrap();
        tl.resolve_wiggles();
        let t = &tl.tracks["f"];
        assert!(t.keyframes.iter().all(|k| k.easing == Easing::Steps(1)));
        assert_eq!(t.sample(0.25).unwrap().to_array()[0], 1.0);
        let late: Vec<f32> = t
            .keyframes
            .iter()
            .filter(|k| k.t > 0.5)
            .map(|k| k.value.to_array()[0])
            .collect();
        assert!(late.iter().any(|v| (v - 1.0).abs() > 0.05), "{late:?}");
    }
}
