//! Screen-space stylise pass (`post.stylise`), light shafts (`post.rays`)
//! and the pixel-art pass (`post.pixel_art`): drawn-and-printed looks made
//! from the rendered frame, so simple flat art reads as inked, hatched and
//! printed on paper, or as low-resolution game art.

use crate::Color;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Edge source for `Stylise::ink` outlines.
#[cfg(feature = "print")]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum InkMode {
    /// Sobel edge detection on screen luminance (default, works without G-buffer).
    #[default]
    Luma,
    /// Depth + world-normal + object-ID discontinuity lines from the G-buffer.
    DepthNormal,
    /// Outer silhouettes only (depth + object-ID jumps).
    Silhouette,
    /// Interior surface creases only (world-normal discontinuities).
    Crease,
    /// Combine depth/normal/ID discontinuities with luminance detail lines.
    All,
}

/// Coordinate space for `Stylise::halftone` dot screening.
#[cfg(feature = "print")]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum HalftoneMode {
    /// Fixed 2D screen-space dot grid (default).
    #[default]
    Screen,
    /// Object-space triplanar dots anchored to moving 3D surfaces.
    Object,
    /// Light-aligned dots modulated by shading luminance and surface orientation.
    Light,
    /// Angled 4-plate CMYK rosette halftone screening.
    Cmyk,
}

/// Dithering pattern for `Stylise::dither`.
#[cfg(feature = "print")]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum DitherMode {
    /// Blue-ish white-noise speckle around posterize steps (default).
    #[default]
    Noise,
    /// Ordered 4x4 Bayer matrix dither preserving scene palette / posterize steps.
    Bayer4,
    /// Ordered 8x8 Bayer matrix dither preserving scene palette / posterize steps.
    Bayer8,
    /// Strictly 1-bit (two-colour) 4x4 Bayer dither mapped to `dither_ink` and `dither_paper`.
    OneBitBayer4,
    /// Strictly 1-bit (two-colour) 8x8 Bayer dither mapped to `dither_ink` and `dither_paper`.
    OneBitBayer8,
}

/// Two- or three-drum Risograph spot-colour separation with plate misregistration
/// and multiplicative ink overprint on textured paper.
#[cfg(feature = "print")]
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Riso {
    /// Paper stock base colour (e.g. warm cream `#faf5db`).
    pub paper: Color,
    /// Primary spot ink drum (e.g. cobalt `#3a5ed7`).
    pub ink_a: Color,
    /// Plate A misregistration offset in pixels at 1080p height.
    pub offset_a: [f32; 2],
    /// Secondary spot ink drum (e.g. fluorescent pink `#c43585`).
    pub ink_b: Color,
    /// Plate B misregistration offset in pixels at 1080p height.
    pub offset_b: [f32; 2],
    /// Optional third spot ink drum (e.g. yellow or black).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ink_c: Option<Color>,
    /// Plate C misregistration offset in pixels at 1080p height.
    pub offset_c: [f32; 2],
    /// Multiplicative overprint richness (0..2, default 1.0).
    #[schemars(range(min = 0.0, max = 2.0))]
    pub overprint: f32,
    /// Soy-ink stencil grain / tooth (0..1, default 0.35).
    #[schemars(range(min = 0.0, max = 1.0))]
    pub grain: f32,
}

#[cfg(feature = "print")]
impl Default for Riso {
    fn default() -> Self {
        Self {
            paper: Color::from_rgb8(0xfa, 0xf5, 0xdb),
            ink_a: Color::from_rgb8(0x3a, 0x5e, 0xd7),
            offset_a: [-1.5, 0.5],
            ink_b: Color::from_rgb8(0xc4, 0x35, 0x85),
            offset_b: [1.5, -1.0],
            ink_c: None,
            offset_c: [0.0, 1.5],
            overprint: 1.0,
            grain: 0.35,
        }
    }
}

