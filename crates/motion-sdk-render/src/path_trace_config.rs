//! Progressive path tracing configuration and high-level entry points (native-only).

use std::str::FromStr;

use motion_sdk_core::Evaluator;
use motion_sdk_spec::Scene;

use crate::denoise::DenoiserBackend;
use crate::gpu::Gpu;
use crate::image::Image;
use crate::path_trace_film::{render_cpu, FilmPathTracer, FilmRenderOptions, FilmToneMapping};
use crate::path_trace_grade::FilmGrade;
use crate::path_trace_scene::extract_film_scene;

/// Compute device selection for offline path tracing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum PathTraceDevice {
    /// Try the GPU compute path tracer first and fall back to the CPU tracer
    /// cleanly when no suitable `wgpu` adapter is available.
    #[default]
    Auto,
    /// Require a GPU compute adapter and return an error if none is available.
    Gpu,
    /// Always run the deterministic multi-threaded CPU path tracer.
    Cpu,
}

impl std::fmt::Display for PathTraceDevice {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Auto => "auto",
            Self::Gpu => "gpu",
            Self::Cpu => "cpu",
        })
    }
}

impl FromStr for PathTraceDevice {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "auto" => Ok(Self::Auto),
            "gpu" => Ok(Self::Gpu),
            "cpu" => Ok(Self::Cpu),
            other => Err(format!(
                "unknown path trace device '{other}' (expected auto, gpu, or cpu)"
            )),
        }
    }
}

/// Progressive path tracing configuration for high-quality offline rendering
/// with global illumination, refraction, thin-lens depth of field, volumetric
/// fog scattering, and AOV-guided denoising.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PathTraceConfig {
    /// Samples per pixel accumulated before the frame is complete.
    pub samples: u32,
    /// Maximum light bounces per ray (higher values yield richer indirect light).
    pub max_bounces: u32,
    /// Denoise the accumulated HDR result using albedo and normal AOV guides.
    pub denoise: bool,
    /// Preferred denoiser backend (`auto` tries OIDN if installed, then A-Trous).
    pub denoiser: DenoiserBackend,
    /// Compute device selection (`auto`, `gpu`, or `cpu`).
    pub device: PathTraceDevice,
    /// Physical thin-lens aperture radius in scene units (0 = pinhole).
    pub aperture: f32,
    /// Focus distance in scene units (`None` focuses on the camera target).
    pub focus_distance: Option<f32>,
    /// Enable volumetric height-fog scattering and light shafts.
    pub volumetrics: bool,
    /// Optional fog density override.
    pub fog_density: Option<f32>,
    /// Exposure offset in EV stops.
    pub exposure: f32,
    /// Filmic tone mapping curve (`agx`, `aces`, or `neutral`).
    pub tone_mapping: FilmToneMapping,
    /// Indirect radiance firefly clamp (0 disables clamping).
    pub clamp: f32,
    /// Deterministic RNG seed.
    pub seed: u32,
    /// Post-tone-mapping film look grade (bloom, halation, split toning, grain).
    pub grade: FilmGrade,
}

impl Default for PathTraceConfig {
    fn default() -> Self {
        Self {
            samples: 256,
            max_bounces: 8,
            denoise: true,
            denoiser: DenoiserBackend::Auto,
            device: PathTraceDevice::Auto,
            aperture: 0.0,
            focus_distance: None,
            volumetrics: true,
            fog_density: None,
            exposure: 0.0,
            tone_mapping: FilmToneMapping::Agx,
            clamp: 10.0,
            seed: 1,
            grade: FilmGrade::default(),
        }
    }
}

impl PathTraceConfig {
    /// Build [`FilmRenderOptions`] matching this configuration.
    pub fn film_options(&self) -> FilmRenderOptions {
        let batch_size = if self.samples <= 16 { 2 } else { 4 };
        FilmRenderOptions {
            samples: self.samples.max(1),
            max_bounces: self.max_bounces.max(1),
            denoise: self.denoise,
            denoiser: self.denoiser,
            aperture: self.aperture.max(0.0),
            focus_distance: self.focus_distance,
            volumetrics: self.volumetrics,
            fog_density: self.fog_density,
            exposure: self.exposure,
            tone_mapping: self.tone_mapping,
            clamp: self.clamp.max(0.0),
            seed: self.seed,
            batch_size,
            grade: self.grade,
        }
    }
}

/// Render `scene` at time `t` using the cross-platform film path tracer,
/// selecting GPU or CPU according to `cfg.device`.
pub fn render_scene(
    scene: &Scene,
    t: f32,
    width: u32,
    height: u32,
    cfg: &PathTraceConfig,
) -> Result<Image, String> {
    let gpu = match cfg.device {
        PathTraceDevice::Cpu => None,
        PathTraceDevice::Gpu => Some(Gpu::shared().map_err(|e| e.to_string())?),
        PathTraceDevice::Auto => Gpu::shared().ok(),
    };
    render_scene_with_gpu(scene, t, width, height, cfg, gpu.as_ref())
}

/// Render `scene` at time `t` with an explicit optional [`Gpu`] handle.
pub fn render_scene_with_gpu(
    scene: &Scene,
    t: f32,
    width: u32,
    height: u32,
    cfg: &PathTraceConfig,
    gpu: Option<&Gpu>,
) -> Result<Image, String> {
    let mut eval = Evaluator::new(scene);
    let state = eval.evaluate(t as f64);

    let mut film_scene = extract_film_scene(
        &eval,
        &state,
        scene,
        width,
        height,
        cfg.aperture,
        cfg.focus_distance,
        cfg.volumetrics,
        cfg.fog_density,
    );
    film_scene.time = t;
    let opts = cfg.film_options();

    let data = match (cfg.device, gpu) {
        (PathTraceDevice::Cpu, _) | (PathTraceDevice::Auto, None) => {
            render_cpu(&film_scene, width, height, &opts)?
        }
        (PathTraceDevice::Gpu, None) => {
            return Err("no suitable GPU adapter found for path tracing".into());
        }
        (PathTraceDevice::Gpu | PathTraceDevice::Auto, Some(g)) => {
            let pt = FilmPathTracer::new(g, width, height, &film_scene);
            pt.render_rgba8(g, &film_scene, &opts)?
        }
    };

    Ok(Image {
        width,
        height,
        data,
    })
}
