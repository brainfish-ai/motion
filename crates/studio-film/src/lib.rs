//! Film export: path traces one frame of a compiled Motion Studio scene with the Motion SDK,
//! on the GPU or on every CPU core, then denoises and tone maps it to PNG.

mod scene;

use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};

use motion_sdk_render::denoise::{self, AovBuffers, DenoiseConfig};
use motion_sdk_render::path_trace_film::{FilmPathTracer, FilmRenderOptions, render_aovs_cpu};
use motion_sdk_render::path_trace_grade::{FilmGrade, tone_map_and_grade};
use motion_sdk_render::path_trace_scene::FilmScene;
use motion_sdk_render::{DenoiserBackend, FilmToneMapping, Gpu, Image, wgpu};
use serde::Deserialize;

pub const MAX_SAMPLES: u32 = 4096;
pub const MAX_BOUNCES: u32 = 32;
const MAX_EDGE: u32 = 4096;
/// Samples traced between progress reports and cancel checks.
const GPU_CHUNK: u32 = 16;
const CPU_CHUNK: u32 = 2;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Device {
    /// A hardware GPU when there is one, otherwise the CPU.
    #[default]
    Auto,
    Gpu,
    Cpu,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Denoiser {
    /// Intel Open Image Denoise when `oidnDenoise` is installed, otherwise A-Trous.
    #[default]
    Auto,
    Atrous,
    Off,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ToneMapping {
    #[default]
    Agx,
    Aces,
    Neutral,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub samples: u32,
    pub bounces: u32,
    pub denoiser: Denoiser,
    pub device: Device,
    /// Lens radius in scene units; 0 keeps everything sharp.
    pub aperture: f32,
    /// `None` focuses on the camera target.
    pub focus_distance: Option<f32>,
    /// Fog density; `None` renders clear air.
    pub fog_density: Option<f32>,
    /// Total exposure in stops.
    pub exposure: f32,
    pub tone_mapping: ToneMapping,
    /// Apply the cinema look grade (bloom, halation, split toning, vignette, grain).
    #[serde(default = "default_grade")]
    pub grade: bool,
}

fn default_grade() -> bool {
    true
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            samples: 128,
            bounces: 8,
            denoiser: Denoiser::Auto,
            device: Device::Auto,
            aperture: 0.0,
            focus_distance: None,
            fog_density: None,
            exposure: 0.0,
            tone_mapping: ToneMapping::Agx,
            grade: true,
        }
    }
}

#[derive(Debug, Clone)]
pub struct Frame<'a> {
    /// A compiled scene in the Motion SDK's JSON format.
    pub scene: &'a str,
    /// Seconds on the scene timeline.
    pub time: f64,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone)]
pub struct Rendered {
    pub png: Vec<u8>,
    /// What traced the frame: "CPU", or "GPU" with the adapter's name.
    pub device: String,
    /// The denoiser that ran: "oidn", "atrous" or "none".
    pub denoiser: String,
}

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("Export cancelled")]
    Cancelled,
    #[error("Film export cannot read this scene: {0}")]
    Scene(String),
    #[error("No GPU is available for path tracing: {0}")]
    NoGpu(String),
    #[error("The GPU could not path trace this scene. Choose the CPU device.")]
    Gpu,
    #[error("Could not denoise the image: {0}")]
    Denoise(String),
}

/// Path traces `frame`, calling `progress(done, total)` in samples. Setting `cancel` stops
/// the render at the next progress step.
pub fn render(
    frame: &Frame,
    settings: &Settings,
    cancel: &AtomicBool,
    mut progress: impl FnMut(u32, u32),
) -> Result<Rendered, Error> {
    let width = frame.width.clamp(1, MAX_EDGE);
    let height = frame.height.clamp(1, MAX_EDGE);
    let lens = scene::Lens {
        aperture: settings.aperture.max(0.0),
        focus_distance: settings.focus_distance,
        fog_density: settings.fog_density.filter(|d| *d > 0.0),
        time: frame.time as f32,
    };
    let film = scene::build(frame.scene, frame.time, width, height, &lens).map_err(Error::Scene)?;
    let options = FilmRenderOptions {
        samples: settings.samples.clamp(1, MAX_SAMPLES),
        max_bounces: settings.bounces.clamp(1, MAX_BOUNCES),
        batch_size: 2,
        ..FilmRenderOptions::default()
    };

    let gpu = adapter(settings.device)?;
    let traced = gpu.as_ref().map(|gpu| {
        // The SDK panics when a scene exceeds the adapter's limits.
        catch_unwind(AssertUnwindSafe(|| {
            let tracer = FilmPathTracer::new(gpu, width, height, &film);
            accumulate(&options, GPU_CHUNK, cancel, &mut progress, |chunk| {
                tracer.render_aovs(gpu, &film, chunk)
            })
        }))
    });
    let (mut aovs, device) = match traced {
        Some(Ok(aovs)) => {
            let name = gpu.map(|g| g.adapter.get_info().name).unwrap_or_default();
            (aovs?, format!("GPU ({name})"))
        }
        Some(Err(_)) if settings.device == Device::Gpu => return Err(Error::Gpu),
        _ => (
            trace_cpu(&film, width, height, &options, cancel, &mut progress)?,
            "CPU".to_string(),
        ),
    };

    let denoiser = match settings.denoiser {
        Denoiser::Auto => Some(DenoiserBackend::Auto),
        Denoiser::Atrous => Some(DenoiserBackend::Atrous),
        Denoiser::Off => None,
    };
    let mut used = "none".to_string();
    if let Some(backend) = denoiser {
        let config = DenoiseConfig {
            backend,
            use_variance: !aovs.variance.is_empty(),
            ..DenoiseConfig::default()
        };
        let (beauty, ran) = denoise::denoise(&aovs, &config).map_err(Error::Denoise)?;
        aovs.beauty = beauty;
        used = format!("{ran:?}").to_lowercase();
    }

    let tone = match settings.tone_mapping {
        ToneMapping::Agx => FilmToneMapping::Agx,
        ToneMapping::Aces => FilmToneMapping::Aces,
        ToneMapping::Neutral => FilmToneMapping::Neutral,
    };
    let grade = if settings.grade {
        FilmGrade::cinema()
    } else {
        FilmGrade::default()
    };
    let image = Image {
        width,
        height,
        data: tone_map_and_grade(&aovs, settings.exposure, tone, &grade),
    };
    Ok(Rendered {
        png: image.encode_png(),
        device,
        denoiser: used,
    })
}

