//! Progressive path tracing configuration (native-only).

/// Progressive path tracing for high-quality offline rendering with physically
/// accurate global illumination. Renders with a compute path tracer that
/// traces light rays through the scene, accumulating samples for realism.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PathTraceConfig {
    /// Samples per pixel accumulated before the frame is complete.
    pub samples: u32,
    /// Maximum light bounces per ray (higher = more realistic indirect light).
    pub max_bounces: u32,
    /// Denoise the accumulated result (reduces noise at lower sample counts).
    pub denoise: bool,
}

impl Default for PathTraceConfig {
    fn default() -> Self {
        Self {
            samples: 256,
            max_bounces: 8,
            denoise: false,
        }
    }
}
