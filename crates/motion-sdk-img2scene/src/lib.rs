//! # img2scene
//!
//! The first Motion SDK plugin. An agent rebuilds a hard-surface prop from
//! one reference photo as a typed scene (blockout, form, materials), and this
//! crate closes the loop: render the scene headless at the photo's size,
//! compare the two (silhouette IoU as framed and aligned, palette CIEDE2000,
//! a DCT perceptual hash), write a side-by-side sheet, and turn the
//! differences into concrete next edits. The agent's own vision still decides
//! when a pass is done.
//!
//! ```text
//! motion-sdk img2scene compare scene.json reference.png --sheet sheet.png
//! motion-sdk img2scene metrics reference.png render.png
//! motion-sdk img2scene info
//! ```

pub mod color;
pub mod metrics;
pub mod sheet;

use std::path::Path;

use motion_sdk_export::FrameRenderer;
use motion_sdk_render::{Image, Renderer};
use motion_sdk_spec::{validate_str, ExportTarget, Mode};

pub use metrics::{compare, load_png, Analysis, Metrics, Options};
pub use sheet::sheet;

/// Plugin name: the CLI runs it as `motion-sdk img2scene`.
pub const NAME: &str = "img2scene";

/// Longest side a compare renders at (the reference is scaled down to fit).
pub const MAX_RENDER: u32 = 1024;

/// Render size for a reference: its own size, scaled so the longest side is
/// at most `max`.
pub fn render_size(reference: &Image, max: u32) -> (u32, u32) {
    let (w, h) = (reference.width, reference.height);
    let s = f64::from(max) / f64::from(w.max(h));
    if s >= 1.0 {
        (w, h)
    } else {
        (
            ((f64::from(w) * s).round() as u32).max(1),
            ((f64::from(h) * s).round() as u32).max(1),
        )
    }
}

/// Render one still of a scene file at `t` and `width` x `height`, the
/// same path `motion-sdk render -t` takes. Validation errors come back as
/// one message per line.
pub fn render_still(
    scene_path: &Path,
    t: f64,
    width: u32,
    height: u32,
) -> Result<(Image, Vec<String>), String> {
    let text = std::fs::read_to_string(scene_path)
        .map_err(|e| format!("{}: {e}", scene_path.display()))?;
    let v = validate_str(&text, Mode::Final);
    let warnings: Vec<String> = v.report.warnings().map(|i| i.to_string()).collect();
    let Some(scene) = v.renderable() else {
        let errors: Vec<String> = v.report.errors().map(|i| i.to_string()).collect();
        return Err(format!(
            "the scene does not validate:\n{}",
            errors.join("\n")
        ));
    };
    let target = ExportTarget {
        width: Some(width),
        height: Some(height),
        ..ExportTarget::default()
    };
    let resolved = target.resolve(&scene.canvas, scene.timeline.duration);
    let mut renderer = Renderer::new(scene).map_err(|e| e.to_string())?;
    let base = scene_path.parent().unwrap_or(Path::new("."));
    let mut warnings = warnings;
    for err in renderer.load_textures(scene, base) {
        warnings.push(format!("{err} (drawn as plain colour)"));
    }
    for err in renderer.load_models(scene, base) {
        warnings.push(format!("{err} (not drawn)"));
    }
    for err in renderer.load_splats(scene, base) {
        warnings.push(format!("{err} (not drawn)"));
    }
    let image = FrameRenderer::new(&mut renderer, resolved)
        .at(t)
        .map_err(|e| e.to_string())?;
    Ok((image, warnings))
}
