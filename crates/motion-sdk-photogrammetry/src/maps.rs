//! Skin maps derived from the albedo and the face regions.
//!
//! - Detail normal: a multi-band high-pass of the albedo's luminance
//!   relative to its local mean (dark reads as deep), plus seeded pores
//!   (denser on the nose and cheeks, none on the lips) and vertical lip
//!   creases, turned into a tangent-space normal with Scharr gradients.
//! - Roughness: per-region values (oily T-zone, glossy lips, matte cheeks)
//!   roughened in pores and creases.
//! - Thickness: white where the head is thin (inward ray casts per vertex),
//!   screen-blended with a prior for ears, nose and lips.
//! - Lip mask: the lip region refined by how much redder than the
//!   surrounding skin each texel is.

use std::collections::BTreeMap;

use serde_json::{json, Value};

use crate::image::{blur_masked, encode_normal, luminance, oklab_a, push_pull, scharr, to_u8, Rgb};
use crate::mesh::{vertex_thickness, HeadMesh};
use crate::raster::uv_raster;
use crate::recipe::MapParams;
use crate::regions::{FaceFrame, Region};
use crate::smoothstep;

/// Default roughness per region, applied in this order over 0.5.
pub const DEFAULT_ROUGHNESS: [(Region, f32); 16] = [
    (Region::Neck, 0.5),
    (Region::Scalp, 0.6),
    (Region::EarLeft, 0.5),
    (Region::EarRight, 0.5),
    (Region::CheekLeft, 0.56),
    (Region::CheekRight, 0.56),
    (Region::UnderEyeLeft, 0.48),
    (Region::UnderEyeRight, 0.48),
    (Region::Chin, 0.45),
    (Region::Perioral, 0.5),
    (Region::Forehead, 0.4),
    (Region::TZone, 0.36),
    (Region::Glabella, 0.38),
    (Region::BunnyLines, 0.36),
    (Region::Nose, 0.33),
    (Region::Lips, 0.28),
];

/// Pore density per region (others 0.5).
fn pore_density(r: Region) -> f32 {
    match r {
        Region::Nose | Region::TZone | Region::BunnyLines => 1.0,
        Region::CheekLeft | Region::CheekRight => 0.9,
        Region::Forehead | Region::Glabella | Region::Chin => 0.7,
        Region::NasolabialLeft | Region::NasolabialRight => 0.8,
        Region::UnderEyeLeft | Region::UnderEyeRight => 0.25,
        Region::EarLeft | Region::EarRight | Region::Scalp => 0.2,
        Region::Lips => 0.0,
        _ => 0.5,
    }
}

/// Translucency prior per region.
fn thin_prior(r: Region) -> f32 {
    match r {
        Region::EarLeft | Region::EarRight => 0.85,
        Region::Lips => 0.55,
        Region::Nose => 0.5,
        Region::UnderEyeLeft | Region::UnderEyeRight => 0.35,
        Region::CheekLeft | Region::CheekRight | Region::Perioral => 0.3,
        _ => 0.0,
    }
}

pub struct Input<'a> {
    pub mesh: &'a HeadMesh,
    pub frame: &'a FaceFrame,
    /// Linear albedo, decoded from `albedo.png`.
    pub albedo: &'a Rgb,
    /// `coverage.png` as RGBA: R inside the UV layout, G seen by a view.
    pub coverage: &'a [u8],
    pub res: u32,
    pub params: &'a MapParams,
    pub seed: u64,
    /// Also make the left/right map for one-sided wrinkle drivers.
    pub sides: bool,
}

pub struct Output {
    /// RGB.
    pub normal: Vec<u8>,
    /// Grey.
    pub roughness: Vec<u8>,
    /// RGB: G roughness, B metal (0).
    pub metallic_roughness: Vec<u8>,
    /// Grey, white = thin.
    pub thickness: Vec<u8>,
    /// Grey.
    pub lip_mask: Vec<u8>,
    /// Grey, white = subject's left.
    pub sides: Option<Vec<u8>>,
    pub stats: Value,
}

