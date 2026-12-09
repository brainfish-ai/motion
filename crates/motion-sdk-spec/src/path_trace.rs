//! Progressive path tracing configuration (native-only feature).

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Progressive path tracing for high-quality offline rendering with physically
/// accurate global illumination. Renders with a compute path tracer that
/// traces light rays through the scene, accumulating samples for realism.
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

impl Default for PathTrace {
    fn default() -> Self {
        Self {
            samples: Self::default_samples(),
            max_bounces: Self::default_max_bounces(),
            denoise: Self::default_denoise(),
        }
    }
}
