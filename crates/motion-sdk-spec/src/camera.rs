//! Camera and cinematic camera-move presets.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{Easing, Vec3};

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
    /// Optional cinematic move layered on top of the base pose.
    #[serde(rename = "move", skip_serializing_if = "Option::is_none")]
    pub camera_move: Option<CameraMove>,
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
            camera_move: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Projection {
    Perspective,
    Orthographic,
}

/// A parametric camera move evaluated deterministically over time.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CameraMove {
    pub preset: CameraMovePreset,
    /// Start time in seconds.
    #[serde(default)]
    #[schemars(range(min = 0.0))]
    pub start: f64,
    /// Duration in seconds. Defaults to the timeline duration.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0))]
    pub duration: Option<f64>,
    /// Strength of the move (1 = tuned default). For `orbit` it is the number
    /// of full turns (rounded, at least 1) so loops stay seamless; for the
    /// other presets it scales distance/angle.
    #[serde(default = "one")]
    #[schemars(range(min = 0.0, max = 10.0))]
    pub amount: f32,
    #[serde(default = "default_move_easing")]
    pub easing: Easing,
}

fn one() -> f32 {
    1.0
}

fn default_move_easing() -> Easing {
    Easing::EaseInOutSine
}

/// Tuned cinematic camera moves.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum CameraMovePreset {
    /// Full 360 degree orbit around the target (seamless when looping).
    Orbit,
    /// Gentle partial orbit back and forth.
    Arc,
    /// Move toward the target.
    DollyIn,
    /// Move away from the target.
    DollyOut,
    /// Rise up while keeping the target framed.
    CraneUp,
    /// Dolly in while widening FOV (vertigo effect).
    DollyZoom,
    /// Subtle seeded handheld drift.
    HandheldDrift,
    /// Fast spin-in reveal that settles on the base pose.
    RevealSpin,
}
