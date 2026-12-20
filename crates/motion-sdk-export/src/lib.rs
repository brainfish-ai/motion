//! # motion-sdk-export
//!
//! Headless export of Motion SDK scenes to video, GIF and image sequences.
//!
//! Frames are stepped deterministically at the export fps (frame `i` is at
//! `start + i / fps`, never an accumulated clock), optionally motion blurred
//! by averaging subframes in linear light, and handed to a [`FrameSink`]
//! running on its own thread so encoding overlaps rendering.

pub mod audio;
pub mod captions;
pub mod controlnet;
mod error;
pub mod frames;
pub mod gif;
pub mod glb;
pub mod lipsync;
pub mod loop_check;
pub mod mp4;
pub mod phonemes;
pub mod png_seq;
pub mod storyboard;

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Instant;

pub use audio::AudioOutput;
pub use error::ExportError;
pub use frames::FrameRenderer;
pub use loop_check::LoopCheck;
use motion_sdk_render::{Image, Renderer};
use motion_sdk_spec::{ExportFormat, ExportTarget, Quality, ResolvedExport, Scene};

/// Receives finished frames in order, on the encoder thread.
pub trait FrameSink: Send {
    fn push(&mut self, frame: &Image) -> Result<(), ExportError>;
    /// Flush and close the output.
    fn finish(self: Box<Self>) -> Result<(), ExportError>;
}

/// Choices that are not part of the scene document.
#[derive(Debug, Clone, Default)]
pub struct ExportOptions {
    /// Override the number of seconds to export (e.g. a short CI preview).
    pub duration: Option<f64>,
    /// GIF dithering; the palette size follows the export quality unless set.
    pub gif_dither: gif::Dither,
    pub gif_colors: Option<u16>,
    /// H.264 encoder for MP4.
    pub encoder: mp4::VideoEncoder,
    /// Check the loop seam (defaults to on when the export is a seamless
    /// loop).
    pub verify_loop: Option<bool>,
    /// Directory the scene's audio `src` paths are relative to (default:
    /// the working directory).
    pub asset_dir: Option<PathBuf>,
    /// Path tracing config (native-only, ignored without path-trace feature).
    #[cfg(feature = "path-trace")]
    pub path_trace: Option<motion_sdk_render::PathTraceConfig>,
}

/// What an export produced and how long it took.
#[derive(Debug, Clone)]
pub struct ExportReport {
    pub output: PathBuf,
    pub format: ExportFormat,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub frames: u64,
    /// Seconds of output.
    pub duration: f64,
    /// Wall-clock seconds for the whole export.
    pub elapsed: f64,
    /// Seconds spent rendering (GPU + readback + compositing).
    pub render_secs: f64,
    /// Encoder in use, e.g. `png`.
    pub encoder: String,
    /// Seam check for looping exports.
    pub loop_check: Option<LoopCheck>,
    /// Where the scene's `audio` went (MP4 exports of scenes with audio).
    pub audio: Option<AudioOutput>,
}

impl ExportReport {
    /// Wall-clock seconds per second of output.
    pub fn realtime_factor(&self) -> f64 {
        if self.duration > 0.0 {
            self.elapsed / self.duration
        } else {
            0.0
        }
    }
}

/// Resolve a target against the scene, applying option overrides.
pub fn resolve(scene: &Scene, target: &ExportTarget, opts: &ExportOptions) -> ResolvedExport {
    let mut r = target.resolve(&scene.canvas, scene.timeline.duration);
    if let Some(d) = opts.duration {
        r.duration = d;
    }
    r
}

