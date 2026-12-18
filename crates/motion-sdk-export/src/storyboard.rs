// Portions based on misen by feifeifeimoon (https://github.com/feifeifeimoon/misen), MIT licensed.

//! Fast multi-shot / multi-frame 3×3 storyboard contact-sheet export.

use std::path::{Path, PathBuf};
use std::time::Instant;

use motion_sdk_render::controlnet::{compose_grid, ControlNetOptions};
use motion_sdk_render::{Image, RenderOptions, Renderer};
use motion_sdk_spec::{ResolvedExport, Scene};

use crate::controlnet::ControlNetPassKind;
use crate::ExportError;

/// Options controlling storyboard contact-sheet generation.
#[derive(Debug, Clone)]
pub struct StoryboardOptions {
    /// Grid columns (default: 3).
    pub cols: u32,
    /// Grid rows (default: 3).
    pub rows: u32,
    /// Width of each individual storyboard tile in pixels (default: 480).
    pub tile_width: u32,
    /// Optional explicit tile height; computed from scene/target aspect when `None`.
    pub tile_height: Option<u32>,
    /// Dark studio gutter between tiles in pixels (default: 6).
    pub gutter: u32,
    /// Optional explicit sample timestamps; auto-sampled across shots / duration when empty.
    pub times: Vec<f64>,
    /// Optional ControlNet pass mode (`clay`, `depth`, `normal`, `pose`, `quad`);
    /// when `None`, renders full PBR/stylised frames.
    pub controlnet: Option<(ControlNetPassKind, ControlNetOptions)>,
}

impl Default for StoryboardOptions {
    fn default() -> Self {
        Self {
            cols: 3,
            rows: 3,
            tile_width: 480,
            tile_height: None,
            gutter: 6,
            times: Vec::new(),
            controlnet: None,
        }
    }
}

/// Summary returned after exporting a storyboard contact sheet.
#[derive(Debug, Clone)]
pub struct StoryboardReport {
    pub output: PathBuf,
    pub cols: u32,
    pub rows: u32,
    pub tiles: usize,
    pub width: u32,
    pub height: u32,
    pub times: Vec<f64>,
    pub elapsed: f64,
}

/// Pick `count` representative timestamps across `[start, start + duration]`.
///
/// When the scene defines `timeline.shots`, samples evenly across the shots
/// (picking shot midpoints when `shots.len() == count`, or distributing slots
/// proportionally to shot length so every shot is covered). Otherwise picks
/// uniform cell midpoints `(i + 0.5) / count * duration`.
pub fn sample_storyboard_times(scene: &Scene, start: f64, duration: f64, count: usize) -> Vec<f64> {
    if count == 0 {
        return Vec::new();
    }
    let dur = duration.max(0.0);
    let end = start + dur;

    // Collect sequential shot intervals inside [start, end].
    let mut cursor = 0.0;
    let mut shots: Vec<(f64, f64)> = Vec::new();
    for s in &scene.shots {
        let shot_start = cursor;
        let shot_end = cursor + s.duration.max(0.0);
        cursor = shot_end;
        let a = shot_start.max(start);
        let b = shot_end.min(end);
        if b > a + 1e-4 {
            shots.push((a, b));
        }
    }

    if shots.is_empty() || dur <= 1e-4 {
        return (0..count)
            .map(|i| {
                if count == 1 || dur <= 1e-4 {
                    start + dur * 0.5
                } else {
                    start + ((i as f64 + 0.5) / count as f64) * dur
                }
            })
            .collect();
    }

    if shots.len() >= count {
        // Pick `count` evenly-spaced shots and sample each shot's midpoint.
        return (0..count)
            .map(|i| {
                let si = if count == 1 {
                    0
                } else {
                    (i * (shots.len() - 1)) / (count - 1)
                };
                let (a, b) = shots[si];
                (a + b) * 0.5
            })
            .collect();
    }

    // Fewer shots than tiles (e.g. 3 shots for a 3x3 grid): guarantee at least
    // 1 tile per shot and distribute remaining tiles proportionally by duration.
    let mut alloc = vec![1usize; shots.len()];
    let mut remaining = count - shots.len();
    let total_len: f64 = shots.iter().map(|(a, b)| b - a).sum();
    if total_len > 1e-4 {
        let mut fracs: Vec<(usize, f64)> = Vec::with_capacity(shots.len());
        for (i, (a, b)) in shots.iter().enumerate() {
            let exact = ((b - a) / total_len) * (count - shots.len()) as f64;
            let whole = exact.floor() as usize;
            alloc[i] += whole;
            remaining = remaining.saturating_sub(whole);
            fracs.push((i, exact - whole as f64));
        }
        fracs.sort_by(|x, y| y.1.total_cmp(&x.1));
        for (i, _) in fracs.into_iter().take(remaining) {
            alloc[i] += 1;
        }
    }

    let mut out = Vec::with_capacity(count);
    for ((a, b), n) in shots.into_iter().zip(alloc) {
        let len = b - a;
        for k in 0..n {
            // Avoid sampling right on a hard cut boundary (keep 10% inset).
            let frac = (k as f64 + 0.5) / n as f64;
            out.push(a + len * (0.08 + 0.84 * frac));
        }
    }
    out
}

