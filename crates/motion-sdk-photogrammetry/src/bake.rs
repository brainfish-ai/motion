//! Multi-view projection onto the UV atlas.
//!
//! Each texel's surface point is projected into every view. A view counts
//! where it sees that point (depth test), weighted by
//! `trust * max(dot(N, V), 0)^p` and feathered to zero near silhouettes,
//! occlusion edges and the image border, so no view's hard edge reaches the
//! atlas. Views are exposure matched to a reference view over the texels
//! both see. The stitch is a screened Poisson solve: start from the
//! feathered average (seam free, slightly soft where views disagree) and
//! relax toward the gradients of the most trusted view per texel, with
//! gradients across a change of view set to zero, so the result keeps one
//! view's sharp detail and the blend's low frequencies.

use serde::{Deserialize, Serialize};

use crate::camera::Cam;
use crate::image::{luminance, push_pull, Rgb};
use crate::mesh::HeadMesh;
use crate::raster::{uv_surfaces, DepthMap};
use crate::smoothstep;

/// A calibrated view ready to sample.
pub struct View {
    pub cam: Cam,
    pub img: Rgb,
    pub depth: DepthMap,
    /// Per-view weight multiplier.
    pub trust: f64,
}

impl View {
    /// Render the visibility buffers for `mesh` from `cam`.
    pub fn new(mesh: &HeadMesh, cam: Cam, img: Rgb, trust: f64, depth_jump: f64) -> Self {
        let depth = DepthMap::render(mesh, &cam, depth_jump);
        Self {
            cam,
            img,
            depth,
            trust,
        }
    }
}

/// How views are weighted and stitched.
#[derive(Debug, Clone, Copy)]
pub struct BakeConfig {
    /// `p` in `max(dot(N, V), 0)^p`.
    pub falloff_power: f64,
    /// Feather width as a fraction of each image's height.
    pub feather: f64,
    /// Depth test tolerance in model units.
    pub depth_bias: f64,
    /// Screened Poisson iterations (0 = plain feathered blend).
    pub poisson_iterations: u32,
    /// Pull toward the feathered blend per iteration.
    pub poisson_screen: f32,
    pub exposure_match: bool,
    /// Index of the view others are exposure matched to.
    pub reference: usize,
}

/// One view's weight and colour at a texel (weight 0 where unseen).
fn sample(view: &View, cfg: &BakeConfig, p: glam::DVec3, n: glam::DVec3) -> (f32, [f32; 3]) {
    let Some(q) = view.cam.project(p) else {
        return (0.0, [0.0; 3]);
    };
    let Some(i) = view.depth.visible(q, cfg.depth_bias) else {
        return (0.0, [0.0; 3]);
    };
    let cos = n.dot(view.cam.to_eye(p)).max(0.0);
    if cos <= 0.0 {
        return (0.0, [0.0; 3]);
    }
    let feather_px = (cfg.feather * view.img.h as f64).max(1.0);
    let feather = smoothstep(0.0, feather_px, view.depth.edge[i] as f64);
    let w = view.trust * libm::pow(cos, cfg.falloff_power) * feather;
    if w < 1e-6 {
        return (0.0, [0.0; 3]);
    }
    (w as f32, view.img.sample(q[0], q[1]))
}

/// A feathered average of `views` per texel, with each view's colour
/// scaled by `gains`: `(colour, total weight, in UV layout)`.
pub fn project_feathered(
    mesh: &HeadMesh,
    views: &[View],
    gains: &[[f32; 3]],
    res: u32,
    cfg: &BakeConfig,
) -> (Vec<[f32; 3]>, Vec<f32>, Vec<bool>) {
    let n = (res * res) as usize;
    let mut col = vec![[0.0f32; 3]; n];
    let mut wsum = vec![0.0f32; n];
    let mut in_uv = vec![false; n];
    uv_surfaces(mesh, res, |i, p, nrm| {
        in_uv[i] = true;
        let (mut acc, mut ws) = ([0.0f32; 3], 0.0f32);
        for (v, g) in views.iter().zip(gains) {
            let (w, c) = sample(v, cfg, p, nrm);
            for k in 0..3 {
                acc[k] += w * c[k] * g[k];
            }
            ws += w;
        }
        if ws > 0.0 {
            col[i] = acc.map(|a| a / ws);
        }
        wsum[i] = ws;
    });
    (col, wsum, in_uv)
}