#[cfg(feature = "print")]
fn is_default_ink_mode(v: &InkMode) -> bool {
    *v == InkMode::Luma
}
#[cfg(feature = "print")]
fn is_default_halftone_mode(v: &HalftoneMode) -> bool {
    *v == HalftoneMode::Screen
}
#[cfg(feature = "print")]
fn is_default_dither_mode(v: &DitherMode) -> bool {
    *v == DitherMode::Noise
}
#[cfg(feature = "print")]
fn is_default_depth_thr(v: &f32) -> bool {
    (*v - 0.06).abs() < 1e-6
}
#[cfg(feature = "print")]
fn is_default_normal_thr(v: &f32) -> bool {
    (*v - 0.35).abs() < 1e-6
}
#[cfg(feature = "print")]
fn is_default_crease(v: &f32) -> bool {
    (*v - 0.7).abs() < 1e-6
}
#[cfg(feature = "print")]
fn is_true(v: &bool) -> bool {
    *v
}
#[cfg(feature = "print")]
fn is_false(v: &bool) -> bool {
    !*v
}
#[cfg(feature = "print")]
fn is_zero_f32(v: &f32) -> bool {
    *v == 0.0
}
#[cfg(feature = "print")]
fn is_default_ht_angle(v: &f32) -> bool {
    (*v - 45.0).abs() < 1e-6
}
#[cfg(feature = "print")]
fn is_one_f32(v: &f32) -> bool {
    (*v - 1.0).abs() < 1e-6
}
#[cfg(feature = "print")]
fn default_dither_ink() -> Color {
    Color::from_rgb8(0x0c, 0x13, 0x1a)
}
#[cfg(feature = "print")]
fn default_dither_paper() -> Color {
    Color::from_rgb8(0xf4, 0xf1, 0xe6)
}
#[cfg(feature = "print")]
fn is_default_dither_ink(c: &Color) -> bool {
    *c == default_dither_ink()
}
#[cfg(feature = "print")]
fn is_default_dither_paper(c: &Color) -> bool {
    *c == default_dither_paper()
}

/// Hand-drawn look applied to the whole frame after tone mapping. Every
/// effect is off at 0, so set only the ones you want.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Stylise {
    /// Ink hatching in the shadows, 0..1: parallel strokes whose width
    /// grows as the image gets darker.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub hatch: f32,
    /// Spacing between hatch strokes in output pixels at 1080p height.
    #[schemars(range(min = 2.0, max = 64.0))]
    pub hatch_scale: f32,
    /// Stroke direction in degrees (0 = horizontal).
    pub hatch_angle: f32,
    /// Luminance (0..1) below which hatching starts.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub hatch_threshold: f32,
    /// Luminance below which a second, crossing set of strokes is added.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub cross_threshold: f32,
    /// How much hatching turns to follow the forms, 0..1: strokes bend to
    /// run along shapes' outlines and shading (like a pen following a
    /// cheek or a fold) instead of all lying at `hatch_angle`.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub hatch_follow: f32,
    /// Ink outlines found from edges in the frame, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub ink: f32,
    /// Outline width in pixels at 1080p height.
    #[schemars(range(min = 0.5, max = 8.0))]
    pub ink_width: f32,
    /// Ink color for strokes, outlines and halftone dots.
    pub ink_color: Color,
    /// Paper texture, 0..1: fibres and blotches that tint and break up flat
    /// fills.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub paper: f32,
    /// Paper texture size (1 = default).
    #[schemars(range(min = 0.1, max = 10.0))]
    pub paper_scale: f32,
    /// Halftone dots in the mid tones and shadows, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub halftone: f32,
    /// Dot grid spacing in pixels at 1080p height.
    #[schemars(range(min = 2.0, max = 64.0))]
    pub halftone_scale: f32,
    /// Reduce each channel to this many levels (0 = off, 2..16).
    #[schemars(range(min = 0, max = 16))]
    pub posterize: u32,
    /// Speckle the steps of `posterize` with noise, 0..1, so soft
    /// gradients (blush, glow) break up into grainy, printed-looking dots.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub dither: f32,
    /// Line boil: the frame wobbles by up to this many pixels (at 1080p
    /// height), re-drawn `boil_fps` times a second, like hand-drawn lines
    /// traced again on every drawing. 0 = off.
    #[schemars(range(min = 0.0, max = 16.0))]
    pub boil: f32,
    /// How often the boil (and the hatch and paper jitter) changes.
    #[schemars(range(min = 1.0, max = 60.0))]
    pub boil_fps: f32,
    /// Gradient map: luminance remapped from `[dark, light]`, mixed in by
    /// `ramp_amount`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ramp: Option<[Color; 2]>,
    /// How much of the gradient map to mix in, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub ramp_amount: f32,
    /// Edge source for `ink`: `luma` (default), `depth_normal`, `silhouette`,
    /// `crease`, or `all`.
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_default_ink_mode")]
    pub ink_mode: InkMode,
    /// Relative linear-depth jump threshold for silhouette ink lines (0.001..2).
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_default_depth_thr")]
    #[schemars(range(min = 0.001, max = 2.0))]
    pub ink_depth_threshold: f32,
    /// Normal dot-product discontinuity threshold for crease ink lines (0.05..2).
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_default_normal_thr")]
    #[schemars(range(min = 0.05, max = 2.0))]
    pub ink_normal_threshold: f32,
    /// Strength of interior crease lines relative to outer silhouettes (0..1).
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_default_crease")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub ink_crease: f32,
    /// Draw lines at object-ID boundaries when using G-buffer ink modes.
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_true")]
    pub ink_id: bool,
    /// Draw lines at material-ID boundaries (e.g. armour plate vs gold trim)
    /// when using G-buffer ink modes, independently of object-ID silhouettes.
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "is_false")]
    pub ink_material_id: bool,
    /// Minimum surface crease angle in degrees (`0..=180`, `0` = use
    /// `ink_normal_threshold`). Filters out smooth micro-bevels on dense
    /// meshes while keeping crisp structural creases.
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    #[schemars(range(min = 0.0, max = 180.0))]
    pub ink_crease_angle: f32,
    /// Variable nib pressure (0..1): thickens downward/shadow-facing edges
    /// and thins sunlit top edges like hand-inked animation cels.
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_zero_f32")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub ink_pressure: f32,
    /// Optional separate ink colour for interior creases (defaults to `ink_color`).
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ink_color_crease: Option<Color>,
    /// Coordinate space for `halftone`: `screen`, `object`, `light`, or `cmyk`.
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_default_halftone_mode")]
    pub halftone_mode: HalftoneMode,
    /// Halftone screen rotation angle in degrees (default 45).
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_default_ht_angle")]
    pub halftone_angle: f32,
    /// Optional dot colour for `halftone` (defaults to `ink_color`).
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub halftone_dot_color: Option<Color>,
    /// Optional paper tint beneath `halftone` dots.
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub halftone_paper_color: Option<Color>,
    /// Dithering pattern: `noise`, `bayer4`, `bayer8`, `one_bit_bayer4`, `one_bit_bayer8`.
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_default_dither_mode")]
    pub dither_mode: DitherMode,
    /// Dot/cell pitch in output pixels for Bayer/1-bit dithering (1..16).
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_one_f32")]
    #[schemars(range(min = 1.0, max = 16.0))]
    pub dither_scale: f32,
    /// Dark ink colour for 1-bit dithering (`one_bit_bayer4`, `one_bit_bayer8`).
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_default_dither_ink")]
    pub dither_ink: Color,
    /// Light paper colour for 1-bit dithering (`one_bit_bayer4`, `one_bit_bayer8`).
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_default_dither_paper")]
    pub dither_paper: Color,
    /// Luminance threshold bias for ordered dithering (-0.5..0.5).
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_zero_f32")]
    #[schemars(range(min = -0.5, max = 0.5))]
    pub dither_bias: f32,
    /// Risograph spot-colour ink separation with plate misregistration.
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub riso: Option<Riso>,
}

