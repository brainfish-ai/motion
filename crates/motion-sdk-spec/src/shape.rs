//! Flat 2D vector shapes for motion graphics: rectangles (optionally
//! rounded), circles, ellipses, polygons and Bézier outlines, filled or
//! stroked, in the node's XY plane facing +Z (like `plane`).
//!
//! Give exactly one of `rect`, `circle`, `ellipse`, `polygon`, `bezier`,
//! `line`:
//!
//! ```json
//! {"shape": {"rect": [4, 2], "radius": 0.3}}
//! {"shape": {"circle": 1, "stroke": 0.08}}
//! {"shape": {"polygon": [[0, 1], [1, -1], [-1, -1]]}}
//! {"shape": {"bezier": [[0,0], [1,1], [2,1], [3,0]], "stroke": 0.05}}
//! {"shape": {"line": [[0,0], [1,0.4], [2,0.2]], "stroke": 0.12, "smooth": true,
//!            "taper": [0.2, 0.5], "pressure": [0.6, 1.2, 0.8], "wobble": 0.3}}
//! ```
//!
//! Brush strokes: `taper` narrows a stroke to a point at its ends,
//! `pressure` varies its width along the length and `wobble` wavers it
//! like a hand-held brush. Brush strokes (and every `line`) map U along
//! their length and V across, so a `bristle(...)` texture streaks along
//! them; other shapes' UVs span the bounding box.
//!
//! A shape is filled unless `stroke` is set; for fill plus stroke use two
//! nodes (the stroke as a child with `layer: 1`). UVs span the shape's
//! bounding box (u right, v down), so gradient and image maps fit it.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// A 2D vector shape (see the module docs).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Shape {
    /// Rectangle `[width, height]`, centred on the node.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rect: Option<[f32; 2]>,
    /// Circle radius, centred on the node.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub circle: Option<f32>,
    /// Ellipse `[width, height]`, centred on the node.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ellipse: Option<[f32; 2]>,
    /// Closed polygon through these `[x, y]` points (any simple polygon,
    /// convex or not).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub polygon: Option<Vec<[f32; 2]>>,
    /// Cubic Bézier chain `[p0, c0, c1, p1, c2, c3, p2, ...]` (3k+1 points).
    /// Filled shapes close back to `p0`; strokes stay open unless `closed`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bezier: Option<Vec<[f32; 2]>>,
    /// Open polyline through these `[x, y]` points, drawn as a `stroke`
    /// (an ink or brush line; `smooth` rounds it into a curve).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line: Option<Vec<[f32; 2]>>,
    /// Round a `polygon` or `line` into a smooth curve through its points
    /// (Catmull-Rom), so a few points draw a flowing outline.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub smooth: bool,
    /// Corner radius for `rect` and `polygon` corners.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub radius: f32,
    /// Draw only the outline, this wide (world units), centred on the edge.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<f32>,
    /// Close an open `bezier` stroke back to its start.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub closed: bool,
    /// Draw only this part of the outline, as fractions of its length
    /// `[start, end]` (stroke draw-on effects; fills ignore it).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub trim: Option<[f32; 2]>,
    /// Brush taper: narrow the stroke to a point over these fractions of
    /// its length at `[start, end]`, e.g. `[0.15, 0.4]`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub taper: Option<[f32; 2]>,
    /// Brush pressure: width multipliers spread evenly from start to end
    /// and blended smoothly, e.g. `[0.5, 1.3, 0.8]`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pressure: Vec<f32>,
    /// Hand wobble: waver the stroke width by up to this fraction (0..1).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub wobble: f32,
    /// Seed for `wobble`: the same seed draws the same stroke.
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub seed: u32,
}

fn is_zero_u32(v: &u32) -> bool {
    *v == 0
}

fn is_zero(v: &f32) -> bool {
    *v == 0.0
}

impl Shape {
    /// How many of the outline kinds are set (valid shapes have one).
    pub fn kinds(&self) -> usize {
        self.rect.is_some() as usize
            + self.circle.is_some() as usize
            + self.ellipse.is_some() as usize
            + self.polygon.is_some() as usize
            + self.bezier.is_some() as usize
            + self.line.is_some() as usize
    }

    /// A brush stroke: width varies along it and U runs along its length.
    pub fn is_brush(&self) -> bool {
        self.line.is_some()
            || self.taper.is_some()
            || !self.pressure.is_empty()
            || self.wobble > 0.0
    }
}