/// Render a fast `cols × rows` (default 3×3) storyboard contact-sheet PNG.
pub fn export_storyboard(
    renderer: &mut Renderer,
    scene: &Scene,
    resolved: &ResolvedExport,
    output: &Path,
    sb: &StoryboardOptions,
) -> Result<StoryboardReport, ExportError> {
    let started = Instant::now();
    let cols = sb.cols.max(1);
    let rows = sb.rows.max(1);
    let count = (cols * rows) as usize;

    let mut tile_w = sb.tile_width.clamp(64, 2048);
    let mut tile_h = sb.tile_height.unwrap_or_else(|| {
        let aspect = resolved.height.max(1) as f64 / resolved.width.max(1) as f64;
        ((tile_w as f64 * aspect).round() as u32).clamp(64, 2048)
    });

    let times = if sb.times.is_empty() {
        sample_storyboard_times(scene, resolved.start, resolved.duration, count)
    } else {
        sb.times.iter().copied().take(count).collect()
    };

    // A quad tile renders each pass at half the tile so the 2×2 lands on the
    // tile pixel for pixel instead of being downsampled.
    let quad_gutter = sb.controlnet.as_ref().map_or(0, |(_, o)| o.gutter.min(4));
    let (render_w, render_h) = match &sb.controlnet {
        Some((ControlNetPassKind::Quad, _)) => {
            let pw = (tile_w.saturating_sub(3 * quad_gutter) / 2).max(32);
            let ph = (tile_h.saturating_sub(3 * quad_gutter) / 2).max(32);
            tile_w = 2 * pw + 3 * quad_gutter;
            tile_h = 2 * ph + 3 * quad_gutter;
            (pw, ph)
        }
        _ => (tile_w, tile_h),
    };
    let ro = RenderOptions {
        width: render_w,
        height: render_h,
        framing: resolved.framing,
    };

    let mut tiles: Vec<Image> = Vec::with_capacity(times.len());
    for &t in &times {
        let img = match &sb.controlnet {
            Some((pass, cn_opts)) => {
                let cf = renderer.render_controlnet(t, ro, cn_opts)?;
                pass.extract(&cf, quad_gutter)
            }
            None => renderer.render(t, ro)?,
        };
        tiles.push(img);
    }

    let sheet = compose_grid(&tiles, cols, rows, tile_w, tile_h, sb.gutter);
    if let Some(parent) = output.parent().filter(|p| !p.as_os_str().is_empty()) {
        std::fs::create_dir_all(parent)?;
    }
    sheet.save_png(output)?;

    Ok(StoryboardReport {
        output: output.to_path_buf(),
        cols,
        rows,
        tiles: tiles.len(),
        width: sheet.width,
        height: sheet.height,
        times,
        elapsed: started.elapsed().as_secs_f64(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn samples_uniform_midpoints_without_shots() {
        let scene: Scene = serde_json::from_str("{}").unwrap();
        let times = sample_storyboard_times(&scene, 0.0, 9.0, 9);
        assert_eq!(times.len(), 9);
        assert!((times[0] - 0.5).abs() < 1e-6);
        assert!((times[4] - 4.5).abs() < 1e-6);
        assert!((times[8] - 8.5).abs() < 1e-6);
    }

    #[test]
    fn distributes_9_tiles_across_3_shots() {
        let scene: Scene = serde_json::from_value(serde_json::json!({
            "timeline": { "duration": 6.0 },
            "shots": [
                { "name": "s1", "duration": 2.0 },
                { "name": "s2", "duration": 2.0 },
                { "name": "s3", "duration": 2.0 }
            ]
        }))
        .unwrap();
        let times = sample_storyboard_times(&scene, 0.0, 6.0, 9);
        assert_eq!(times.len(), 9);
        // 3 tiles in each 2-second shot, strictly increasing and inset from cut edges.
        assert!(times[0] > 0.0 && times[2] < 2.0);
        assert!(times[3] > 2.0 && times[5] < 4.0);
        assert!(times[6] > 4.0 && times[8] < 6.0);
        for w in times.windows(2) {
            assert!(w[1] > w[0], "times must be monotonic: {times:?}");
        }
    }
}