impl Default for Stylise {
    fn default() -> Self {
        Self {
            hatch: 0.0,
            hatch_scale: 7.0,
            hatch_angle: 35.0,
            hatch_threshold: 0.45,
            cross_threshold: 0.22,
            hatch_follow: 0.0,
            ink: 0.0,
            ink_width: 1.5,
            ink_color: Color::rgb(0.07, 0.045, 0.08),
            paper: 0.0,
            paper_scale: 1.0,
            halftone: 0.0,
            halftone_scale: 8.0,
            posterize: 0,
            dither: 0.0,
            boil: 0.0,
            boil_fps: 12.0,
            ramp: None,
            ramp_amount: 1.0,
            #[cfg(feature = "print")]
            ink_mode: InkMode::Luma,
            #[cfg(feature = "print")]
            ink_depth_threshold: 0.06,
            #[cfg(feature = "print")]
            ink_normal_threshold: 0.35,
            #[cfg(feature = "print")]
            ink_crease: 0.7,
            #[cfg(feature = "print")]
            ink_id: true,
            #[cfg(feature = "print")]
            ink_material_id: false,
            #[cfg(feature = "print")]
            ink_crease_angle: 0.0,
            #[cfg(feature = "print")]
            ink_pressure: 0.0,
            #[cfg(feature = "print")]
            ink_color_crease: None,
            #[cfg(feature = "print")]
            halftone_mode: HalftoneMode::Screen,
            #[cfg(feature = "print")]
            halftone_angle: 45.0,
            #[cfg(feature = "print")]
            halftone_dot_color: None,
            #[cfg(feature = "print")]
            halftone_paper_color: None,
            #[cfg(feature = "print")]
            dither_mode: DitherMode::Noise,
            #[cfg(feature = "print")]
            dither_scale: 1.0,
            #[cfg(feature = "print")]
            dither_ink: default_dither_ink(),
            #[cfg(feature = "print")]
            dither_paper: default_dither_paper(),
            #[cfg(feature = "print")]
            dither_bias: 0.0,
            #[cfg(feature = "print")]
            riso: None,
        }
    }
}

