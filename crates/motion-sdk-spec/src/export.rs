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
    /// Margins kept clear of platform UI (defaults to the preset's).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub safe_area: Option<SafeArea>,
    /// Average subframes for motion blur (off by default).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motion_blur: Option<MotionBlur>,
    /// Native-only export extensions (path tracing, etc.)
    #[serde(flatten, default, skip_serializing_if = "NativeExportExt::is_empty")]
    pub native: NativeExportExt,
}

/// Native-only export features (completely absent from wasm builds).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct NativeExportExt {
    /// Progressive path tracing for physically accurate global illumination
    /// (native/CLI only; slower but realistic reflections, refractions, DOF).
    #[cfg(feature = "path-trace")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path_trace: Option<PathTrace>,
}

impl NativeExportExt {
    fn is_empty(&self) -> bool {
        #[cfg(feature = "path-trace")]
        {
            self.path_trace.is_none()
        }
        #[cfg(not(feature = "path-trace"))]
        {
            true
        }
    }
}

/// Tuned output presets. Each fixes size, fps, format, loop default, the
/// platform's duration limit and the safe area kept clear of platform UI.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ExportPreset {
    /// X/Twitter 16:9 video, 1920x1080 MP4.
    #[serde(rename = "x_16x9")]
    X16x9,
    /// X/Twitter 1:1 video, 1080x1080 MP4.
    #[serde(rename = "x_1x1")]
    X1x1,
    /// X/Twitter 9:16 vertical video, 1080x1920 MP4.
    #[serde(rename = "x_9x16")]
    X9x16,
    /// Same as `x_16x9` (older name).
    XLandscape,
    /// Same as `x_1x1` (older name).
    XSquare,
    /// Same as `x_9x16` (older name).
    XPortrait,
    /// Looping 1:1 GIF tuned for size, 480x480 @ 15fps (X takes GIFs up to
    /// 15 MB).
    XGif,
    /// X link-card / post image, 1600x900 PNG.
    XImage,
    /// LinkedIn feed video, 1:1 1080x1080 MP4 (fills the mobile feed).
    Linkedin,
    /// Instagram Reel, 9:16 1080x1920 MP4; keeps clear of the caption and
    /// action-button overlays.
    InstagramReel,
    /// TikTok, 9:16 1080x1920 MP4; keeps clear of the caption and side-bar
    /// overlays.
    Tiktok,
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

impl ExportPreset {
    /// Every preset, in schema order.
    pub const ALL: [ExportPreset; 15] = [
        ExportPreset::X16x9,
        ExportPreset::X1x1,
        ExportPreset::X9x16,
        ExportPreset::XLandscape,
        ExportPreset::XSquare,
        ExportPreset::XPortrait,
        ExportPreset::XGif,
        ExportPreset::XImage,
        ExportPreset::Linkedin,
        ExportPreset::InstagramReel,
        ExportPreset::Tiktok,
        ExportPreset::Slide16x9,
        ExportPreset::Slide4x3,
        ExportPreset::SlideStill,
        ExportPreset::WebEmbed,
    ];

    /// The current name for an older alias (`x_landscape` is `x_16x9`).
    pub fn canonical(self) -> ExportPreset {
        match self {
            ExportPreset::XLandscape => ExportPreset::X16x9,
            ExportPreset::XSquare => ExportPreset::X1x1,
            ExportPreset::XPortrait => ExportPreset::X9x16,
            p => p,
        }
    }

    /// The JSON name.
    pub fn name(self) -> &'static str {
        match self {
            ExportPreset::X16x9 => "x_16x9",
            ExportPreset::X1x1 => "x_1x1",
            ExportPreset::X9x16 => "x_9x16",
            ExportPreset::XLandscape => "x_landscape",
            ExportPreset::XSquare => "x_square",
            ExportPreset::XPortrait => "x_portrait",
            ExportPreset::XGif => "x_gif",
            ExportPreset::XImage => "x_image",
            ExportPreset::Linkedin => "linkedin",
            ExportPreset::InstagramReel => "instagram_reel",
            ExportPreset::Tiktok => "tiktok",
            ExportPreset::Slide16x9 => "slide_16x9",
            ExportPreset::Slide4x3 => "slide_4x3",
            ExportPreset::SlideStill => "slide_still",
            ExportPreset::WebEmbed => "web_embed",
        }
    }

    /// Look a preset up by its JSON name (older names included).
    pub fn from_name(name: &str) -> Option<ExportPreset> {
        Self::ALL.into_iter().find(|p| p.name() == name)
    }
}

/// Fractions of the frame (0..0.5) kept clear on each side, e.g. of a
/// platform's overlaid buttons and captions. Burned-in captions stay inside.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SafeArea {
    #[schemars(range(min = 0.0, max = 0.5))]
    pub top: f32,
    #[schemars(range(min = 0.0, max = 0.5))]
    pub right: f32,
    #[schemars(range(min = 0.0, max = 0.5))]
    pub bottom: f32,
    #[schemars(range(min = 0.0, max = 0.5))]
    pub left: f32,
}

