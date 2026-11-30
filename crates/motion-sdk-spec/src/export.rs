//! Export targets: headless video/GIF/PNG with X and slide presets, and web
//! embeds.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// One output to render. Pick a `preset`, then override anything.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ExportTarget {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<ExportPreset>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub format: Option<ExportFormat>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 16, max = 8192))]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 16, max = 8192))]
    pub height: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 1, max = 120))]
    pub fps: Option<u32>,
    /// Start time in seconds on the main timeline.
    #[serde(default)]
    #[schemars(range(min = 0.0))]
    pub start: f64,
    /// Seconds to render. Defaults to the main timeline duration.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0))]
    pub duration: Option<f64>,
    /// Time of the still frame for `png` (defaults to `start`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frame_time: Option<f64>,
    /// Make the last frame flow into the first (requires a looping timeline
    /// whose duration matches the export duration).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seamless_loop: Option<bool>,
    /// How the scene adapts to a different aspect ratio than the canvas.
    #[serde(default)]
    pub framing: Framing,
    #[serde(default)]
    pub quality: Quality,
    /// Burned-in captions (X autoplays muted, so captions matter).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub captions: Vec<Caption>,
}

/// Tuned output presets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ExportPreset {
    /// X/Twitter 16:9 video, 1920x1080 MP4.
    XLandscape,
    /// X/Twitter 1:1 video, 1080x1080 MP4.
    XSquare,
    /// X/Twitter 9:16 vertical video, 1080x1920 MP4.
    XPortrait,
    /// Looping 1:1 GIF tuned for size, 720x720 @ 24fps.
    XGif,
    /// X link-card / post image, 1600x900 PNG.
    XImage,
    /// 16:9 slide background/hero video, 1920x1080 MP4.
    #[serde(rename = "slide_16x9")]
    Slide16x9,
    /// 4:3 slide video, 1440x1080 MP4.
    #[serde(rename = "slide_4x3")]
    Slide4x3,
    /// Slide still (poster frame), 1920x1080 PNG.
    SlideStill,
    /// Self-contained interactive HTML embed (websites, slides with web embeds).
    WebEmbed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ExportFormat {
    Mp4,
    Webm,
    Gif,
    Png,
    PngSequence,
    Html,
}

impl ExportFormat {
    pub fn is_video(self) -> bool {
        matches!(
            self,
            ExportFormat::Mp4 | ExportFormat::Webm | ExportFormat::Gif | ExportFormat::PngSequence
        )
    }
}

/// Aspect-ratio adaptation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Framing {
    /// Widen/narrow the view so the canvas' safe area stays fully visible.
    #[default]
    Contain,
    /// Fill the frame, cropping the edges.
    Cover,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Quality {
    /// Fast preview (self-review loop).
    Draft,
    Standard,
    #[default]
    High,
}

/// A timed caption.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Caption {
    pub start: f64,
    pub end: f64,
    pub text: String,
    #[serde(default)]
    pub position: CaptionPosition,
    #[serde(default)]
    pub style: CaptionStyle,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum CaptionPosition {
    Top,
    Center,
    #[default]
    Bottom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum CaptionStyle {
    /// Big bold words that pop in (short-form video look).
    #[default]
    BoldPop,
    /// Clean small subtitles.
    Minimal,
    /// Word-by-word highlight.
    Karaoke,
    /// Text on a rounded translucent box.
    Boxed,
}

/// Fixed parameters of a preset.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PresetSpec {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub format: ExportFormat,
    pub seamless_loop: bool,
    /// Platform hard/soft limit on duration in seconds, if any.
    pub max_duration: Option<f64>,
}

impl ExportPreset {
    pub fn spec(self) -> PresetSpec {
        let p = |width, height, fps, format, seamless_loop, max_duration| PresetSpec {
            width,
            height,
            fps,
            format,
            seamless_loop,
            max_duration,
        };
        use ExportFormat::*;
        match self {
            ExportPreset::XLandscape => p(1920, 1080, 30, Mp4, true, Some(140.0)),
            ExportPreset::XSquare => p(1080, 1080, 30, Mp4, true, Some(140.0)),
            ExportPreset::XPortrait => p(1080, 1920, 30, Mp4, true, Some(140.0)),
            ExportPreset::XGif => p(720, 720, 24, Gif, true, Some(15.0)),
            ExportPreset::XImage => p(1600, 900, 30, Png, false, None),
            ExportPreset::Slide16x9 => p(1920, 1080, 30, Mp4, true, None),
            ExportPreset::Slide4x3 => p(1440, 1080, 30, Mp4, true, None),
            ExportPreset::SlideStill => p(1920, 1080, 30, Png, false, None),
            ExportPreset::WebEmbed => p(1920, 1080, 60, Html, false, None),
        }
    }
}