/// Light shafts (god rays) streaming from a point on screen through the
/// bright parts of the frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Rays {
    /// Light position on screen: `[0, 0]` top left, `[1, 1]` bottom right
    /// (may lie outside the frame).
    pub from: [f32; 2],
    /// Brightness of the shafts, 0..4.
    #[schemars(range(min = 0.0, max = 4.0))]
    pub strength: f32,
    /// How far the shafts reach, as a fraction of the way to the light.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub length: f32,
    /// Luminance above which pixels cast shafts.
    #[schemars(range(min = 0.0, max = 4.0))]
    pub threshold: f32,
    /// Tint of the shafts (white keeps the source colours).
    pub color: Color,
}

impl Default for Rays {
    fn default() -> Self {
        Self {
            from: [0.5, 0.3],
            strength: 1.0,
            length: 0.6,
            threshold: 0.7,
            color: Color::rgb(1.0, 1.0, 1.0),
        }
    }
}

/// Pixel-art look: the scene is drawn at a low resolution (`size` screen
/// pixels per art pixel) and every art pixel is drawn as a crisp square.
/// Colours can snap to a fixed palette (nearest in OKLab, the majority of
/// the samples in a pixel wins) or to `levels` steps per channel, with an
/// ordered 4x4 Bayer dither and an ink outline on silhouettes.
///
/// The low-resolution grid belongs to the frame, not the scene: moving the
/// camera changes what is in each pixel, never how big a pixel is.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct PixelArt {
    /// Frame pixels per art pixel (1..32). A 800x800 frame with `size` 4 is
    /// 200x200 art pixels. Pick a size that divides the frame so every art
    /// pixel is the same square.
    #[schemars(range(min = 1, max = 32))]
    pub size: u32,
    /// Samples per art pixel along each axis (1..3). 2 draws the scene at
    /// twice the art resolution and takes a 2x2 vote per pixel, which keeps
    /// thin shapes and edges clean; 1 is cheapest.
    #[schemars(range(min = 1, max = 3))]
    pub supersample: u32,
    /// Colours to snap to (2..32). Each sample takes its nearest colour in
    /// OKLab. Leave empty to keep the scene's colours (or use `levels`).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub palette: Vec<Color>,
    /// Without a palette: reduce each channel to this many steps (0 = off,
    /// 2..32).
    #[schemars(range(min = 0, max = 32))]
    pub levels: u32,
    /// Ordered dither between the two nearest colours, 0..1 (0 = off).
    /// Uses a 4x4 Bayer pattern fixed to the art grid.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub dither: f32,
    /// Majority vote: with `supersample` above 1, each sample snaps to its
    /// palette colour and the pixel takes the one most samples chose, so a
    /// border between two materials never turns into a third colour. Off
    /// averages the samples first. Dithering always averages.
    pub vote: bool,
    /// Ink outline on silhouettes, 0..1: a pixel at the edge of the drawn
    /// scene takes a darker version of its own colour. Needs a background
    /// that shows (sky, solid or gradient); frames filled edge to edge have
    /// no silhouettes.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub outline: f32,
    /// Internal depth-discontinuity contours (0..1): draws crisp 1-art-pixel
    /// lines along near-side depth jumps between overlapping 3D objects,
    /// matching isometric pixel-art dioramas.
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_zero_f32")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub depth_contour: f32,
    /// Relative linear-depth threshold for internal `depth_contour` lines.
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_default_depth_thr")]
    #[schemars(range(min = 0.001, max = 2.0))]
    pub depth_threshold: f32,
    /// Optional explicit ink colour for `depth_contour` (defaults to darkening
    /// the pixel's own colour).
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub contour_color: Option<Color>,
}

impl Default for PixelArt {
    fn default() -> Self {
        Self {
            size: 4,
            supersample: 2,
            palette: Vec::new(),
            levels: 0,
            dither: 0.0,
            vote: true,
            outline: 0.0,
            #[cfg(feature = "print")]
            depth_contour: 0.0,
            #[cfg(feature = "print")]
            depth_threshold: 0.06,
            #[cfg(feature = "print")]
            contour_color: None,
        }
    }
}