/// Per-texel values from the face regions, gathered in one pass.
struct Fields {
    rough: Vec<f32>,
    pores: Vec<f32>,
    thin_prior: Vec<f32>,
    thin_geo: Vec<f32>,
    lips: Vec<f32>,
    perioral: Vec<f32>,
    crease: Vec<f32>,
    left: Vec<f32>,
}

fn splitmix(mut x: u64) -> u64 {
    x = x.wrapping_add(0x9E37_79B9_7F4A_7C15);
    let mut z = x;
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

fn unit(h: u64, k: u32) -> f32 {
    ((splitmix(h ^ (k as u64).wrapping_mul(0xD6E8_FEB8_6659_FD93)) >> 40) as f32)
        / (1u64 << 24) as f32
}

/// Pore relief at texel `(x, y)`: negative where a pore is.
fn pore_at(seed: u64, x: f32, y: f32, cell: f32, density: f32) -> f32 {
    if density <= 0.0 {
        return 0.0;
    }
    let (cx, cy) = ((x / cell).floor() as i64, (y / cell).floor() as i64);
    let mut depth = 0.0f32;
    for dy in -1..=1 {
        for dx in -1..=1 {
            let (ix, iy) = (cx + dx, cy + dy);
            let h = splitmix(
                seed ^ (ix as u64).wrapping_mul(0x9E37_79B1)
                    ^ (iy as u64).wrapping_mul(0x85EB_CA77_C2B2_AE63),
            );
            if unit(h, 0) >= density {
                continue;
            }
            let px = (ix as f32 + 0.15 + 0.7 * unit(h, 1)) * cell;
            let py = (iy as f32 + 0.15 + 0.7 * unit(h, 2)) * cell;
            let r = cell * (0.22 + 0.18 * unit(h, 3));
            let d = ((x - px) * (x - px) + (y - py) * (y - py)).sqrt();
            if d < r {
                let t = 1.0 - (d / r) * (d / r);
                depth = depth.max((0.5 + 0.5 * unit(h, 4)) * t * t);
            }
        }
    }
    -depth
}

fn gather(inp: &Input) -> Fields {
    let res = inp.res;
    let n = (res * res) as usize;
    let p = inp.params;
    let mut rough_by: BTreeMap<Region, f32> = DEFAULT_ROUGHNESS.iter().copied().collect();
    for (r, v) in &p.roughness {
        rough_by.insert(*r, v.clamp(0.0, 1.0));
    }
    let order: Vec<(Region, f32)> = DEFAULT_ROUGHNESS
        .iter()
        .map(|(r, _)| (*r, rough_by[r]))
        .chain(
            p.roughness
                .iter()
                .filter(|(r, _)| !DEFAULT_ROUGHNESS.iter().any(|(d, _)| d == *r))
                .map(|(r, v)| (*r, v.clamp(0.0, 1.0))),
        )
        .collect();
    let thin = vertex_thickness(inp.mesh, p.thickness_depth * inp.frame.iod);
    let cell = 6.0 * p.pore_size * res as f32 / 4096.0;
    let pore_fade = smoothstep(1.5, 3.0, cell as f64) as f32;
    let mut f = Fields {
        rough: vec![0.5; n],
        pores: vec![0.0; n],
        thin_prior: vec![0.0; n],
        thin_geo: vec![0.0; n],
        lips: vec![0.0; n],
        perioral: vec![0.0; n],
        crease: vec![0.0; n],
        left: vec![0.0; n],
    };
    let seed = splitmix(inp.seed ^ 0x504F_5245);
    uv_raster(inp.mesh, res, |i, t, b| {
        let (pos, nrm) = inp.mesh.surface(t, b);
        let m = inp.frame.masks(pos, nrm);
        let mut rough = 0.5f32;
        for (r, v) in &order {
            let w = m.get(*r);
            rough += (v - rough) * w;
        }
        let mut density = 0.5f32;
        let mut prior = 0.0f32;
        for r in Region::ALL {
            let w = m.get(r);
            density += (pore_density(r) - density) * w;
            prior = prior.max(thin_prior(r) * w);
        }
        let tri = inp.mesh.tris[t];
        let tg = thin[tri[0] as usize] * b[0] as f32
            + thin[tri[1] as usize] * b[1] as f32
            + thin[tri[2] as usize] * b[2] as f32;
        let (x, y) = ((i as u32 % res) as f32 + 0.5, (i as u32 / res) as f32 + 0.5);
        f.rough[i] = rough;
        f.pores[i] = if pore_fade > 0.0 {
            pore_at(seed, x, y, cell.max(1.0), density) * pore_fade
        } else {
            0.0
        };
        f.thin_prior[i] = prior;
        f.thin_geo[i] = tg;
        let lips = m.get(Region::Lips);
        f.lips[i] = lips;
        f.perioral[i] = m.get(Region::Perioral);
        // Vertical creases across the lips, about 0.045 inter-ocular
        // distances apart, with a seeded phase per crease.
        let q = inp.frame.local(pos);
        let k = (q.x / 0.045).floor() as i64;
        let jitter = unit(splitmix(seed ^ 0x4C49_5053 ^ k as u64), 0) as f64 * 0.4 - 0.2;
        let phase = q.x / 0.045 - k as f64 - 0.5 - jitter;
        let line = 1.0 - smoothstep(0.0, 0.18, phase.abs());
        f.crease[i] = (lips as f64 * line) as f32;
        f.left[i] = inp.frame.left(pos) as f32;
    });
    f
}

pub fn bake(inp: &Input) -> Output {
    let res = inp.res;
    let (w, h) = (res as usize, res as usize);
    let n = w * h;
    let p = inp.params;
    let scale = res as f64 / 1024.0;
    let in_uv: Vec<bool> = (0..n).map(|i| inp.coverage[i * 4] > 127).collect();
    let seen: Vec<bool> = (0..n)
        .map(|i| in_uv[i] && inp.coverage[i * 4 + 1] > 0)
        .collect();
    let mask: Vec<f32> = in_uv.iter().map(|b| if *b { 1.0 } else { 0.0 }).collect();
    let f = gather(inp);

    // Relief from luminance: three bands relative to the local mean.
    let lum: Vec<f32> = inp.albedo.px.iter().map(|c| luminance(*c)).collect();
    let b1 = blur_masked(&lum, 1, &mask, res, res, 0.75 * scale);
    let b2 = blur_masked(&lum, 1, &mask, res, res, 1.5 * scale);
    let b3 = blur_masked(&lum, 1, &mask, res, res, 3.0 * scale);
    let mut relief = vec![0.0f32; n];
    let mut rms = 0.0f64;
    let mut count = 0u64;
    for i in 0..n {
        if !in_uv[i] {
            continue;
        }
        let base = b3[i] + 0.02;
        let detail = (0.5 * (lum[i] - b1[i]) + (b1[i] - b2[i]) + (b2[i] - b3[i])) / base;
        let d = (detail * p.detail_strength).clamp(-0.5, 0.5);
        let micro = p.pore_strength * 0.05 * f.pores[i] - p.lip_creases * 0.06 * f.crease[i];
        relief[i] = d + micro;
        rms += (d * d) as f64;
        count += 1;
    }
    let relief_rms = if count > 0 {
        (rms / count as f64).sqrt()
    } else {
        0.0
    };
    push_pull(&mut relief, 1, &in_uv, res, res);
    let ones = vec![1.0f32; n];
    let strength = p.normal_strength * scale as f32;
    let mut normal = vec![0u8; n * 3];
    for y in 0..h {
        for x in 0..w {
            let (gx, gy) = scharr(&relief, &ones, w, h, x, y);
            let px = encode_normal(gx, gy, strength);
            normal[(y * w + x) * 3..(y * w + x) * 3 + 3].copy_from_slice(&px);
        }
    }

    // Roughness, roughened in cavities.
    let mut rough = vec![0.0f32; n];
    for i in 0..n {
        if !in_uv[i] {
            continue;
        }
        let cavity = (-(p.pore_strength * 0.05 * f.pores[i] - p.lip_creases * 0.06 * f.crease[i]))
            .max(0.0)
            * 4.0;
        let fine = (0.5 * (lum[i] - b1[i]) / (b3[i] + 0.02)).abs();
        rough[i] = (f.rough[i] + p.micro_roughness * (0.3 * cavity + 0.15 * fine)).clamp(0.04, 1.0);
    }
    push_pull(&mut rough, 1, &in_uv, res, res);

    // Thickness: screen blend of the ray-cast and region estimates.
    let mut thick = vec![0.0f32; n];
    for i in 0..n {
        if in_uv[i] {
            thick[i] = 1.0 - (1.0 - f.thin_geo[i]) * (1.0 - f.thin_prior[i]);
        }
    }
    push_pull(&mut thick, 1, &in_uv, res, res);

    // Lip mask: the lip prior refined by redness against nearby skin.
    let a: Vec<f32> = inp.albedo.px.iter().map(|c| oklab_a(*c)).collect();
    let (mut skin_a, mut skin_w, mut lip_a, mut lip_w) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    for i in 0..n {
        if !seen[i] {
            continue;
        }
        let pw = f.perioral[i] as f64;
        skin_a += a[i] as f64 * pw;
        skin_w += pw;
        let lw = if f.lips[i] > 0.9 { 1.0 } else { 0.0 };
        lip_a += a[i] as f64 * lw;
        lip_w += lw;
    }
    let skin_a = if skin_w > 0.0 { skin_a / skin_w } else { 0.0 };
    let lip_a = if lip_w > 0.0 { lip_a / lip_w } else { skin_a };
    let contrast = lip_a - skin_a;
    let mut lip = vec![0.0f32; n];
    for i in 0..n {
        if !in_uv[i] {
            continue;
        }
        let refine = if contrast > 0.01 && seen[i] {
            smoothstep(skin_a, skin_a + 0.6 * contrast, a[i] as f64) as f32
        } else {
            1.0
        };
        lip[i] = f.lips[i] * (0.35 + 0.65 * refine);
    }
    let mut lip = blur_masked(&lip, 1, &mask, res, res, scale);
    push_pull(&mut lip, 1, &in_uv, res, res);

    let mut left = f.left.clone();
    push_pull(&mut left, 1, &in_uv, res, res);

    let rough8: Vec<u8> = rough.iter().map(|v| to_u8(*v)).collect();
    let mr: Vec<u8> = rough8.iter().flat_map(|g| [255, *g, 0]).collect();

    // Per-region means over seen texels, on a sparse grid so the stats stay
    // cheap and comparable across resolutions.
    let mut sums = [[0.0f64; 3]; 22];
    let step = (res / 128).max(1) as usize;
    uv_raster(inp.mesh, res, |i, t, b| {
        let (x, y) = (i % w, i / w);
        if x % step != 0 || y % step != 0 || !seen[i] {
            return;
        }
        let (pos, nrm) = inp.mesh.surface(t, b);
        let m = inp.frame.masks(pos, nrm);
        for (k, r) in Region::ALL.iter().enumerate() {
            let wgt = m.get(*r) as f64;
            if wgt > 0.5 {
                sums[k][0] += rough[i] as f64 * wgt;
                sums[k][1] += thick[i] as f64 * wgt;
                sums[k][2] += wgt;
            }
        }
    });
    let mut region_stats = serde_json::Map::new();
    for (k, r) in Region::ALL.iter().enumerate() {
        let s = sums[k];
        if s[2] > 0.0 {
            region_stats.insert(
                r.name().into(),
                json!({ "roughness": s[0] / s[2], "thickness": s[1] / s[2] }),
            );
        }
    }
    let lip_area = lip
        .iter()
        .zip(&in_uv)
        .filter(|(v, u)| **u && **v > 0.5)
        .count();
    let stats = json!({
        "relief_rms": relief_rms,
        "pores": f.pores.iter().any(|v| *v < 0.0),
        "lip_texels": lip_area,
        "lip_redness": contrast,
        "regions": Value::Object(region_stats),
    });
    Output {
        normal,
        roughness: rough8,
        metallic_roughness: mr,
        thickness: thick.iter().map(|v| to_u8(*v)).collect(),
        lip_mask: lip.iter().map(|v| to_u8(*v)).collect(),
        sides: inp.sides.then(|| left.iter().map(|v| to_u8(*v)).collect()),
        stats,
    }
}
