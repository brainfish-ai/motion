//! Audio clips on the timeline. Exports mix them into the MP4's sound
//! track; the browser player plays them in sync. Authoring builds.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// One sound placed on the timeline.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AudioClip {
    /// A WAV file (relative to the scene file), or a generated sound:
    /// `silence`, `tone(440)` (a sine at that many Hz) or `clicks` (a
    /// metronome on `timeline.beats`, accented on each bar).
    pub src: String,
    /// When the clip starts, in seconds (beats with `in_beats`).
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0))]
    pub start: f64,
    /// Seconds into the source to begin playing from.
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0))]
    pub offset: f64,
    /// How long it plays, in seconds (beats with `in_beats`). Defaults to
    /// the rest of the source, or the rest of the timeline for generated
    /// sounds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0))]
    pub duration: Option<f64>,
    /// Gain, 1 is the source's own level.
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 4.0))]
    pub volume: f32,
    /// Seconds to fade up from silence.
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0))]
    pub fade_in: f64,
    /// Seconds to fade out at the end.
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0))]
    pub fade_out: f64,
    /// `start` and `duration` count beats of `timeline.beats`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub in_beats: bool,
}

fn one() -> f32 {
    1.0
}
fn is_one(v: &f32) -> bool {
    *v == 1.0
}
fn is_zero(v: &f64) -> bool {
    *v == 0.0
}

/// What an [`AudioClip::src`] names.
#[derive(Debug, Clone, PartialEq)]
pub enum AudioSource {
    Silence,
    /// A sine at this many Hz.
    Tone(f32),
    /// A click on every beat of `timeline.beats`.
    Clicks,
    /// A WAV file path.
    File(String),
}

impl AudioSource {
    pub fn parse(src: &str) -> Result<AudioSource, String> {
        let s = src.trim();
        match s {
            "silence" => return Ok(AudioSource::Silence),
            "clicks" => return Ok(AudioSource::Clicks),
            _ => {}
        }
        if let Some(arg) = s.strip_prefix("tone(").and_then(|r| r.strip_suffix(')')) {
            return match arg.trim().parse::<f32>() {
                Ok(hz) if (20.0..=20_000.0).contains(&hz) => Ok(AudioSource::Tone(hz)),
                _ => Err(format!("tone({arg}) needs a frequency from 20 to 20000 Hz")),
            };
        }
        if s.contains('(') {
            return Err(format!(
                "unknown generated sound {s:?} (silence, tone(hz), clicks)"
            ));
        }
        if !s.to_ascii_lowercase().ends_with(".wav") {
            return Err(format!("{s:?} is not a WAV file (only .wav audio is read)"));
        }
        Ok(AudioSource::File(s.to_string()))
    }
}

impl AudioClip {
    /// Start and length in seconds on the timeline (`None` length = until
    /// the source or timeline ends).
    pub fn span(&self, beats: Option<&crate::Beats>) -> (f64, Option<f64>) {
        match (self.in_beats, beats) {
            (true, Some(b)) => {
                let start = b.time(self.start);
                (start, self.duration.map(|d| b.time(self.start + d) - start))
            }
            _ => (self.start, self.duration),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sources_parse() {
        assert_eq!(AudioSource::parse("silence"), Ok(AudioSource::Silence));
        assert_eq!(
            AudioSource::parse("tone(440)"),
            Ok(AudioSource::Tone(440.0))
        );
        assert_eq!(AudioSource::parse("clicks"), Ok(AudioSource::Clicks));
        assert_eq!(
            AudioSource::parse("vo/line.WAV"),
            Ok(AudioSource::File("vo/line.WAV".into()))
        );
        assert!(AudioSource::parse("tone(5)").is_err());
        assert!(AudioSource::parse("song.mp3").is_err());
        assert!(AudioSource::parse("noise(1)").is_err());
    }

    #[test]
    fn beat_clips_resolve_to_seconds() {
        let b: crate::Beats = serde_json::from_value(serde_json::json!({"bpm": 120})).unwrap();
        let c: AudioClip = serde_json::from_value(
            serde_json::json!({"src": "clicks", "start": 2, "duration": 4, "in_beats": true}),
        )
        .unwrap();
        assert_eq!(c.span(Some(&b)), (1.0, Some(2.0)));
    }
}
