//! wasm-bindgen glue: the [`Engine`] JavaScript drives once per frame.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use motion_sdk_render::text::{font_file, ALL_FONTS};
use motion_sdk_render::{Gpu, Output, RenderOptions, Renderer};
use motion_sdk_spec::{ChangeSet, Dirty, Font, Report, SceneStream};
use wasm_bindgen::prelude::*;
use web_sys::HtmlCanvasElement;

use crate::input::{Interaction, MAX_RECORDS, RECORD_LEN};
use crate::messages::apply_batch;
use crate::overrides::{apply_records, MAX_OVERRIDES, OVERRIDE_LEN};

/// Bit of [`Engine::frame`]'s result: some mapped texture is not loaded
/// (see [`Engine::missing_textures`]). Font slots use the low bits.
pub const TEXTURES_MISSING: u32 = 1 << 30;
/// Bit of [`Engine::frame`]'s result: some glTF model is not loaded (see
/// [`Engine::missing_models`]).
pub const MODELS_MISSING: u32 = 1 << 29;
/// Bit of [`Engine::frame`]'s result while splat files wait for loading
/// (splat bundles only).
#[cfg(feature = "splat")]
pub const SPLATS_MISSING: u32 = 1 << 28;
/// Bit of [`Engine::frame`]'s result while BVH mocap files wait for loading
/// (controlnet bundles only).
#[cfg(feature = "controlnet")]
pub const BVHS_MISSING: u32 = 1 << 27;

/// Floats in the shared stats array (see [`Engine::stats_ptr`]).
const STATS_LEN: usize = 9;

#[wasm_bindgen(start)]
fn start() {
    std::panic::set_hook(Box::new(|info| {
        web_sys::console::error_1(&format!("motion-sdk: {info}").into());
    }));
}

fn report_error(report: &Report) -> JsError {
    let lines: Vec<String> = report.issues.iter().map(|i| i.to_string()).collect();
    JsError::new(&lines.join("\n"))
}

fn parse_scene(json: &str) -> Result<SceneStream, JsError> {
    let value: serde_json::Value =
        serde_json::from_str(json).map_err(|e| JsError::new(&format!("scene is not JSON: {e}")))?;
    SceneStream::from_value(&value).map_err(|r| report_error(&r))
}

/// Validate scene JSON (see [`crate::validate_json`]); authoring bundles only,
/// so the lean player does not grow.
#[cfg(feature = "authoring")]
#[wasm_bindgen]
pub fn validate(scene: &str, final_doc: bool) -> String {
    crate::validate_json(scene, final_doc)
}

/// A scene rendering into one canvas.
#[wasm_bindgen]
pub struct Engine {
    /// Kept alive for the surface's lifetime.
    _instance: wgpu::Instance,
    renderer: Renderer,
    surface: wgpu::Surface<'static>,
    config: wgpu::SurfaceConfiguration,
    view_format: wgpu::TextureFormat,
    stream: SceneStream,
    interaction: Interaction,
    input: Vec<f32>,
    overrides: Vec<f32>,
    stats: [f32; STATS_LEN],
    rejected: u32,
    last_error: String,
    surface_warned: bool,
    /// First uncaptured GPU error or device loss.
    gpu_error: Arc<Mutex<String>>,
    /// Set by the device-lost callback; GPU work stops and the loader
    /// recreates the engine (falling back to WebGL2).
    lost: Arc<AtomicBool>,
}