impl SafeArea {
    pub const fn new(top: f32, right: f32, bottom: f32, left: f32) -> Self {
        Self {
            top,
            right,
            bottom,
            left,
        }
    }

    /// The same margin on every side.
    pub const fn uniform(m: f32) -> Self {
        Self::new(m, m, m, m)
    }

    /// Pixel rectangle `[x0, y0, x1, y1]` inside a `width` x `height` frame.
    pub fn rect(&self, width: u32, height: u32) -> [f32; 4] {
        let (w, h) = (width as f32, height as f32);
        [
            self.left * w,
            self.top * h,
            w - self.right * w,
            h - self.bottom * h,
        ]
    }
}

impl Default for SafeArea {
    fn default() -> Self {
        Self::uniform(0.05)
    }
}

/// Motion blur by averaging subframes across the shutter interval.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MotionBlur {
    /// Subframes rendered and averaged per output frame.
    #[serde(default = "MotionBlur::default_samples")]
    #[schemars(range(min = 2, max = 64))]
    pub samples: u32,
    /// Fraction of the frame interval the shutter is open (0.5 = 180°).
    #[serde(default = "MotionBlur::default_shutter")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub shutter: f64,
}

impl MotionBlur {
    fn default_samples() -> u32 {
        8
    }
    fn default_shutter() -> f64 {
        0.5
    }

    /// Offsets in seconds (from the frame time, all `>= 0`) of the subframes
    /// for a frame lasting `1 / fps`, centered in their shutter slices.
    pub fn offsets(&self, fps: u32) -> impl Iterator<Item = f64> {
        let n = self.samples.max(1);
        let open = self.shutter.clamp(0.0, 1.0) / fps as f64;
        (0..n).map(move |i| open * (i as f64 + 0.5) / n as f64)
    }
}

impl Default for MotionBlur {
    fn default() -> Self {
        Self {
            samples: Self::default_samples(),
            shutter: Self::default_shutter(),
        }
    }
}

/// Progressive path tracing for high-quality offline rendering with physically
/// accurate global illumination. Renders with a compute path tracer that
/// traces light rays through the scene, accumulating samples for realism.
#[cfg(feature = "path-trace")]
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PathTrace {
    /// Samples per pixel accumulated before the frame is complete.
    #[serde(default = "PathTrace::default_samples")]
    #[schemars(range(min = 1, max = 8192))]
    pub samples: u32,
    /// Maximum light bounces per ray (higher = more realistic indirect light).
    #[serde(default = "PathTrace::default_max_bounces")]
    #[schemars(range(min = 1, max = 32))]
    pub max_bounces: u32,
    /// Denoise the accumulated result (reduces noise at lower sample counts).
    #[serde(default = "PathTrace::default_denoise")]
    pub denoise: bool,
}

#[cfg(feature = "path-trace")]
impl PathTrace {
    fn default_samples() -> u32 {
        256
    }
    fn default_max_bounces() -> u32 {
        8
    }
    fn default_denoise() -> bool {
        false
    }
}

#[cfg(feature = "path-trace")]
impl Default for PathTrace {
    fn default() -> Self {
        Self {
            samples: Self::default_samples(),
            max_bounces: Self::default_max_bounces(),
            denoise: Self::default_denoise(),
        }
    }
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
    /// Area clear of the platform's overlaid UI.
    pub safe_area: SafeArea,
}

