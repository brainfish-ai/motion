//! Studio 4-view inspection preview: front, right, top and a 3/4
//! perspective of the evaluated scene, auto-framed from its bounds, in one
//! 2x2 image.
//!
//! [`StudioRenderer`] draws all four views in a single render pass (one
//! viewport and scissor rect per quadrant, one dynamic uniform offset per
//! view) into one offscreen texture and reads it back once. [`cpu::render`]
//! is the software fallback for machines without any adapter: the same
//! cameras, shading and layout. Native tools only; no browser bundle has it.

mod collect;
pub mod cpu;
mod gpu;
mod label;
mod rig;

pub use collect::{Draw, SceneMaterial, SceneMeshes, SoaMesh};
pub use gpu::{Strategy, StudioRenderer};
pub use rig::{rigs, StudioView, ViewKind};

/// Size and layout of a studio sheet.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StudioOptions {
    /// Whole sheet, all four quadrants.
    pub width: u32,
    pub height: u32,
    /// Pixels between quadrants.
    pub gutter: u32,
    /// Draw the view names in each quadrant's corner.
    pub labels: bool,
}

impl Default for StudioOptions {
    fn default() -> Self {
        Self {
            width: 1024,
            height: 1024,
            gutter: 2,
            labels: true,
        }
    }
}

/// A quadrant in sheet pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
}

impl StudioOptions {
    /// The four quadrants in [`ViewKind::ALL`] order: front top-left, right
    /// top-right, top bottom-left, 3/4 bottom-right.
    pub fn quadrants(&self) -> [Rect; 4] {
        let g = self.gutter.min(self.width.min(self.height) / 4);
        let lw = (self.width.saturating_sub(g) / 2).max(1);
        let th = (self.height.saturating_sub(g) / 2).max(1);
        let rw = self.width.saturating_sub(lw + g).max(1);
        let bh = self.height.saturating_sub(th + g).max(1);
        let (rx, by) = (lw + g, th + g);
        [
            Rect {
                x: 0,
                y: 0,
                w: lw,
                h: th,
            },
            Rect {
                x: rx,
                y: 0,
                w: rw,
                h: th,
            },
            Rect {
                x: 0,
                y: by,
                w: lw,
                h: bh,
            },
            Rect {
                x: rx,
                y: by,
                w: rw,
                h: bh,
            },
        ]
    }

    /// Width over height of the top-left quadrant (the cameras' aspect).
    pub fn aspect(&self) -> f32 {
        let q = self.quadrants()[0];
        q.w as f32 / q.h as f32
    }
}

/// The four cameras for `scene` on a sheet laid out by `opts`, framed on
/// [`SceneMeshes::framing_bounds`] (a unit box around the origin when the
/// scene draws nothing).
pub fn views(scene: &SceneMeshes, opts: &StudioOptions) -> [StudioView; 4] {
    let (lo, hi) = scene
        .framing_bounds()
        .unwrap_or((glam::Vec3::splat(-0.5), glam::Vec3::splat(0.5)));
    rigs(lo, hi, opts.aspect())
}

/// Linear colours of the sheet: gutter, and each quadrant's backdrop
/// gradient from bottom to top.
pub(crate) const GUTTER: [f32; 3] = [0.006, 0.006, 0.007];
pub(crate) const BACKDROP_BOTTOM: [f32; 3] = [0.030, 0.032, 0.036];
pub(crate) const BACKDROP_TOP: [f32; 3] = [0.135, 0.140, 0.150];
const CLAY: [f32; 3] = [0.50, 0.47, 0.43];

/// A material colour (linear) as drawn in the studio: mostly its own hue,
/// pulled toward clay so black and white parts still show their form.
pub(crate) fn display_color(c: [f32; 4]) -> [f32; 3] {
    [0, 1, 2].map(|k| CLAY[k] * 0.3 + c[k].clamp(0.0, 1.0) * 0.55)
}

/// Studio lighting: a warm key and cool fill fixed to the camera, a sky /
/// ground ambient and a rim. `studio.wgsl` mirrors it term for term.
pub(crate) fn shade(n: [f32; 3], base: [f32; 3], v: &StudioView) -> [f32; 3] {
    let dot = |a: [f32; 3], b: glam::Vec3| a[0] * b.x + a[1] * b.y + a[2] * b.z;
    let hemi = n[1] * 0.5 + 0.5;
    let k = dot(n, v.key).max(0.0);
    let f = dot(n, v.fill).max(0.0);
    let edge = 1.0 - dot(n, v.forward).abs();
    let rim = edge * edge * edge;
    const GROUND: [f32; 3] = [0.16, 0.15, 0.14];
    const SKY: [f32; 3] = [0.34, 0.36, 0.40];
    const KEY: [f32; 3] = [1.0, 0.96, 0.90];
    const FILL: [f32; 3] = [0.55, 0.62, 0.75];
    [0, 1, 2].map(|c| {
        let ambient = GROUND[c] + (SKY[c] - GROUND[c]) * hemi;
        let light = ambient + KEY[c] * (0.8 * k) + FILL[c] * (0.35 * f);
        base[c] * light + 0.2 * rim
    })
}

/// Run `f` over `items` on scoped threads natively (in order), or in a
/// loop on wasm.
pub(crate) fn par_map<T: Sync, R: Send>(items: &[T], f: impl Fn(&T) -> R + Sync) -> Vec<R> {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let threads = std::thread::available_parallelism()
            .map_or(1, |n| n.get())
            .min(items.len());
        if threads > 1 {
            let per = items.len().div_ceil(threads);
            let f = &f;
            return std::thread::scope(|s| {
                let parts: Vec<_> = items
                    .chunks(per)
                    .map(|c| s.spawn(move || c.iter().map(f).collect::<Vec<R>>()))
                    .collect();
                parts
                    .into_iter()
                    .flat_map(|p| p.join().unwrap_or_else(|e| std::panic::resume_unwind(e)))
                    .collect()
            });
        }
    }
    items.iter().map(f).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quadrants_tile_the_sheet_without_overlap() {
        for (w, h, g) in [(1024, 1024, 2), (513, 301, 3), (64, 64, 0), (8, 8, 9)] {
            let o = StudioOptions {
                width: w,
                height: h,
                gutter: g,
                labels: false,
            };
            let q = o.quadrants();
            assert_eq!(q[0].x + q[0].w + o.gutter.min(w.min(h) / 4), q[1].x);
            assert_eq!(q[1].x + q[1].w, w, "{w}x{h}");
            assert_eq!(q[2].y + q[2].h, h);
            assert_eq!(q[0].y + q[0].h + o.gutter.min(w.min(h) / 4), q[2].y);
            assert!(q.iter().all(|r| r.w > 0 && r.h > 0));
        }
    }
}