/// Per-view colour gains that match each view's exposure to the
/// reference view over texels both see well.
pub fn exposure_gains(
    mesh: &HeadMesh,
    views: &[View],
    res: u32,
    cfg: &BakeConfig,
) -> Vec<[f32; 3]> {
    let nv = views.len();
    let mut num = vec![[0.0f64; 3]; nv];
    let mut den = vec![[0.0f64; 3]; nv];
    let mut count = vec![0u32; nv];
    let r = cfg.reference.min(nv.saturating_sub(1));
    let mut buf = vec![(0.0f32, [0.0f32; 3]); nv];
    uv_surfaces(mesh, res, |_, p, n| {
        for (b, v) in buf.iter_mut().zip(views) {
            *b = sample(v, cfg, p, n);
        }
        let (wr, cr) = buf[r];
        if wr < 0.05 {
            return;
        }
        for (v, (w, c)) in buf.iter().enumerate() {
            if v == r || *w < 0.05 {
                continue;
            }
            let ww = (wr * w) as f64;
            for k in 0..3 {
                num[v][k] += ww * cr[k] as f64 * c[k] as f64;
                den[v][k] += ww * c[k] as f64 * c[k] as f64;
            }
            count[v] += 1;
        }
    });
    (0..nv)
        .map(|v| {
            if v == r || count[v] < 32 {
                return [1.0; 3];
            }
            let mut g = [1.0f32; 3];
            for k in 0..3 {
                if den[v][k] > 1e-12 {
                    g[k] = (num[v][k] / den[v][k]).clamp(0.5, 2.0) as f32;
                }
            }
            g
        })
        .collect()
}

/// The stitched atlas and what went into it.
pub struct Composite {
    pub albedo: Rgb,
    pub in_uv: Vec<bool>,
    /// Total view weight per texel (0 where no view sees it).
    pub weight: Vec<f32>,
    /// Most trusted view per texel (`u8::MAX` where none).
    pub label: Vec<u8>,
    pub stats: BakeStats,
}

/// Coverage and per-view numbers for the manifest.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BakeStats {
    /// Texels inside the UV layout.
    pub uv_texels: u64,
    /// Of those, texels at least one view sees.
    pub visible_texels: u64,
    /// `visible_texels / uv_texels`.
    pub coverage: f64,
    /// Visible texels that came out non-finite or black (should be 0).
    pub holes: u64,
    /// Per view: exposure gain, share of the total weight and share of
    /// texels it is the most trusted view for.
    pub views: Vec<ViewStats>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ViewStats {
    pub gain: [f32; 3],
    pub weight_share: f64,
    pub texel_share: f64,
}

