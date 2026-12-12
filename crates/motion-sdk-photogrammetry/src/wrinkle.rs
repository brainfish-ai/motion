//! Wrinkle deltas: what changes between a peak expression and the neutral
//! face, in the neutral UV layout.
//!
//! The expression images are projected through the expression's posed
//! mesh (its ARKit morph targets, when the mesh has them) and the matching
//! neutral images through the neutral mesh, with the same cameras and
//! weights, so both land on the same texels. The relief change is the
//! difference of their luminance high-passes (relative to the local mean,
//! so exposure cancels), soft-thresholded against noise and kept to the
//! regions the expression's blendshapes crease. The albedo change (blood
//! flow, crease occlusion) is the difference of lightly blurred colour after
//! matching the expression's exposure outside those regions. Identical
//! inputs give exactly zero.

use serde_json::{json, Value};

use crate::bake::{project_feathered, BakeConfig, View};
use crate::image::{blur_masked, encode_normal, luminance, scharr};
use crate::mesh::HeadMesh;
use crate::raster::uv_surfaces;
use crate::recipe::WrinkleParams;
use crate::regions::{FaceFrame, Region};

pub struct Input<'a> {
    pub neutral_mesh: &'a HeadMesh,
    pub expression_mesh: &'a HeadMesh,
    pub frame: &'a FaceFrame,
    pub neutral_views: &'a [View],
    pub expression_views: &'a [View],
    pub regions: &'a [Region],
    pub res: u32,
    pub bake: &'a BakeConfig,
    pub params: &'a WrinkleParams,
}

pub struct Output {
    /// RGB tangent-space normal delta.
    pub normal: Vec<u8>,
    /// RGB albedo delta, 128 = none.
    pub albedo: Vec<u8>,
    pub stats: Value,
}

/// Overlap weight below which a texel isn't compared.
const MIN_WEIGHT: f32 = 0.02;

