// Portions based on misen by feifeifeimoon (https://github.com/feifeifeimoon/misen), MIT licensed.

//! Synchronized ControlNet 4-pass export (clay, adaptive depth, camera-space
//! normal, OpenPose skeleton) to stills, 2×2 quad videos, or separate
//! synchronized MP4 / GIF / PNG-sequence outputs via Motion's export sinks.

use std::path::{Path, PathBuf};
use std::time::Instant;

use motion_sdk_render::controlnet::{ControlNetFrame, ControlNetOptions};
use motion_sdk_render::{Image, RenderOptions, Renderer};
use motion_sdk_spec::{ExportFormat, ExportTarget, Quality, ResolvedExport, Scene};

use crate::{
    gif, mp4_sink, png_seq, resolve, ExportError, ExportOptions, ExportReport, FrameSink,
    SinkThread,
};

/// Individual ControlNet pass selector.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ControlNetPassKind {
    Clay,
    Depth,
    Normal,
    Pose,
    Quad,
    /// Diagnostic: OpenPose skeleton over the clay pass with ringed keypoints.
    Overlay,
}

impl ControlNetPassKind {
    pub fn suffix(self) -> &'static str {
        match self {
            Self::Clay => "clay",
            Self::Depth => "depth",
            Self::Normal => "normal",
            Self::Pose => "pose",
            Self::Quad => "quad",
            Self::Overlay => "overlay",
        }
    }

    pub fn extract(self, frame: &ControlNetFrame, gutter: u32) -> Image {
        match self {
            Self::Clay => frame.clay.clone(),
            Self::Depth => frame.depth.clone(),
            Self::Normal => frame.normal.clone(),
            Self::Pose => frame.pose.clone(),
            Self::Quad => frame.quad(gutter),
            Self::Overlay => frame.pose_overlay(),
        }
    }
}

/// Which ControlNet pass(es) to export.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ControlNetMode {
    pub passes: Vec<ControlNetPassKind>,
}

impl ControlNetMode {
    /// Parse a CLI specification: `"quad"`, `"all"`, `"clay"`, `"depth"`,
    /// `"normal"`, `"pose"`, or a comma-separated combination such as
    /// `"clay,depth,normal,pose"` or `"quad,clay"`.
    pub fn parse(spec: &str) -> Result<Self, String> {
        let mut passes = Vec::new();
        for tok in spec.split(',').map(str::trim).filter(|t| !t.is_empty()) {
            match tok.to_ascii_lowercase().as_str() {
                "quad" | "2x2" => push_unique(&mut passes, ControlNetPassKind::Quad),
                "clay" => push_unique(&mut passes, ControlNetPassKind::Clay),
                "depth" => push_unique(&mut passes, ControlNetPassKind::Depth),
                "normal" | "normals" => push_unique(&mut passes, ControlNetPassKind::Normal),
                "pose" | "openpose" | "skeleton" => {
                    push_unique(&mut passes, ControlNetPassKind::Pose)
                }
                "overlay" | "pose-overlay" | "pose_overlay" => {
                    push_unique(&mut passes, ControlNetPassKind::Overlay)
                }
                "all" => {
                    for p in [
                        ControlNetPassKind::Clay,
                        ControlNetPassKind::Depth,
                        ControlNetPassKind::Normal,
                        ControlNetPassKind::Pose,
                    ] {
                        push_unique(&mut passes, p);
                    }
                }
                other => {
                    return Err(format!(
                        "unknown controlnet pass {other:?} (expected: quad, clay, depth, normal, pose, overlay, all)"
                    ));
                }
            }
        }
        if passes.is_empty() {
            return Err("empty controlnet mode".into());
        }
        Ok(Self { passes })
    }
}

fn push_unique<T: PartialEq>(v: &mut Vec<T>, item: T) {
    if !v.contains(&item) {
        v.push(item);
    }
}

/// Derive the output path for one pass when exporting multiple passes
/// simultaneously (e.g. `out.mp4` -> `out_clay.mp4`, or `dir/` -> `dir/clay`).
pub fn pass_output_path(
    base: &Path,
    pass: ControlNetPassKind,
    total_passes: usize,
    is_dir: bool,
) -> PathBuf {
    if total_passes <= 1 {
        return base.to_path_buf();
    }
    if is_dir || base.extension().is_none() {
        return base.join(pass.suffix());
    }
    let stem = base
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "controlnet".into());
    let ext = base
        .extension()
        .map(|e| e.to_string_lossy().into_owned())
        .unwrap_or_else(|| "png".into());
    base.with_file_name(format!("{stem}_{}.{ext}", pass.suffix()))
}