/// An export target with every value decided.
#[derive(Debug, Clone, PartialEq)]
pub struct ResolvedExport {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub format: ExportFormat,
    pub start: f64,
    pub duration: f64,
    pub seamless_loop: bool,
    pub max_duration: Option<f64>,
    pub framing: Framing,
    pub quality: Quality,
}

impl ResolvedExport {
    /// Number of frames to render (1 for stills/HTML).
    pub fn frame_count(&self) -> u64 {
        if self.format.is_video() {
            ((self.duration * self.fps as f64).round() as u64).max(1)
        } else {
            1
        }
    }

    /// Time (seconds) of frame `i`. Exact rational stepping keeps frames
    /// deterministic regardless of accumulated float error.
    pub fn frame_time(&self, i: u64) -> f64 {
        self.start + i as f64 / self.fps as f64
    }
}

impl ExportTarget {
    /// Resolve against a preset (if any) and the scene canvas/timeline.
    pub fn resolve(&self, canvas: &crate::Canvas, timeline_duration: f64) -> ResolvedExport {
        let preset = self.preset.map(ExportPreset::spec);
        ResolvedExport {
            width: self
                .width
                .or(preset.map(|p| p.width))
                .unwrap_or(canvas.width),
            height: self
                .height
                .or(preset.map(|p| p.height))
                .unwrap_or(canvas.height),
            fps: self.fps.or(preset.map(|p| p.fps)).unwrap_or(canvas.fps),
            format: self
                .format
                .or(preset.map(|p| p.format))
                .unwrap_or(ExportFormat::Mp4),
            start: self.start,
            duration: self.duration.unwrap_or(timeline_duration),
            seamless_loop: self
                .seamless_loop
                .or(preset.map(|p| p.seamless_loop))
                .unwrap_or(false),
            max_duration: preset.and_then(|p| p.max_duration),
            framing: self.framing,
            quality: self.quality,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Canvas;

    #[test]
    fn presets_resolve_with_overrides() {
        let t: ExportTarget = serde_json::from_str(r#"{"preset":"x_portrait","fps":60}"#).unwrap();
        let r = t.resolve(&Canvas::default(), 6.0);
        assert_eq!((r.width, r.height, r.fps), (1080, 1920, 60));
        assert_eq!(r.format, ExportFormat::Mp4);
        assert!(r.seamless_loop);
        assert_eq!(r.frame_count(), 360);
        assert_eq!(r.max_duration, Some(140.0));
    }

    #[test]
    fn no_preset_falls_back_to_canvas() {
        let r = ExportTarget::default().resolve(&Canvas::default(), 2.0);
        assert_eq!((r.width, r.height, r.fps), (1920, 1080, 30));
        assert_eq!(r.frame_count(), 60);
        assert_eq!(r.frame_time(30), 1.0);
    }

    #[test]
    fn x_aspect_ratios() {
        let ratio = |p: ExportPreset| p.spec().width as f64 / p.spec().height as f64;
        assert!((ratio(ExportPreset::XLandscape) - 16.0 / 9.0).abs() < 1e-9);
        assert_eq!(ratio(ExportPreset::XSquare), 1.0);
        assert!((ratio(ExportPreset::XPortrait) - 9.0 / 16.0).abs() < 1e-9);
        assert_eq!(ExportPreset::XGif.spec().format, ExportFormat::Gif);
    }

    #[test]
    fn slide_preset_names() {
        let p: ExportPreset = serde_json::from_str(r#""slide_16x9""#).unwrap();
        assert_eq!(p, ExportPreset::Slide16x9);
        assert_eq!(
            serde_json::to_string(&ExportPreset::Slide4x3).unwrap(),
            r#""slide_4x3""#
        );
    }

    #[test]
    fn stills_are_single_frame() {
        let t: ExportTarget = serde_json::from_str(r#"{"preset":"slide_still"}"#).unwrap();
        assert_eq!(t.resolve(&Canvas::default(), 5.0).frame_count(), 1);
    }
}