impl ExportPreset {
    pub fn spec(self) -> PresetSpec {
        let p = |width, height, fps, format, seamless_loop, max_duration, safe_area| PresetSpec {
            width,
            height,
            fps,
            format,
            seamless_loop,
            max_duration,
            safe_area,
        };
        use ExportFormat::*;
        // Feed players overlay a thin control bar at the bottom; vertical
        // short-form players overlay captions, the handle and an action bar.
        let feed = SafeArea::new(0.05, 0.05, 0.1, 0.05);
        let title = SafeArea::uniform(0.05);
        match self.canonical() {
            ExportPreset::X16x9 => p(1920, 1080, 30, Mp4, true, Some(140.0), feed),
            ExportPreset::X1x1 => p(1080, 1080, 30, Mp4, true, Some(140.0), feed),
            ExportPreset::X9x16 => p(1080, 1920, 30, Mp4, true, Some(140.0), feed),
            ExportPreset::XGif => p(480, 480, 15, Gif, true, Some(15.0), title),
            ExportPreset::XImage => p(1600, 900, 30, Png, false, None, title),
            ExportPreset::Linkedin => p(1080, 1080, 30, Mp4, true, Some(600.0), feed),
            ExportPreset::InstagramReel => p(
                1080,
                1920,
                30,
                Mp4,
                true,
                Some(180.0),
                SafeArea::new(0.13, 0.1, 0.22, 0.06),
            ),
            ExportPreset::Tiktok => p(
                1080,
                1920,
                30,
                Mp4,
                true,
                Some(600.0),
                SafeArea::new(0.08, 0.12, 0.2, 0.06),
            ),
            ExportPreset::Slide16x9 => p(1920, 1080, 30, Mp4, true, None, title),
            ExportPreset::Slide4x3 => p(1440, 1080, 30, Mp4, true, None, title),
            ExportPreset::SlideStill => p(1920, 1080, 30, Png, false, None, title),
            ExportPreset::WebEmbed => p(1920, 1080, 60, Html, false, None, SafeArea::uniform(0.0)),
            ExportPreset::XLandscape | ExportPreset::XSquare | ExportPreset::XPortrait => {
                unreachable!("canonical() maps older names")
            }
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
    pub safe_area: SafeArea,
    pub motion_blur: Option<MotionBlur>,
    pub native: NativeExportExt,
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

    /// Times of the subframes averaged into frame `i` (just the frame time
    /// without motion blur).
    pub fn subframe_times(&self, i: u64) -> Vec<f64> {
        let t = self.frame_time(i);
        match self.motion_blur {
            Some(mb) => mb.offsets(self.fps).map(|o| t + o).collect(),
            None => vec![t],
        }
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
            safe_area: self
                .safe_area
                .or(preset.map(|p| p.safe_area))
                .unwrap_or_default(),
            motion_blur: self.motion_blur,
            native: self.native.clone(),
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
    fn older_x_names_match_the_new_ones() {
        for (old, new) in [
            ("x_landscape", "x_16x9"),
            ("x_square", "x_1x1"),
            ("x_portrait", "x_9x16"),
        ] {
            let a: ExportPreset = serde_json::from_str(&format!("\"{old}\"")).unwrap();
            let b: ExportPreset = serde_json::from_str(&format!("\"{new}\"")).unwrap();
            assert_eq!(a.canonical(), b);
            assert_eq!(a.spec(), b.spec());
            assert_eq!(ExportPreset::from_name(old), Some(a));
        }
    }

    #[test]
    fn preset_names_round_trip() {
        for p in ExportPreset::ALL {
            let json = serde_json::to_string(&p).unwrap();
            assert_eq!(json, format!("\"{}\"", p.name()));
            assert_eq!(serde_json::from_str::<ExportPreset>(&json).unwrap(), p);
            let s = p.spec();
            assert!(s.width % 2 == 0 && s.height % 2 == 0, "{p:?}");
            let a = s.safe_area;
            assert!(a.left + a.right < 0.5 && a.top + a.bottom < 0.5, "{p:?}");
        }
    }

    #[test]
    fn short_form_vertical_presets() {
        for p in [ExportPreset::InstagramReel, ExportPreset::Tiktok] {
            let s = p.spec();
            assert_eq!(
                (s.width, s.height, s.format),
                (1080, 1920, ExportFormat::Mp4)
            );
            assert!(s.safe_area.bottom > 0.15, "captions clear the overlay");
        }
        assert_eq!(ExportPreset::Linkedin.spec().width, 1080);
    }

    #[test]
    fn safe_area_override_and_rect() {
        let t: ExportTarget = serde_json::from_str(
            r#"{"preset":"tiktok","safe_area":{"top":0.1,"right":0.1,"bottom":0.1,"left":0.1}}"#,
        )
        .unwrap();
        let r = t.resolve(&Canvas::default(), 3.0);
        assert_eq!(r.safe_area.rect(1000, 500), [100.0, 50.0, 900.0, 450.0]);
    }

    #[test]
    fn motion_blur_subframes() {
        let t: ExportTarget =
            serde_json::from_str(r#"{"fps":10,"motion_blur":{"samples":4}}"#).unwrap();
        let r = t.resolve(&Canvas::default(), 1.0);
        let times = r.subframe_times(2);
        assert_eq!(times.len(), 4);
        // 180° shutter: 4 slices across the first half of a 0.1 s frame.
        let want = [0.20625, 0.21875, 0.23125, 0.24375];
        for (a, b) in times.iter().zip(want) {
            assert!((a - b).abs() < 1e-12, "{times:?}");
        }
        assert_eq!(
            ExportTarget::default()
                .resolve(&Canvas::default(), 1.0)
                .subframe_times(3),
            vec![0.1]
        );
    }

    #[test]
    fn stills_are_single_frame() {
        let t: ExportTarget = serde_json::from_str(r#"{"preset":"slide_still"}"#).unwrap();
        assert_eq!(t.resolve(&Canvas::default(), 5.0).frame_count(), 1);
    }
}
