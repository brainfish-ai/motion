//! GPU device setup (headless natively, canvas surfaces in the browser).

use std::fmt;

/// Errors from the renderer.
#[derive(Debug)]
pub enum RenderError {
    /// No GPU adapter (not even a software one such as lavapipe/llvmpipe).
    NoAdapter(String),
    Device(String),
    Readback(String),
    Font(String),
    Texture(String),
    Model(String),
    #[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
    PathTrace(String),
    #[cfg(feature = "splat")]
    Splat(String),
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
            RenderError::Font(e) => write!(f, "invalid font: {e}"),
            RenderError::Texture(e) => write!(f, "texture: {e}"),
            RenderError::Model(e) => write!(f, "model: {e}"),
            #[cfg(feature = "splat")]
            RenderError::Splat(e) => write!(f, "splats: {e}"),
            #[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
            RenderError::PathTrace(e) => write!(f, "path trace: {e}"),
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
/// renderer does also works in the browser fallback. Cloning shares the same
/// device.
#[derive(Clone)]
pub struct Gpu {
    pub adapter: wgpu::Adapter,
    pub device: wgpu::Device,
    pub queue: wgpu::Queue,
}

impl Gpu {
    /// Create a headless device. Honors `WGPU_BACKEND` / `WGPU_ADAPTER_NAME`;
    /// falls back to a software adapter when no hardware one exists.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn new() -> Result<Self, RenderError> {
        let mut desc = wgpu::InstanceDescriptor::new_without_display_handle_from_env();
        // Debug builds name every Vulkan object through VK_EXT_debug_utils,
        // which races inside the Vulkan loader when several instances live
        // in one process (parallel tests segfault on Mesa lavapipe). Opt back
        // in with WGPU_DEBUG=1.
        if std::env::var_os("WGPU_DEBUG").is_none() {
            desc.flags.remove(wgpu::InstanceFlags::DEBUG);
        }
        // Creating devices on several threads at once races inside the
        // Vulkan loader (a segfault in vkGetDeviceProcAddr during
        // vkCreateDevice on Mesa lavapipe), so one thread at a time.
        static CREATING: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _one_at_a_time = CREATING.lock().unwrap_or_else(|e| e.into_inner());
        let instance = wgpu::Instance::new(desc);
        pollster::block_on(Self::request(&instance, None))
    }

    /// One headless device for the whole process, created on first use and
    /// shared by every caller (clones are cheap handles).
    ///
    /// For test suites and tools that make many renderers: Mesa lavapipe
    /// sometimes segfaults when several Vulkan instances are created and
    /// torn down on parallel threads, and one device avoids that. It is
    /// never dropped.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn shared() -> Result<Self, RenderError> {
        static SHARED: std::sync::OnceLock<Result<Gpu, RenderError>> = std::sync::OnceLock::new();
        match SHARED.get_or_init(Self::new) {
            Ok(gpu) => Ok(gpu.clone()),
            Err(RenderError::NoAdapter(e)) => Err(RenderError::NoAdapter(e.clone())),
            Err(e) => Err(RenderError::Device(e.to_string())),
        }
    }

    /// Request an adapter (hardware first, then a software fallback) and a
    /// device with WebGL2-compatible limits. `surface`, when given, must be
    /// presentable by the adapter (needed for WebGL2, where the surface owns
    /// the GL context).
    pub async fn request(
        instance: &wgpu::Instance,
        surface: Option<&wgpu::Surface<'_>>,
    ) -> Result<Self, RenderError> {
        let options = |fallback| wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            force_fallback_adapter: fallback,
            compatible_surface: surface,
            ..Default::default()
        };
        let adapter = match instance.request_adapter(&options(false)).await {
            Ok(a) => a,
            Err(e) => instance
                .request_adapter(&options(true))
                .await
                .map_err(|e2| RenderError::NoAdapter(format!("{e}; fallback: {e2}")))?,
        };
        // Native path tracing needs compute-capable storage buffer/texture limits
        #[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
        let limits = {
            let adapter_limits = adapter.limits();
            // Save compute limits before adapter_limits is moved
            let max_storage_buffers = adapter_limits.max_storage_buffers_per_shader_stage;
            let max_storage_size = adapter_limits.max_storage_buffer_binding_size;
            let max_storage_textures = adapter_limits.max_storage_textures_per_shader_stage;
            let max_wg_x = adapter_limits.max_compute_workgroup_size_x;
            let max_wg_y = adapter_limits.max_compute_workgroup_size_y;
            let max_wg_z = adapter_limits.max_compute_workgroup_size_z;
            let max_wg_inv = adapter_limits.max_compute_invocations_per_workgroup;
            let max_wg_dim = adapter_limits.max_compute_workgroups_per_dimension;
            let mut base =
                wgpu::Limits::downlevel_webgl2_defaults().using_resolution(adapter_limits);
            // Request adapter's compute limits for path tracing
            base.max_storage_buffers_per_shader_stage = max_storage_buffers;
            base.max_storage_buffer_binding_size = max_storage_size;
            base.max_storage_textures_per_shader_stage = max_storage_textures;
            base.max_compute_workgroup_size_x = max_wg_x;
            base.max_compute_workgroup_size_y = max_wg_y;
            base.max_compute_workgroup_size_z = max_wg_z;
            base.max_compute_invocations_per_workgroup = max_wg_inv;
            base.max_compute_workgroups_per_dimension = max_wg_dim;
            base
        };

        #[cfg(not(all(not(target_arch = "wasm32"), feature = "path-trace")))]
        #[allow(unused_mut)]
        let mut limits =
            wgpu::Limits::downlevel_webgl2_defaults().using_resolution(adapter.limits());
        // Skinning on the GPU needs storage buffers and compute; without
        // them (WebGL2) models are posed on the CPU.
        #[cfg(all(feature = "gpu-skin", not(feature = "path-trace")))]
        if adapter
            .get_downlevel_capabilities()
            .flags
            .contains(wgpu::DownlevelFlags::COMPUTE_SHADERS)
        {
            let a = adapter.limits();
            limits.max_storage_buffers_per_shader_stage = a.max_storage_buffers_per_shader_stage;
            limits.max_storage_buffer_binding_size = a.max_storage_buffer_binding_size;
            limits.max_compute_workgroup_size_x = a.max_compute_workgroup_size_x;
            limits.max_compute_workgroup_size_y = a.max_compute_workgroup_size_y;
            limits.max_compute_workgroup_size_z = a.max_compute_workgroup_size_z;
            limits.max_compute_invocations_per_workgroup = a.max_compute_invocations_per_workgroup;
            limits.max_compute_workgroups_per_dimension = a.max_compute_workgroups_per_dimension;
        }

        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor {
                label: Some("motion-sdk"),
                required_limits: limits,
                memory_hints: wgpu::MemoryHints::Performance,
                ..Default::default()
            })
            .await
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
