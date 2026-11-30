//! Camera.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::Vec3;

/// The scene camera.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Camera {
    pub projection: Projection,
    /// Camera position in world units.
    pub position: Vec3,
    /// Point the camera looks at.
    pub target: Vec3,
    /// Vertical field of view in degrees (perspective only).
    #[schemars(range(min = 1.0, max = 179.0))]
    pub fov: f32,
    /// Visible height in world units (orthographic only).
    #[schemars(range(min = 0.001))]
    pub ortho_height: f32,
    #[schemars(range(min = 0.0001))]
    pub near: f32,
    pub far: f32,
}

impl Default for Camera {
    fn default() -> Self {
        Self {
            projection: Projection::Perspective,
            position: [0.0, 0.0, 6.0],
            target: [0.0, 0.0, 0.0],
            fov: 40.0,
            ortho_height: 5.0,
            near: 0.1,
            far: 200.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Projection {
    Perspective,
    Orthographic,
}