#[wasm_bindgen]
impl Engine {
    /// Create an engine for `canvas` showing `scene` (JSON text). Uses the
    /// backend this bundle was built for (WebGPU, or WebGL2 in the fallback).
    pub async fn create(canvas: HtmlCanvasElement, scene: String) -> Result<Engine, JsError> {
        let stream = parse_scene(&scene)?;
        let mut desc = wgpu::InstanceDescriptor::new_without_display_handle();
        desc.backends = if cfg!(feature = "webgpu") {
            wgpu::Backends::BROWSER_WEBGPU
        } else {
            wgpu::Backends::GL
        };
        let instance = wgpu::Instance::new(desc);
        let (width, height) = (canvas.width().max(1), canvas.height().max(1));
        let surface = instance
            .create_surface(wgpu::SurfaceTarget::Canvas(canvas))
            .map_err(|e| JsError::new(&format!("cannot use the canvas: {e}")))?;
        let gpu = Gpu::request(&instance, Some(&surface))
            .await
            .map_err(|e| JsError::new(&e.to_string()))?;
        let gpu_error = Arc::new(Mutex::new(String::new()));
        let record = {
            let gpu_error = gpu_error.clone();
            move |msg: String| {
                web_sys::console::error_1(&format!("motion-sdk: {msg}").into());
                if let Ok(mut e) = gpu_error.lock() {
                    if e.is_empty() {
                        *e = msg;
                    }
                }
            }
        };
        let lost = Arc::new(AtomicBool::new(false));
        let on_error = record.clone();
        gpu.device
            .on_uncaptured_error(Arc::new(move |e| on_error(format!("GPU error: {e}"))));
        let lost_flag = lost.clone();
        gpu.device.set_device_lost_callback(move |reason, msg| {
            lost_flag.store(true, Ordering::Relaxed);
            record(format!("GPU device lost ({reason:?}): {msg}"));
        });
        let caps = surface.get_capabilities(&gpu.adapter);
        let format = caps
            .formats
            .iter()
            .copied()
            .find(|f| f.is_srgb())
            .or_else(|| caps.formats.first().copied())
            .ok_or_else(|| JsError::new("the canvas supports no texture format"))?;
        let view_format = format.add_srgb_suffix();
        let alpha_mode = if caps
            .alpha_modes
            .contains(&wgpu::CompositeAlphaMode::PreMultiplied)
        {
            wgpu::CompositeAlphaMode::PreMultiplied
        } else {
            caps.alpha_modes[0]
        };
        let config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format,
            width,
            height,
            present_mode: wgpu::PresentMode::Fifo,
            desired_maximum_frame_latency: 2,
            alpha_mode,
            color_space: wgpu::SurfaceColorSpace::Auto,
            view_formats: if view_format == format {
                vec![]
            } else {
                vec![view_format]
            },
        };
        surface.configure(&gpu.device, &config);
        let renderer = Renderer::with_gpu(gpu, stream.scene(), Output::View(view_format));
        Ok(Engine {
            _instance: instance,
            renderer,
            surface,
            config,
            view_format,
            stream,
            interaction: Interaction::default(),
            input: vec![0.0; MAX_RECORDS * RECORD_LEN],
            overrides: vec![0.0; MAX_OVERRIDES * OVERRIDE_LEN],
            stats: [0.0; STATS_LEN],
            rejected: 0,
            last_error: String::new(),
            surface_warned: false,
            gpu_error,
            lost,
        })
    }

    /// Replace the scene, keeping the device.
    pub fn load(&mut self, scene: &str) -> Result<(), JsError> {
        self.stream = parse_scene(scene)?;
        let all = ChangeSet {
            dirty: Dirty::ALL,
            ..Default::default()
        };
        self.renderer.sync(self.stream.scene(), &all);
        self.interaction.reset();
        Ok(())
    }

    /// Render one frame at `t` seconds into a `width` x `height` canvas
    /// (device pixels), after applying the first `inputs` records of the
    /// shared input buffer and the optional NDJSON `messages` batch.
    ///
    /// Returns a bit mask of fonts the scene needs but that are not loaded
    /// (see [`Engine::font_file`] / [`Engine::load_font`]), plus
    /// [`TEXTURES_MISSING`] while mapped textures wait for
    /// [`Engine::load_texture`]; usually 0.
    pub fn frame(
        &mut self,
        t: f64,
        width: u32,
        height: u32,
        inputs: u32,
        messages: Option<String>,
    ) -> u32 {
        let lost = self.lost.load(Ordering::Relaxed);
        if let Some(batch) = messages {
            // After device loss keep the document current (the loader moves
            // it to a new engine) but touch no GPU resources.
            let out = apply_batch(
                &batch,
                &mut self.stream,
                &mut self.renderer,
                t,
                |stream, changes, r| {
                    if !lost {
                        r.sync(stream.scene(), changes);
                    }
                },
            );
            if out.dirty.contains(Dirty::STRUCTURE) {
                self.interaction.reset();
            }
            self.rejected += out.rejected;
            if !out.error.is_empty() {
                self.last_error = out.error;
            }
        }
        if lost {
            self.stats[8] = 1.0;
            return 0;
        }
        let n = (inputs as usize).min(MAX_RECORDS) * RECORD_LEN;
        self.interaction
            .handle(&mut self.renderer, &self.input[..n], t);

        let (width, height) = (width.max(1), height.max(1));
        if width != self.config.width || height != self.config.height {
            self.config.width = width;
            self.config.height = height;
            self.surface
                .configure(&self.renderer.gpu().device, &self.config);
        }
        let stats = self.renderer.prepare(t, RenderOptions::new(width, height));
        let texture = match self.surface.get_current_texture() {
            wgpu::CurrentSurfaceTexture::Success(t)
            | wgpu::CurrentSurfaceTexture::Suboptimal(t) => t,
            other => {
                if !self.surface_warned {
                    self.surface_warned = true;
                    web_sys::console::warn_1(
                        &format!(
                            "motion-sdk: skipped a frame, canvas texture unavailable: {other:?}"
                        )
                        .into(),
                    );
                }
                if matches!(
                    other,
                    wgpu::CurrentSurfaceTexture::Outdated | wgpu::CurrentSurfaceTexture::Lost
                ) {
                    self.surface
                        .configure(&self.renderer.gpu().device, &self.config);
                }
                return self.missing_mask();
            }
        };
        let view = texture.texture.create_view(&wgpu::TextureViewDescriptor {
            format: Some(self.view_format),
            ..Default::default()
        });
        let commands = self.renderer.encode_to_view(&view);
        let queue = &self.renderer.gpu().queue;
        queue.submit(Some(commands));
        queue.present(texture);
        self.stats = [
            stats.draw_calls as f32,
            stats.instances as f32,
            stats.culled as f32,
            stats.particles as f32,
            stats.text_nodes as f32,
            self.stream.revision() as f32,
            self.rejected as f32,
            f32::from(u8::from(self.interaction.is_hovering())),
            0.0,
        ];
        self.missing_mask()
    }

    /// Pointer to the shared input buffer (`Float32Array` over wasm memory,
    /// [`Engine::input_capacity`] records of `[kind, a, b]`).
    pub fn input_ptr(&mut self) -> *mut f32 {
        self.input.as_mut_ptr()
    }

    /// Index of node `id` (after prefab and repeat expansion, e.g. `"car.3"`)
    /// for override records, or -1. Indices change when the scene's
    /// structure changes.
    pub fn node_index(&self, id: &str) -> i32 {
        self.renderer
            .evaluator()
            .graph()
            .index_of(id)
            .map_or(-1, |i| i as i32)
    }

    /// Pointer to the shared override buffer (`Float32Array` over wasm
    /// memory, [`Engine::override_capacity`] records of
    /// `[node, px, py, pz, rx, ry, rz, sx, sy, sz]`).
    pub fn override_ptr(&mut self) -> *mut f32 {
        self.overrides.as_mut_ptr()
    }

    /// Override buffer capacity in records.
    pub fn override_capacity(&self) -> u32 {
        MAX_OVERRIDES as u32
    }

    /// Apply the first `count` override records. Overrides persist until
    /// cleared (NaN `px`) or the scene's structure changes.
    pub fn apply_overrides(&mut self, count: u32) -> u32 {
        let n = (count as usize).min(MAX_OVERRIDES) * OVERRIDE_LEN;
        apply_records(
            &self.overrides[..n],
            self.renderer.evaluator_mut().overrides_mut(),
        )
    }

    /// Place the camera directly, replacing the scene camera, moves and shots.
    #[allow(clippy::too_many_arguments)]
    pub fn set_camera(&mut self, px: f32, py: f32, pz: f32, tx: f32, ty: f32, tz: f32, fov: f32) {
        self.renderer
            .evaluator_mut()
            .overrides_mut()
            .set_camera(Some(motion_sdk_core::CameraOverride {
                position: glam::Vec3::new(px, py, pz),
                target: glam::Vec3::new(tx, ty, tz),
                fov,
            }));
    }

    /// Render the next frames from one XR eye: `view` is the eye's
    /// world-to-view matrix (`XRView.transform.inverse.matrix`) and
    /// `projection` its `XRView.projectionMatrix` (column-major, WebGL's -1..1
    /// depth; converted here). Empty slices return to the scene camera.
    #[cfg(feature = "xr")]
    pub fn set_view(&mut self, view: &[f32], projection: &[f32]) {
        self.renderer
            .set_view(crate::xr::eye_matrices(view, projection));
    }

    /// Return the camera to the scene's.
    pub fn clear_camera(&mut self) {
        self.renderer
            .evaluator_mut()
            .overrides_mut()
            .set_camera(None);
    }

    /// Clear every transform override and the camera override.
    pub fn clear_overrides(&mut self) {
        self.renderer.evaluator_mut().overrides_mut().clear();
    }

    /// Set a morph target (shape key) weight on node `node`'s glTF model
    /// by target name or index (`"0"`) for this and later frames; NaN
    /// clears it, and an empty `target` clears all of the node's. Wins over
    /// `model.morph` and clips, never touches the document, and is cleared
    /// when the scene's structure changes. Authoring builds (the lean player
    /// has no models).
    #[cfg(feature = "authoring")]
    pub fn set_morph_weight(&mut self, node: u32, target: &str, weight: f32) {
        if target.is_empty() {
            self.renderer.clear_morph_weights(Some(node));
        } else {
            self.renderer
                .set_morph_weight(node, target, (!weight.is_nan()).then_some(weight));
        }
    }

    /// Input buffer capacity in records.
    pub fn input_capacity(&self) -> u32 {
        MAX_RECORDS as u32
    }

    /// Pointer to the stats array: draw calls, instances, culled, particles,
    /// text nodes, scene revision, rejected patches, hovering (0/1), device
    /// lost (0/1).
    pub fn stats_ptr(&self) -> *const f32 {
        self.stats.as_ptr()
    }

    fn missing_mask(&self) -> u32 {
        let textures = if self.renderer.has_missing_textures() {
            TEXTURES_MISSING
        } else {
            0
        };
        let models = if self.renderer.missing_models().is_empty() {
            0
        } else {
            MODELS_MISSING
        };
        #[cfg(feature = "splat")]
        let splats = if self.renderer.missing_splats().is_empty() {
            0
        } else {
            SPLATS_MISSING
        };
        #[cfg(not(feature = "splat"))]
        let splats = 0;
        #[cfg(feature = "controlnet")]
        let bvhs = if self.renderer.missing_bvhs().is_empty() {
            0
        } else {
            BVHS_MISSING
        };
        #[cfg(not(feature = "controlnet"))]
        let bvhs = 0;
        self.renderer.missing_fonts() | textures | models | splats | bvhs
    }

    /// Models to load, one `src` per line: the loader fetches each and calls
    /// [`Engine::load_model`].
    pub fn missing_models(&self) -> String {
        let mut out = String::new();
        for src in self.renderer.missing_models() {
            out.push_str(src);
            out.push('\n');
        }
        out
    }

    /// Load a model's `.glb` (or self-contained `.gltf`) bytes for `src`.
    pub fn load_model(&mut self, src: &str, bytes: &[u8]) -> Result<(), JsError> {
        self.renderer
            .load_model(self.stream.scene(), src, bytes)
            .map_err(|e| JsError::new(&e.to_string()))
    }

    /// Splat files to load, one `src` per line: the loader fetches each and
    /// calls [`Engine::load_splat`].
    #[cfg(feature = "splat")]
    pub fn missing_splats(&self) -> String {
        let mut out = String::new();
        for src in self.renderer.missing_splats() {
            out.push_str(src);
            out.push('\n');
        }
        out
    }

    /// Load a `.ply` or `.splat` file's bytes for `src`.
    #[cfg(feature = "splat")]
    pub fn load_splat(&mut self, src: &str, bytes: &[u8]) -> Result<(), JsError> {
        self.renderer
            .load_splat(self.stream.scene(), src, bytes)
            .map_err(|e| JsError::new(&e.to_string()))
    }

    /// Select the ControlNet presentation view: `"off"`, `"quad"`, `"clay"`,
    /// `"depth"`, `"normal"`, or `"pose"`.
    #[cfg(feature = "controlnet")]
    pub fn set_controlnet_view(&mut self, mode: &str) -> Result<(), JsError> {
        let view = motion_sdk_render::controlnet::ControlNetView::parse(mode)
            .ok_or_else(|| JsError::new(&format!("unknown controlnet view {mode:?}")))?;
        self.renderer.set_controlnet_view(view);
        Ok(())
    }

    /// Select the studio clay cyclorama mood: `"studio"`, `"void"`,
    /// `"rembrandt"`, `"noir"`, or `"overhead"`.
    #[cfg(feature = "controlnet")]
    pub fn set_controlnet_mood(&mut self, mood: &str) -> Result<(), JsError> {
        let m = motion_sdk_render::controlnet::ClayMood::parse(mood)
            .ok_or_else(|| JsError::new(&format!("unknown controlnet mood {mood:?}")))?;
        self.renderer.set_controlnet_mood(m);
        Ok(())
    }

    /// BVH mocap files to load, one `src` per line: the loader fetches each
    /// UTF-8 `.bvh` file and calls [`Engine::load_bvh`].
    #[cfg(feature = "controlnet")]
    pub fn missing_bvhs(&self) -> String {
        let mut out = String::new();
        for src in self.renderer.missing_bvhs() {
            out.push_str(src);
            out.push('\n');
        }
        out
    }

    /// Parse and register a `.bvh` mocap clip for `src`.
    #[cfg(feature = "controlnet")]
    pub fn load_bvh(&mut self, src: &str, text: &str) -> Result<(), JsError> {
        self.renderer
            .load_bvh(self.stream.scene(), src, text)
            .map_err(|e| JsError::new(&e.to_string()))
    }

    /// Textures to load, one `name\tsrc` per line: the loader fetches and
    /// decodes each `src` and calls [`Engine::load_texture`].
    pub fn missing_textures(&self) -> String {
        let mut out = String::new();
        for (name, src) in self.renderer.missing_textures() {
            out.push_str(&name);
            out.push('\t');
            out.push_str(src.trim());
            out.push('\n');
        }
        out
    }

    /// Edge in pixels the loader should resize texture `name` to (1024
    /// unless it asks for a larger `size`).
    pub fn texture_edge(&self, name: &str) -> u32 {
        self.renderer.texture_edge(name)
    }

    /// Load decoded, non-premultiplied RGBA8 pixels for texture `name`,
    /// resized to [`Engine::texture_edge`] square.
    pub fn load_texture(
        &mut self,
        name: &str,
        width: u32,
        height: u32,
        data: Vec<u8>,
    ) -> Result<(), JsError> {
        let image = motion_sdk_render::Image {
            width,
            height,
            data,
        };
        self.renderer
            .load_texture(self.stream.scene(), name, &image)
            .map_err(|e| JsError::new(&e.to_string()))
    }

    /// Number of fonts slots (for [`Engine::font_file`]).
    pub fn font_count() -> u32 {
        ALL_FONTS.len() as u32
    }

    /// File name of the font in `slot` (bit `slot` of the missing mask).
    pub fn font_file(slot: u32) -> String {
        ALL_FONTS
            .get(slot as usize)
            .map_or("", |f| font_file(*f))
            .to_owned()
    }

    /// Load the font for `slot` from its file bytes and re-lay out text.
    pub fn load_font(&mut self, slot: u32, data: Vec<u8>) -> Result<(), JsError> {
        let font: Font = *ALL_FONTS
            .get(slot as usize)
            .ok_or_else(|| JsError::new("no such font slot"))?;
        self.renderer
            .load_font(self.stream.scene(), font, data)
            .map_err(|e| JsError::new(&e.to_string()))
    }

    /// Adapter description, e.g. `"WebGPU: <driver>"` or `"WebGL2: <renderer>"`.
    pub fn backend(&self) -> String {
        let info = self.renderer.gpu().adapter.get_info();
        let api = match info.backend {
            wgpu::Backend::BrowserWebGpu => "WebGPU",
            wgpu::Backend::Gl => "WebGL2",
            _ => "GPU",
        };
        let name = [&info.name, &info.driver, &info.driver_info]
            .into_iter()
            .find(|s| !s.is_empty())
            .map_or(String::new(), |s| format!(": {s}"));
        format!("{api}{name}")
    }

    /// Current state of every state machine, `"name:state"` comma-separated.
    pub fn machine_states(&self) -> String {
        self.renderer
            .evaluator()
            .machines()
            .iter()
            .map(|m| format!("{}:{}", m.name, m.current_state()))
            .collect::<Vec<_>>()
            .join(",")
    }

    /// The current scene document (JSON), including every committed patch.
    pub fn document(&self) -> String {
        // `Value`'s `Display` would also link serde_json's pretty printer.
        serde_json::to_string(self.stream.document()).unwrap_or_default()
    }

    /// Committed patch count since the scene was loaded.
    pub fn revision(&self) -> u32 {
        self.stream.revision() as u32
    }

    /// The first uncaptured GPU error or device loss (empty if none).
    pub fn gpu_error(&self) -> String {
        self.gpu_error.lock().map(|e| e.clone()).unwrap_or_default()
    }

    /// The most recent rejected message's issues (empty if none).
    pub fn last_error(&self) -> String {
        self.last_error.clone()
    }
}