/// The GPU to trace on, or `None` for the CPU.
fn adapter(device: Device) -> Result<Option<Gpu>, Error> {
    match device {
        Device::Cpu => Ok(None),
        // A software adapter is slower than tracing on the CPU directly.
        Device::Auto => Ok(shared_gpu()
            .ok()
            .filter(|g| g.adapter.get_info().device_type != wgpu::DeviceType::Cpu)),
        Device::Gpu => shared_gpu().map(Some).map_err(Error::NoGpu),
    }
}

/// The SDK's adapter with a device of its own. The SDK's device keeps WebGL2's 256 MB
/// buffer cap, which the triangles of a scene with a few hundred parts outgrow.
fn shared_gpu() -> Result<Gpu, String> {
    static GPU: OnceLock<Result<Gpu, String>> = OnceLock::new();
    GPU.get_or_init(|| {
        let adapter = Gpu::shared().map_err(|e| e.to_string())?.adapter;
        let descriptor = wgpu::DeviceDescriptor {
            label: Some("motion-studio film"),
            required_limits: adapter.limits(),
            ..Default::default()
        };
        let (device, queue) =
            pollster::block_on(adapter.request_device(&descriptor)).map_err(|e| e.to_string())?;
        Ok(Gpu {
            adapter,
            device,
            queue,
        })
    })
    .clone()
}

fn trace_cpu(
    film: &FilmScene,
    width: u32,
    height: u32,
    options: &FilmRenderOptions,
    cancel: &AtomicBool,
    progress: &mut impl FnMut(u32, u32),
) -> Result<AovBuffers, Error> {
    accumulate(options, CPU_CHUNK, cancel, progress, |chunk| {
        render_aovs_cpu(film, width, height, chunk)
    })
}

/// Averages chunks of samples, each with its own seed, so a long frame can report progress
/// and be cancelled.
fn accumulate(
    options: &FilmRenderOptions,
    chunk: u32,
    cancel: &AtomicBool,
    progress: &mut impl FnMut(u32, u32),
    mut trace: impl FnMut(&FilmRenderOptions) -> AovBuffers,
) -> Result<AovBuffers, Error> {
    let total = options.samples;
    let mut sum: Option<AovBuffers> = None;
    let mut done = 0;
    progress(done, total);
    while done < total {
        if cancel.load(Ordering::Relaxed) {
            return Err(Error::Cancelled);
        }
        let samples = chunk.min(total - done);
        let mut traced = trace(&FilmRenderOptions {
            samples,
            seed: options.seed + done / chunk,
            ..options.clone()
        });
        let weight = samples as f32 / total as f32;
        for buffer in [&mut traced.beauty, &mut traced.albedo, &mut traced.normal] {
            for pixel in buffer.iter_mut() {
                *pixel = pixel.map(|c| c * weight);
            }
        }
        for pixel in traced.depth.iter_mut() {
            *pixel *= weight;
        }
        for pixel in traced.variance.iter_mut() {
            *pixel *= weight;
        }
        match &mut sum {
            None => sum = Some(traced),
            Some(sum) => {
                add(&mut sum.beauty, &traced.beauty);
                add(&mut sum.albedo, &traced.albedo);
                add(&mut sum.normal, &traced.normal);
                add_scalar(&mut sum.depth, &traced.depth);
                add_scalar(&mut sum.variance, &traced.variance);
            }
        }
        done += samples;
        progress(done, total);
    }
    if cancel.load(Ordering::Relaxed) {
        return Err(Error::Cancelled);
    }
    Ok(sum.expect("at least one sample was traced"))
}

fn add(into: &mut [[f32; 3]], from: &[[f32; 3]]) {
    for (into, from) in into.iter_mut().zip(from) {
        for (a, b) in into.iter_mut().zip(from) {
            *a += b;
        }
    }
}

fn add_scalar(into: &mut [f32], from: &[f32]) {
    for (into, from) in into.iter_mut().zip(from) {
        *into += *from;
    }
}