/// Render a single still frame at `t` in the requested ControlNet pass(es) and
/// write PNG file(s). Returns all written file paths.
pub fn render_controlnet_still(
    renderer: &mut Renderer,
    resolved: &ResolvedExport,
    t: f64,
    output: &Path,
    mode: &ControlNetMode,
    cn_opts: &ControlNetOptions,
) -> Result<Vec<PathBuf>, ExportError> {
    let ro = RenderOptions {
        width: resolved.width,
        height: resolved.height,
        framing: resolved.framing,
    };
    let frame = renderer.render_controlnet(t, ro, cn_opts)?;
    let multi = mode.passes.len() > 1;
    let is_dir = multi && output.extension().is_none();
    if is_dir {
        std::fs::create_dir_all(output)?;
    }

    let mut written = Vec::with_capacity(mode.passes.len());
    for &pass in &mode.passes {
        let mut path = pass_output_path(output, pass, mode.passes.len(), is_dir);
        if is_dir {
            path.set_extension("png");
        }
        if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
            std::fs::create_dir_all(parent)?;
        }
        let img = pass.extract(&frame, cn_opts.gutter);
        img.save_png(&path)?;
        written.push(path);
    }
    Ok(written)
}

/// Export synchronized ControlNet video, GIF, or PNG sequence(s) through
/// Motion's existing export encoders.
pub fn export_controlnet(
    renderer: &mut Renderer,
    scene: &Scene,
    target: &ExportTarget,
    output: &Path,
    opts: &ExportOptions,
    mode: &ControlNetMode,
    cn_opts: &ControlNetOptions,
) -> Result<ExportReport, ExportError> {
    let started = Instant::now();
    let r = resolve(scene, target, opts);
    let frames = r.frame_count();
    let is_png_seq = matches!(r.format, ExportFormat::PngSequence);
    let multi = mode.passes.len() > 1;

    // Even gutter ensures Quad dimensions (2*w + 3*gutter) stay even for MP4 H.264.
    let mut cn = *cn_opts;
    if matches!(r.format, ExportFormat::Mp4) && cn.gutter % 2 == 1 {
        cn.gutter += 1;
    }

    let out_dims = |pass: ControlNetPassKind| -> (u32, u32) {
        if pass == ControlNetPassKind::Quad {
            (r.width * 2 + cn.gutter * 3, r.height * 2 + cn.gutter * 3)
        } else {
            (r.width, r.height)
        }
    };

    for &pass in &mode.passes {
        let (pw, ph) = out_dims(pass);
        if (pw % 2 == 1 || ph % 2 == 1) && matches!(r.format, ExportFormat::Mp4) {
            return Err(ExportError::Invalid(format!(
                "ControlNet {pass:?} video size {pw}x{ph} must have even width and height"
            )));
        }
    }

    let ro = RenderOptions {
        width: r.width,
        height: r.height,
        framing: r.framing,
    };

    // For GIF, pre-sample up to 8 frames per pass to build global palettes.
    let mut palettes: Vec<Option<gif::Palette>> = (0..mode.passes.len()).map(|_| None).collect();
    let mut render_secs = 0.0;
    if matches!(r.format, ExportFormat::Gif) {
        let n = frames.clamp(1, 8);
        let mut samples_per_pass: Vec<Vec<Image>> = vec![Vec::new(); mode.passes.len()];
        let colors = opts.gif_colors.unwrap_or(match r.quality {
            Quality::Draft => 96,
            Quality::Standard => 192,
            Quality::High => 255,
        });
        for k in 0..n {
            let fi = k * frames / n;
            let t = r.start + fi as f64 / r.fps as f64;
            let t0 = Instant::now();
            let cf = renderer.render_controlnet(t, ro, &cn)?;
            render_secs += t0.elapsed().as_secs_f64();
            for (pi, &pass) in mode.passes.iter().enumerate() {
                samples_per_pass[pi].push(pass.extract(&cf, cn.gutter));
            }
        }
        for (pi, samples) in samples_per_pass.into_iter().enumerate() {
            palettes[pi] = Some(gif::Palette::from_samples(&samples, colors));
        }
    }

    let mut sinks: Vec<(ControlNetPassKind, PathBuf, SinkThread)> =
        Vec::with_capacity(mode.passes.len());
    let mut encoder_name = String::new();

    for (pi, &pass) in mode.passes.iter().enumerate() {
        let (pw, ph) = out_dims(pass);
        let path = pass_output_path(output, pass, mode.passes.len(), is_png_seq);
        if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
            std::fs::create_dir_all(parent)?;
        }
        let mut pr = r.clone();
        pr.width = pw;
        pr.height = ph;
        let (sink, enc): (Box<dyn FrameSink>, String) = match r.format {
            ExportFormat::PngSequence => {
                (Box::new(png_seq::PngSequence::create(&path)?), "png".into())
            }
            ExportFormat::Gif => {
                let gif_opts = gif::GifOptions {
                    dither: opts.gif_dither,
                    colors: opts.gif_colors.unwrap_or(match r.quality {
                        Quality::Draft => 96,
                        Quality::Standard => 192,
                        Quality::High => 255,
                    }),
                };
                let pal = palettes[pi].take().expect("gif palette");
                (
                    Box::new(gif::GifSink::create(&path, pw, ph, r.fps, pal, gif_opts)?),
                    format!("gif ({:?} dither)", gif_opts.dither).to_lowercase(),
                )
            }
            ExportFormat::Mp4 => mp4_sink(&path, &pr, opts.encoder)?,
            f => return Err(ExportError::Unsupported(format!("{f:?} export"))),
        };
        if encoder_name.is_empty() {
            encoder_name = enc;
        }
        sinks.push((pass, path, SinkThread::spawn(sink, 2)));
    }

    for i in 0..frames {
        let t = r.start + i as f64 / r.fps as f64;
        let t0 = Instant::now();
        let cf = renderer.render_controlnet(t, ro, &cn)?;
        render_secs += t0.elapsed().as_secs_f64();
        // Each pass encodes on its own thread while the next frame renders.
        for (pass, _, sink) in &mut sinks {
            sink.push(pass.extract(&cf, cn.gutter))?;
        }
    }

    let first_path = sinks
        .first()
        .map(|(_, p, _)| p.clone())
        .unwrap_or_else(|| output.to_path_buf());
    for (_, _, sink) in sinks {
        sink.finish()?;
    }

    let (rep_w, rep_h) = out_dims(mode.passes[0]);
    Ok(ExportReport {
        output: if multi {
            output.to_path_buf()
        } else {
            first_path
        },
        format: r.format,
        width: rep_w,
        height: rep_h,
        fps: r.fps,
        frames,
        duration: frames as f64 / r.fps as f64,
        elapsed: started.elapsed().as_secs_f64(),
        render_secs,
        encoder: encoder_name,
        loop_check: None,
        audio: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_controlnet_modes() {
        let m = ControlNetMode::parse("quad").unwrap();
        assert_eq!(m.passes, vec![ControlNetPassKind::Quad]);

        let all = ControlNetMode::parse("all").unwrap();
        assert_eq!(
            all.passes,
            vec![
                ControlNetPassKind::Clay,
                ControlNetPassKind::Depth,
                ControlNetPassKind::Normal,
                ControlNetPassKind::Pose,
            ]
        );

        let custom = ControlNetMode::parse("clay, openpose, depth").unwrap();
        assert_eq!(
            custom.passes,
            vec![
                ControlNetPassKind::Clay,
                ControlNetPassKind::Pose,
                ControlNetPassKind::Depth,
            ]
        );
        assert_eq!(
            ControlNetMode::parse("overlay").unwrap().passes,
            vec![ControlNetPassKind::Overlay]
        );
        assert!(ControlNetMode::parse("invalid").is_err());
    }

    #[test]
    fn derives_pass_output_paths() {
        assert_eq!(
            pass_output_path(
                Path::new("out/quad.mp4"),
                ControlNetPassKind::Quad,
                1,
                false
            ),
            PathBuf::from("out/quad.mp4")
        );
        assert_eq!(
            pass_output_path(
                Path::new("out/demo.mp4"),
                ControlNetPassKind::Depth,
                4,
                false
            ),
            PathBuf::from("out/demo_depth.mp4")
        );
        assert_eq!(
            pass_output_path(Path::new("out/frames"), ControlNetPassKind::Pose, 4, true),
            PathBuf::from("out/frames/pose")
        );
    }
}
