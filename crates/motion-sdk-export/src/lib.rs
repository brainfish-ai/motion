//! # motion-sdk-export
//!
//! Headless export of Motion SDK scenes to video, GIF and image sequences.
//!
//! Frames are stepped deterministically at the export fps (frame `i` is at
//! `start + i / fps`, never an accumulated clock), optionally motion blurred
//! by averaging subframes in linear light, and handed to a [`FrameSink`]
//! running on its own thread so encoding overlaps rendering.

pub mod captions;
mod error;
pub mod frames;
pub mod png_seq;

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::Instant;

pub use error::ExportError;
pub use frames::FrameRenderer;
use motion_sdk_render::{Image, Renderer};
use motion_sdk_spec::{ExportFormat, ExportTarget, ResolvedExport, Scene};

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
    let (sink, encoder): (Box<dyn FrameSink>, String) = match r.format {
        ExportFormat::PngSequence => (
            Box::new(png_seq::PngSequence::create(output)?),
            "png".into(),
        ),
        f => return Err(ExportError::Unsupported(format!("{f:?} export"))),
    };
    let frames = r.frame_count();
    let mut source = FrameRenderer::new(renderer, r.clone());
    let render_secs = run_pipeline(&mut source, frames, sink)?;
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
    })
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
