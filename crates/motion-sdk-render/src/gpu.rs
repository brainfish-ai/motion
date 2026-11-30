//! Headless GPU device setup.

use std::fmt;

/// Errors from the renderer.
#[derive(Debug)]
pub enum RenderError {
    /// No GPU adapter (not even a software one such as lavapipe/llvmpipe).
    NoAdapter(String),
    Device(String),
    Readback(String),
    Io(std::io::Error),
}

impl fmt::Display for RenderError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            RenderError::NoAdapter(e) => write!(
                f,
                "no GPU adapter found ({e}); install a Vulkan/Metal/DX12 driver or a software one such as mesa lavapipe"
            ),
            RenderError::Device(e) => write!(f, "could not create GPU device: {e}"),
            RenderError::Readback(e) => write!(f, "could not read back the frame: {e}"),
            RenderError::Io(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for RenderError {}

impl From<std::io::Error> for RenderError {
    fn from(e: std::io::Error) -> Self {
        RenderError::Io(e)
    }
}

/// A device and queue with WebGL2-compatible limits, so everything the native
/// renderer does also works in the browser fallback.
pub struct Gpu {
    pub adapter: wgpu::Adapter,
    pub device: wgpu::Device,
    pub queue: wgpu::Queue,
}

impl Gpu {
    /// Create a headless device. Honors `WGPU_BACKEND` / `WGPU_ADAPTER_NAME`;
    /// falls back to a software adapter when no hardware one exists.
    pub fn new() -> Result<Self, RenderError> {
        let instance =
            wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle_from_env());
        let request = |fallback| {
            pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::HighPerformance,
                force_fallback_adapter: fallback,
                compatible_surface: None,
                ..Default::default()
            }))
        };
        let adapter = match request(false) {
            Ok(a) => a,
            Err(e) => request(true)
                .map_err(|e2| RenderError::NoAdapter(format!("{e}; fallback: {e2}")))?,
        };
        let limits = wgpu::Limits::downlevel_webgl2_defaults().using_resolution(adapter.limits());
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("motion-sdk"),
            required_limits: limits,
            memory_hints: wgpu::MemoryHints::Performance,
            ..Default::default()
        }))
        .map_err(|e| RenderError::Device(e.to_string()))?;
        Ok(Self {
            adapter,
            device,
            queue,
        })
    }

    /// Human-readable adapter description, e.g. `llvmpipe (Vulkan)`.
    pub fn describe(&self) -> String {
        let i = self.adapter.get_info();
        format!("{} ({:?}, {:?})", i.name, i.backend, i.device_type)
    }

    /// Best supported MSAA sample count `<= wanted` for HDR targets.
    ///
    /// Without `TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES` (not requested, so
    /// native output matches WebGPU in the browser) only 1 and 4 are valid.
    pub fn sample_count(&self, wanted: u8) -> u32 {
        let adapter_specific = self
            .device
            .features()
            .contains(wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES);
        let flags = self
            .adapter
            .get_texture_format_features(crate::HDR_FORMAT)
            .flags;
        [8u32, 4, 2]
            .into_iter()
            .filter(|&n| adapter_specific || n == 4)
            .find(|&n| n <= wanted as u32 && flags.sample_count_supported(n))
            .unwrap_or(1)
    }
}
