//! Flat 2D vector shapes for motion graphics: rectangles (optionally
//! rounded), circles, ellipses, polygons and Bézier outlines, filled or
//! stroked, in the node's XY plane facing +Z (like `plane`).
//!
//! Give exactly one of `rect`, `circle`, `ellipse`, `polygon`, `bezier`:
//!
//! ```json
//! {"shape": {"rect": [4, 2], "radius": 0.3}}
//! {"shape": {"circle": 1, "stroke": 0.08}}
//! {"shape": {"polygon": [[0, 1], [1, -1], [-1, -1]]}}
//! {"shape": {"bezier": [[0,0], [1,1], [2,1], [3,0]], "stroke": 0.05}}
//! ```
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
    }
}