/// Export `target` of `scene` to `output` (a file, or a directory for PNG
/// sequences).
pub fn export(
    renderer: &mut Renderer,
    scene: &Scene,
    target: &ExportTarget,
    output: &Path,
    opts: &ExportOptions,
) -> Result<ExportReport, ExportError> {
    let started = Instant::now();
    let r = resolve(scene, target, opts);
    if (r.width % 2 == 1 || r.height % 2 == 1) && matches!(r.format, ExportFormat::Mp4) {
        return Err(ExportError::Invalid(format!(
            "video size {}x{} must have even width and height",
            r.width, r.height
        )));
    }
    let frames = r.frame_count();
    let mut source = FrameRenderer::new(renderer, r.clone()).with_captions(&target.captions);
    #[cfg(feature = "path-trace")]
    if let Some(pt) = opts.path_trace {
        source = source.with_path_trace(pt);
    }
    let mut render_secs = 0.0;
    let (sink, encoder): (Box<dyn FrameSink>, String) = match r.format {
        ExportFormat::PngSequence => (
            Box::new(png_seq::PngSequence::create(output)?),
            "png".into(),
        ),
        ExportFormat::Gif => {
            let t = Instant::now();
            let palette = gif_palette(&mut source, frames, opts)?;
            render_secs += t.elapsed().as_secs_f64();
            let gif_opts = gif::GifOptions {
                dither: opts.gif_dither,
                colors: opts.gif_colors.unwrap_or(match r.quality {
                    Quality::Draft => 96,
                    Quality::Standard => 192,
                    Quality::High => 255,
                }),
            };
            (
                Box::new(gif::GifSink::create(
                    output, r.width, r.height, r.fps, palette, gif_opts,
                )?),
                format!("gif ({:?} dither)", gif_opts.dither).to_lowercase(),
            )
        }
        ExportFormat::Mp4 => mp4_sink(output, &r, opts.encoder)?,
        f => return Err(ExportError::Unsupported(format!("{f:?} export"))),
    };
    render_secs += run_pipeline(&mut source, frames, sink)?;
    let audio = if matches!(r.format, ExportFormat::Mp4) {
        let base = opts.asset_dir.clone().unwrap_or_default();
        match audio::mix(scene, &base, r.start, frames as f64 / r.fps as f64)? {
            Some(mix) => Some(audio::attach(output, &mix)?),
            None => None,
        }
    } else {
        None
    };
    let loop_check = if opts.verify_loop.unwrap_or(r.seamless_loop) && r.format.is_video() {
        Some(loop_check::verify(&mut source)?)
    } else {
        None
    };
    Ok(ExportReport {
        output: output.to_path_buf(),
        format: r.format,
        width: r.width,
        height: r.height,
        fps: r.fps,
        frames,
        duration: frames as f64 / r.fps as f64,
        elapsed: started.elapsed().as_secs_f64(),
        render_secs,
        encoder,
        loop_check,
        audio,
    })
}

pub(crate) fn mp4_sink(
    output: &Path,
    r: &ResolvedExport,
    encoder: mp4::VideoEncoder,
) -> Result<(Box<dyn FrameSink>, String), ExportError> {
    match encoder.resolve() {
        #[cfg(feature = "openh264")]
        mp4::VideoEncoder::OpenH264 => Ok((
            Box::new(mp4::h264::OpenH264Sink::create(
                output, r.width, r.height, r.fps, r.quality,
            )?),
            "openh264".into(),
        )),
        mp4::VideoEncoder::Ffmpeg => Ok((
            Box::new(mp4::ffmpeg::FfmpegSink::spawn(
                output, r.width, r.height, r.fps, r.quality,
            )?),
            "ffmpeg (libx264)".into(),
        )),
        e => Err(ExportError::Unsupported(format!("{e:?} encoder"))),
    }
}

/// A global palette from up to 8 frames spread over the export.
fn gif_palette(
    source: &mut FrameRenderer<'_>,
    frames: u64,
    opts: &ExportOptions,
) -> Result<gif::Palette, ExportError> {
    let n = frames.min(8);
    let samples = (0..n)
        .map(|k| source.frame(k * frames / n))
        .collect::<Result<Vec<_>, _>>()?;
    let colors = opts.gif_colors.unwrap_or(match source.export().quality {
        Quality::Draft => 96,
        Quality::Standard => 192,
        Quality::High => 255,
    });
    Ok(gif::Palette::from_samples(&samples, colors))
}

/// Render `frames` frames into `sink` with encoding on a second thread.
/// Returns the seconds spent rendering.
fn run_pipeline(
    source: &mut FrameRenderer<'_>,
    frames: u64,
    mut sink: Box<dyn FrameSink>,
) -> Result<f64, ExportError> {
    // A few frames in flight bounds memory while keeping both sides busy.
    let (tx, rx) = mpsc::sync_channel::<Image>(3);
    std::thread::scope(|s| {
        let encoder = s.spawn(move || -> Result<(), ExportError> {
            for frame in rx {
                sink.push(&frame)?;
            }
            sink.finish()
        });
        let mut render_secs = 0.0;
        let mut result = Ok(());
        for i in 0..frames {
            let t = Instant::now();
            let frame = match source.frame(i) {
                Ok(f) => f,
                Err(e) => {
                    result = Err(e);
                    break;
                }
            };
            render_secs += t.elapsed().as_secs_f64();
            // A send error means the encoder stopped; its error is reported below.
            if tx.send(frame).is_err() {
                break;
            }
        }
        drop(tx);
        let encoded = encoder
            .join()
            .unwrap_or_else(|_| Err(ExportError::Encode("encoder thread panicked".into())));
        result.and(encoded).map(|()| render_secs)
    })
}