pub fn extract(inp: &Input) -> Output {
    let res = inp.res;
    let (w, h) = (res as usize, res as usize);
    let n = w * h;
    let scale = res as f64 / 1024.0;
    let ones = vec![[1.0f32; 3]; inp.neutral_views.len().max(inp.expression_views.len())];
    let (cn, wn, _) = project_feathered(inp.neutral_mesh, inp.neutral_views, &ones, res, inp.bake);
    let (ce, we, _) = project_feathered(
        inp.expression_mesh,
        inp.expression_views,
        &ones,
        res,
        inp.bake,
    );
    let ov: Vec<bool> = (0..n)
        .map(|i| wn[i] > MIN_WEIGHT && we[i] > MIN_WEIGHT)
        .collect();
    let ovf: Vec<f32> = ov.iter().map(|b| if *b { 1.0 } else { 0.0 }).collect();

    let mut keep = vec![0.0f32; n];
    uv_surfaces(inp.neutral_mesh, res, |i, p, nrm| {
        let m = inp.frame.masks(p, nrm);
        let k = inp.regions.iter().map(|r| m.get(*r)).fold(0.0, f32::max);
        keep[i] = (k * inp.params.mask_gain).min(1.0);
    });

    // Exposure of the expression matched to the neutral outside the kept
    // regions.
    let (mut num, mut den, mut count) = ([0.0f64; 3], [0.0f64; 3], 0u32);
    for i in 0..n {
        if !ov[i] || keep[i] > 0.05 {
            continue;
        }
        for k in 0..3 {
            num[k] += cn[i][k] as f64 * ce[i][k] as f64;
            den[k] += ce[i][k] as f64 * ce[i][k] as f64;
        }
        count += 1;
    }
    let mut gain = [1.0f32; 3];
    if count >= 32 {
        for k in 0..3 {
            if den[k] > 1e-12 {
                gain[k] = (num[k] / den[k]).clamp(0.5, 2.0) as f32;
            }
        }
    }
    let ce: Vec<[f32; 3]> = ce
        .iter()
        .map(|c| [c[0] * gain[0], c[1] * gain[1], c[2] * gain[2]])
        .collect();

    let highpass = |c: &[[f32; 3]]| -> Vec<f32> {
        let l: Vec<f32> = c.iter().map(|v| luminance(*v)).collect();
        let fine = blur_masked(&l, 1, &ovf, res, res, 0.75 * scale);
        let coarse = blur_masked(&l, 1, &ovf, res, res, 4.0 * scale);
        fine.iter()
            .zip(&coarse)
            .map(|(f, c)| (f - c) / (c + 0.02))
            .collect()
    };
    let hn = highpass(&cn);
    let he = highpass(&ce);
    let floor = inp.params.noise_floor;
    let mut dh = vec![0.0f32; n];
    let mut outside = (0.0f64, 0u64);
    let mut inside = (0.0f64, 0u64);
    for i in 0..n {
        if !ov[i] {
            continue;
        }
        let d = he[i] - hn[i];
        if keep[i] < 0.05 {
            outside.0 += d.abs() as f64;
            outside.1 += 1;
        } else if keep[i] > 0.5 {
            inside.0 += d.abs() as f64;
            inside.1 += 1;
        }
        let soft = d.signum() * (d.abs() - floor).max(0.0);
        dh[i] = soft * keep[i];
    }

    let normal_strength = inp.params.normal_strength * scale as f32;
    let flat = vec![1.0f32; n];
    let mut normal = vec![0u8; n * 3];
    for y in 0..h {
        for x in 0..w {
            let (gx, gy) = scharr(&dh, &flat, w, h, x, y);
            let px = encode_normal(gx, gy, normal_strength);
            normal[(y * w + x) * 3..(y * w + x) * 3 + 3].copy_from_slice(&px);
        }
    }

    let flat_n: Vec<f32> = cn.iter().flat_map(|c| *c).collect();
    let flat_e: Vec<f32> = ce.iter().flat_map(|c| *c).collect();
    let bn = blur_masked(&flat_n, 3, &ovf, res, res, scale);
    let be = blur_masked(&flat_e, 3, &ovf, res, res, scale);
    let range = inp.params.albedo_range;
    let afloor = inp.params.albedo_floor;
    let mut albedo = vec![128u8; n * 3];
    let mut albedo_energy = 0.0f64;
    for i in 0..n {
        if !ov[i] || keep[i] <= 0.0 {
            continue;
        }
        for k in 0..3 {
            let d = be[i * 3 + k] - bn[i * 3 + k];
            let soft = d.signum() * (d.abs() - afloor).max(0.0) * keep[i];
            albedo_energy += soft.abs() as f64;
            let v = 128.0 + 127.0 * (soft / range).clamp(-1.0, 1.0);
            albedo[i * 3 + k] = (v + 0.5).floor() as u8;
        }
    }

    // Mean relief change per region (and how much was left outside them).
    let mut sums = [[0.0f64; 2]; 22];
    uv_surfaces(inp.neutral_mesh, res, |i, p, nrm| {
        if !ov[i] {
            return;
        }
        let m = inp.frame.masks(p, nrm);
        for (k, r) in Region::ALL.iter().enumerate() {
            let wgt = m.get(*r) as f64;
            if wgt > 0.5 {
                sums[k][0] += dh[i].abs() as f64 * wgt;
                sums[k][1] += wgt;
            }
        }
    });
    let mut energy = serde_json::Map::new();
    for (k, r) in Region::ALL.iter().enumerate() {
        if sums[k][1] > 0.0 {
            energy.insert(r.name().into(), json!(sums[k][0] / sums[k][1]));
        }
    }
    let overlap = ov.iter().filter(|b| **b).count();
    let max_abs = dh.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    let mean = |(sum, count): (f64, u64)| if count > 0 { sum / count as f64 } else { 0.0 };
    let stats = json!({
        "overlap_texels": overlap,
        "exposure_gain": gain,
        "max_relief_delta": max_abs,
        "inside_relief_delta": mean(inside),
        "outside_relief_delta": mean(outside),
        "albedo_delta_sum": albedo_energy,
        "region_relief_delta": Value::Object(energy),
    });
    Output {
        normal,
        albedo,
        stats,
    }
}