/// Project, exposure match and stitch `views` into a `res` x `res` atlas.
pub fn bake(mesh: &HeadMesh, views: &[View], res: u32, cfg: &BakeConfig) -> Composite {
    let nv = views.len();
    let gains = if cfg.exposure_match && nv > 1 {
        exposure_gains(mesh, views, res, cfg)
    } else {
        vec![[1.0; 3]; nv]
    };
    let n = (res * res) as usize;
    let mut feathered = vec![[0.0f32; 3]; n];
    let mut sharp = vec![[0.0f32; 3]; n];
    let mut weight = vec![0.0f32; n];
    let mut label = vec![u8::MAX; n];
    let mut in_uv = vec![false; n];
    let mut wshare = vec![0.0f64; nv];
    let mut buf = vec![(0.0f32, [0.0f32; 3]); nv];
    uv_surfaces(mesh, res, |i, p, nrm| {
        in_uv[i] = true;
        let (mut acc, mut ws) = ([0.0f32; 3], 0.0f32);
        let mut best = (0.0f32, u8::MAX);
        for (v, (b, view)) in buf.iter_mut().zip(views).enumerate() {
            *b = sample(view, cfg, p, nrm);
            let (w, c) = *b;
            if w <= 0.0 {
                continue;
            }
            for k in 0..3 {
                acc[k] += w * c[k] * gains[v][k];
            }
            ws += w;
            wshare[v] += w as f64;
            if w > best.0 {
                best = (w, v as u8);
            }
        }
        weight[i] = ws;
        label[i] = best.1;
        if ws > 0.0 {
            feathered[i] = acc.map(|a| a / ws);
            let v = best.1 as usize;
            let c = buf[v].1;
            sharp[i] = [c[0] * gains[v][0], c[1] * gains[v][1], c[2] * gains[v][2]];
        }
    });
    let visible: Vec<bool> = weight.iter().map(|w| *w > 0.0).collect();
    let mut albedo = feathered.clone();
    if cfg.poisson_iterations > 0 {
        poisson(
            &mut albedo,
            &feathered,
            &sharp,
            &label,
            &visible,
            res as usize,
            cfg,
        );
    }
    drop(sharp);
    drop(feathered);
    // Stats before filling.
    let mut tshare = vec![0u64; nv];
    let (mut uv_texels, mut vis, mut holes) = (0u64, 0u64, 0u64);
    for i in 0..n {
        if in_uv[i] {
            uv_texels += 1;
        }
        if visible[i] {
            vis += 1;
            let c = albedo[i];
            if c.iter().any(|v| !v.is_finite()) || luminance(c) < 0.5 / 255.0 {
                holes += 1;
            }
            if (label[i] as usize) < nv {
                tshare[label[i] as usize] += 1;
            }
        }
    }
    let total: f64 = wshare.iter().sum();
    if total > 0.0 {
        for s in &mut wshare {
            *s /= total;
        }
    }
    let mut flat: Vec<f32> = albedo.iter().flat_map(|c| *c).collect();
    for v in flat.iter_mut() {
        if !v.is_finite() {
            *v = 0.0;
        }
    }
    push_pull(&mut flat, 3, &visible, res, res);
    let px: Vec<[f32; 3]> = flat.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect();
    let stats = BakeStats {
        uv_texels,
        visible_texels: vis,
        coverage: if uv_texels > 0 {
            vis as f64 / uv_texels as f64
        } else {
            0.0
        },
        holes,
        views: (0..nv)
            .map(|v| ViewStats {
                gain: gains[v],
                weight_share: wshare[v],
                texel_share: if vis > 0 {
                    tshare[v] as f64 / vis as f64
                } else {
                    0.0
                },
            })
            .collect(),
    };
    Composite {
        albedo: Rgb { w: res, h: res, px },
        in_uv,
        weight,
        label,
        stats,
    }
}

/// Red-black Gauss-Seidel on the screened Poisson equation over visible
/// texels: `(screen + n_i) A_i = screen F_i + sum_j (A_j + g_ij)`, with
/// `g_ij = S_i - S_j` when both texels share their most trusted view and 0
/// across a change of view.
fn poisson(
    a: &mut [[f32; 3]],
    f: &[[f32; 3]],
    s: &[[f32; 3]],
    label: &[u8],
    vis: &[bool],
    res: usize,
    cfg: &BakeConfig,
) {
    let lam = cfg.poisson_screen.max(1e-4);
    for _ in 0..cfg.poisson_iterations {
        for parity in 0..2 {
            for y in 0..res {
                let start = (y + parity) % 2;
                for x in (start..res).step_by(2) {
                    let i = y * res + x;
                    if !vis[i] {
                        continue;
                    }
                    let mut sum = [lam * f[i][0], lam * f[i][1], lam * f[i][2]];
                    let mut cnt = lam;
                    let mut nb = |j: usize| {
                        if !vis[j] {
                            return;
                        }
                        let same = label[i] == label[j];
                        for k in 0..3 {
                            let g = if same { s[i][k] - s[j][k] } else { 0.0 };
                            sum[k] += a[j][k] + g;
                        }
                        cnt += 1.0;
                    };
                    if x > 0 {
                        nb(i - 1);
                    }
                    if x + 1 < res {
                        nb(i + 1);
                    }
                    if y > 0 {
                        nb(i - res);
                    }
                    if y + 1 < res {
                        nb(i + res);
                    }
                    a[i] = sum.map(|v| v / cnt);
                }
            }
        }
    }
}
