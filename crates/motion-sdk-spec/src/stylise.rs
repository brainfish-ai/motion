//! Screen-space stylise pass (`post.stylise`), light shafts (`post.rays`)
//! and the pixel-art pass (`post.pixel_art`): drawn-and-printed looks made
//! from the rendered frame, so simple flat art reads as inked, hatched and
//! printed on paper, or as low-resolution game art.

use crate::Color;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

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
        }
    }
}
