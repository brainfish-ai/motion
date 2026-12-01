//! Beat sync: a musical beat grid on the timeline, and tracks timed in beats
//! or pulsing on every beat. Both resolve to plain keyframes when the scene
//! is expanded, so players and exports see ordinary tracks.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{AnimValue, Easing, Keyframe, Timeline, Track};

/// The beat grid music-synced tracks snap to: a steady tempo, or the beat
/// times of a real track (e.g. from a beat tracker).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Beats {
    /// Tempo in beats per minute (ignored when `times` is given).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 1.0, max = 400.0))]
    pub bpm: Option<f64>,
    /// Seconds to the first beat (the downbeat), with `bpm`.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub offset: f64,
    /// Beats in a bar, so `every: 4` lands on each bar.
    #[serde(default = "four", skip_serializing_if = "is_four")]
    #[schemars(range(min = 1, max = 16))]
    pub per_bar: u32,
    /// Exact beat times in seconds, ascending. Beats past the last one keep
    /// its spacing.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub times: Vec<f64>,
}

fn four() -> u32 {
    4
}
fn is_four(n: &u32) -> bool {
    *n == 4
}
fn is_zero(v: &f64) -> bool {
    *v == 0.0
}

impl Beats {
    /// Seconds at beat `b` (fractional beats interpolate; beat 0 is the
    /// first beat).
    pub fn time(&self, b: f64) -> f64 {
        let t = &self.times;
        if t.len() >= 2 {
            let last = t.len() - 1;
            if b <= 0.0 {
                return t[0] + b * (t[1] - t[0]);
            }
            if b >= last as f64 {
                return t[last] + (b - last as f64) * (t[last] - t[last - 1]);
            }
            let i = b.floor() as usize;
            return t[i] + (b - i as f64) * (t[i + 1] - t[i]);
        }
        let first = t.first().copied().unwrap_or(self.offset);
        first + b * 60.0 / self.bpm.unwrap_or(120.0).max(1.0)
    }

    /// Whether the grid is usable: a tempo, or two or more ascending times.
    pub fn is_valid(&self) -> bool {
        if self.times.is_empty() {
            self.bpm.is_some_and(|b| b > 0.0)
        } else {
            self.times.len() >= 2 && self.times.windows(2).all(|w| w[1] > w[0])
        }
    }
}

/// A value that kicks to `to` on beats and falls back to `from`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Pulse {
    /// The resting value.
    pub from: AnimValue,
    /// The value on the beat.
    pub to: AnimValue,
    /// Pulse on every this many beats (4 with `per_bar: 4` is once a bar).
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = 1))]
    pub every: u32,
    /// First beat that pulses.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub start: f64,
    /// Seconds to rise into the beat (0 snaps on it).
    #[serde(default = "attack", skip_serializing_if = "is_attack")]
    #[schemars(range(min = 0.0))]
    pub attack: f64,
    /// Seconds to fall back to `from` after the beat.
    #[serde(default = "decay", skip_serializing_if = "is_decay")]
    #[schemars(range(min = 0.0))]
    pub decay: f64,
}

fn one() -> u32 {
    1
}
fn is_one(n: &u32) -> bool {
    *n == 1
}
fn attack() -> f64 {
    0.03
}
fn is_attack(v: &f64) -> bool {
    *v == 0.03
}
fn decay() -> f64 {
    0.3
}
fn is_decay(v: &f64) -> bool {
    *v == 0.3
}

impl Timeline {
    /// Whether any track is timed in beats or pulses.
    pub fn uses_beats(&self) -> bool {
        self.tracks.values().any(Track::uses_beats)
    }

    /// Turn beat-timed and pulse tracks into plain keyframes on `beats`.
    pub fn resolve_beats(&mut self, beats: &Beats) {
        let duration = self.duration;
        for track in self.tracks.values_mut() {
            track.resolve_beats(beats, duration);
        }
    }
}

impl Track {
    pub fn uses_beats(&self) -> bool {
        self.in_beats || self.pulse.is_some()
    }

    fn resolve_beats(&mut self, beats: &Beats, duration: f64) {
        if self.in_beats {
            for k in &mut self.keyframes {
                k.t = beats.time(k.t).max(0.0);
            }
            self.in_beats = false;
        }
        let Some(p) = self.pulse.take() else {
            return;
        };
        let key = |t: f64, value: AnimValue, easing: Easing| Keyframe {
            t: t.max(0.0),
            value,
            easing,
        };
        let mut keys: Vec<Keyframe> = Vec::new();
        // A key at the same time as the last one replaces it.
        let push = |keys: &mut Vec<Keyframe>, k: Keyframe| match keys.last_mut() {
            Some(last) if (last.t - k.t).abs() < 1e-9 => *last = k,
            _ => keys.push(k),
        };
        push(&mut keys, key(0.0, p.from, Easing::Linear));
        let every = p.every.max(1) as f64;
        let mut b = p.start;
        // Cap the count so a tiny grid can't explode the track.
        for _ in 0..20_000 {
            let at = beats.time(b);
            if at > duration + 1e-9 {
                break;
            }
            let next = beats.time(b + every);
            let fall = p.decay.min((next - at) * 0.9).max(0.0);
            let rise = p.attack.min(fall).max(0.0);
            if at - rise > keys.last().map_or(0.0, |k| k.t) + 1e-6 {
                push(&mut keys, key(at - rise, p.from, Easing::EaseInQuad));
            }
            if at >= 0.0 {
                push(&mut keys, key(at, p.to, Easing::EaseOutCubic));
                push(&mut keys, key(at + fall, p.from, Easing::Linear));
            }
            b += every;
        }
        self.keyframes = keys;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grid(json: &str) -> Beats {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn tempo_and_listed_times() {
        let b = grid(r#"{"bpm": 120, "offset": 0.5}"#);
        assert_eq!(b.time(0.0), 0.5);
        assert_eq!(b.time(4.0), 2.5);
        let b = grid(r#"{"times": [1.0, 1.5, 2.1]}"#);
        assert_eq!(b.time(1.0), 1.5);
        assert!((b.time(1.5) - 1.8).abs() < 1e-9);
        assert!((b.time(3.0) - 2.7).abs() < 1e-9);
        assert!(!grid(r#"{"times": [2, 1]}"#).is_valid());
    }

    #[test]
    fn a_pulse_peaks_on_every_beat() {
        let mut tl: Timeline = serde_json::from_str(
            r#"{"duration": 2, "tracks": {"p": {"target": "a", "property": "scale",
                "pulse": {"from": [1, 1, 1], "to": [1.5, 1.5, 1.5]}}}}"#,
        )
        .unwrap();
        tl.resolve_beats(&grid(r#"{"bpm": 120}"#));
        let t = &tl.tracks["p"];
        assert!(!t.uses_beats());
        for beat in [0.0, 0.5, 1.0, 1.5, 2.0] {
            let v = t.sample(beat).unwrap().to_array();
            assert!((v[0] - 1.5).abs() < 1e-5, "peak at {beat}: {v:?}");
            let v = t.sample(beat + 0.4).map(AnimValue::to_array);
            if beat + 0.4 < 2.0 {
                assert!((v.unwrap()[0] - 1.0).abs() < 1e-5, "rest after {beat}");
            }
        }
    }

    #[test]
    fn keys_in_beats_land_on_the_grid() {
        let mut tl: Timeline = serde_json::from_str(
            r#"{"duration": 8, "tracks": {"m": {"target": "a", "property": "opacity", "in_beats": true,
                "keyframes": [{"t": 0, "value": 0}, {"t": 8, "value": 1}]}}}"#,
        )
        .unwrap();
        tl.resolve_beats(&grid(r#"{"bpm": 90, "offset": 0.2}"#));
        let k = &tl.tracks["m"].keyframes;
        assert_eq!(k[0].t, 0.2);
        assert!((k[1].t - (0.2 + 8.0 * 60.0 / 90.0)).abs() < 1e-9);
    }

    #[test]
    fn expansion_resolves_clips_and_flags_a_missing_grid() {
        let scene: crate::Scene = serde_json::from_str(
            r#"{"nodes": {"a": {}}, "timeline": {"duration": 2, "beats": {"bpm": 60}},
                "clips": {"c": {"duration": 2, "tracks": {"p": {"target": "a", "property": "opacity",
                    "in_beats": true, "keyframes": [{"t": 1, "value": 1}]}}}}}"#,
        )
        .unwrap();
        assert!(scene.has_templates());
        let ex = crate::prefab::expand(&scene);
        assert!(ex.issues.is_empty(), "{:?}", ex.issues);
        let k = &ex.scene.clips["c"].tracks["p"];
        assert!(!k.in_beats);
        assert_eq!(k.keyframes[0].t, 1.0);

        let mut bad = scene.clone();
        bad.timeline.beats = None;
        let ex = crate::prefab::expand(&bad);
        assert_eq!(ex.issues.len(), 1);
        assert_eq!(ex.issues[0].code, "missing_beats");
        assert_eq!(ex.issues[0].path, "/clips/c/tracks/p");
    }
}
