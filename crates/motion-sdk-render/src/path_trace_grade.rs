#![cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]

//! Film look post-processing pass applied around tone mapping: multi-mip HDR
//! bloom, subtle red halation, look contrast, lift/gain, cool-shadow /
//! warm-highlight split toning, saturation, vignette, and deterministic film
//! grain with 8-bit dithering.

use crate::denoise::AovBuffers;
use crate::linear_to_srgb;
use crate::path_trace_film::FilmToneMapping;

/// Parameters for the post-tone-mapping film look grade.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FilmGrade {
    /// When `false`, only exposure + tone mapping + sRGB encode run.
    pub enabled: bool,
    /// Perceptual look contrast around mid-grey (`1.0` = neutral).
    pub contrast: f32,
    /// Saturation multiplier around BT.709 luminance (`1.0` = neutral).
    pub saturation: f32,
    /// Shadow lift offset per RGB channel (`0.0` = neutral).
    pub lift: [f32; 3],
    /// Highlight gain multiplier per RGB channel (`1.0` = neutral).
    pub gain: [f32; 3],
    /// Cool-shadow / warm-highlight split toning strength (`0.0` = off).
    pub split_tone: f32,
    /// Linear shadow tint used by split toning.
    pub shadow_tint: [f32; 3],
    /// Linear highlight tint used by split toning.
    pub highlight_tint: [f32; 3],
    /// Multi-mip HDR bloom strength (`0.0` = off).
    pub bloom_strength: f32,
    /// Soft-knee luminance threshold for bloom in exposed HDR linear space.
    pub bloom_threshold: f32,
    /// Subtle red halation halo around bright highlights (`0.0` = off).
    pub halation: f32,
    /// Radial lens vignette strength (`0.0` = off).
    pub vignette: f32,
    /// Deterministic fine film grain amplitude (`0.0` = off).
    pub grain: f32,
    /// Seed for deterministic film grain and 8-bit dithering.
    pub seed: u32,
}

impl Default for FilmGrade {
    fn default() -> Self {
        Self {
            enabled: false,
            contrast: 1.0,
            saturation: 1.0,
            lift: [0.0; 3],
            gain: [1.0; 3],
            split_tone: 0.0,
            shadow_tint: [0.88, 0.95, 1.08],
            highlight_tint: [1.08, 1.01, 0.90],
            bloom_strength: 0.0,
            bloom_threshold: 1.2,
            halation: 0.0,
            vignette: 0.0,
            grain: 0.0,
            seed: 1,
        }
    }
}

impl FilmGrade {
    /// Tuned cinema look preset suitable for AgX renders.
    pub fn cinema() -> Self {
        Self {
            enabled: true,
            contrast: 1.08,
            saturation: 1.06,
            lift: [-0.004, -0.002, 0.004],
            gain: [1.03, 1.01, 0.97],
            split_tone: 0.22,
            shadow_tint: [0.86, 0.95, 1.12],
            highlight_tint: [1.10, 1.01, 0.88],
            bloom_strength: 0.14,
            bloom_threshold: 1.15,
            halation: 0.08,
            vignette: 0.22,
            grain: 0.011,
            seed: 7,
        }
    }
}

/// Apply exposure, optional multi-mip HDR bloom/halation, filmic tone mapping,
/// optional look grading, and sRGB quantization to tightly packed RGBA8.
pub fn tone_map_and_grade(
    aovs: &AovBuffers,
    exposure_stops: f32,
    mode: FilmToneMapping,
    grade: &FilmGrade,
) -> Vec<u8> {
    let w = aovs.width as usize;
    let h = aovs.height as usize;
    let len = w * h;
    let gain = exposure_stops.exp2();

    let mut hdr: Vec<[f32; 3]> = aovs
        .beauty
        .iter()
        .map(|px| {
            [
                sanitize_nonneg(px[0]) * gain,
                sanitize_nonneg(px[1]) * gain,
                sanitize_nonneg(px[2]) * gain,
            ]
        })
        .collect();

    if grade.enabled && (grade.bloom_strength > 0.0 || grade.halation > 0.0) && w >= 4 && h >= 4 {
        let bloom = compute_bloom(&hdr, w, h, grade.bloom_threshold.max(0.05));
        let bs = grade.bloom_strength.max(0.0);
        let hs = grade.halation.max(0.0);
        for (px, bl) in hdr.iter_mut().zip(&bloom) {
            px[0] += bl[0] * bs + bl[0] * 1.15 * hs;
            px[1] += bl[1] * bs + bl[1] * 0.28 * hs;
            px[2] += bl[2] * bs + bl[2] * 0.08 * hs;
        }
    }

    let mut out = Vec::with_capacity(len * 4);
    let aspect_x = if h > 0 { w as f32 / h as f32 } else { 1.0 };

    for y in 0..h {
        let ny = (y as f32 + 0.5) / h.max(1) as f32 * 2.0 - 1.0;
        for x in 0..w {
            let idx = y * w + x;
            let mut mapped = match mode {
                FilmToneMapping::Neutral => tm_neutral(hdr[idx]),
                FilmToneMapping::Aces => tm_aces(hdr[idx]),
                FilmToneMapping::Agx => tm_agx(hdr[idx]),
            };

            if grade.enabled {
                // Lift and gain.
                for c in 0..3 {
                    let v = mapped[c].clamp(0.0, 1.0);
                    mapped[c] = ((v + grade.lift[c] * (1.0 - v)) * grade.gain[c]).clamp(0.0, 1.0);
                }

                // Perceptual look contrast around mid-grey pivot.
                if (grade.contrast - 1.0).abs() > 1e-4 {
                    for ch in &mut mapped {
                        let p = ch.clamp(0.0, 1.0).powf(1.0 / 2.2);
                        let adj = ((p - 0.5) * grade.contrast + 0.5).clamp(0.0, 1.0);
                        *ch = adj.powf(2.2);
                    }
                }

                // Cool-shadow / warm-highlight split toning.
                let lum = luma(mapped).clamp(0.0, 1.0);
                if grade.split_tone > 1e-4 {
                    let sh_w = (1.0 - lum) * (1.0 - lum) * grade.split_tone;
                    let hi_w = lum * lum * grade.split_tone;
                    for c in 0..3 {
                        let tinted = mapped[c]
                            * (1.0 + (grade.shadow_tint[c] - 1.0) * sh_w)
                            * (1.0 + (grade.highlight_tint[c] - 1.0) * hi_w);
                        mapped[c] = tinted.clamp(0.0, 1.0);
                    }
                }

                // Saturation around BT.709 luminance.
                if (grade.saturation - 1.0).abs() > 1e-4 {
                    let l2 = luma(mapped);
                    for ch in &mut mapped {
                        *ch = (l2 + (*ch - l2) * grade.saturation).clamp(0.0, 1.0);
                    }
                }

                // Radial lens vignette.
                if grade.vignette > 1e-4 {
                    let nx = ((x as f32 + 0.5) / w.max(1) as f32 * 2.0 - 1.0) * (aspect_x * 0.72);
                    let r2 = nx * nx + ny * ny;
                    let t = ((r2 - 0.35) / (1.25 - 0.35)).clamp(0.0, 1.0);
                    let sm = t * t * (3.0 - 2.0 * t);
                    let vig = (1.0 - grade.vignette * sm).clamp(0.0, 1.0);
                    mapped[0] *= vig;
                    mapped[1] *= vig;
                    mapped[2] *= vig;
                }
            }

            let mut sr = linear_to_srgb(mapped[0].clamp(0.0, 1.0));
            let mut sg = linear_to_srgb(mapped[1].clamp(0.0, 1.0));
            let mut sb = linear_to_srgb(mapped[2].clamp(0.0, 1.0));

            if grade.enabled {
                let g1 = tri_noise(x as u32, y as u32, grade.seed);
                let g2 = tri_noise(x as u32, y as u32, grade.seed.wrapping_add(17));
                let grain_amp = grade.grain.max(0.0);
                let l_mid = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
                let grain_mask = 1.0 - (l_mid * 2.0 - 1.0).abs() * 0.45;
                let dither = g2 * (0.5 / 255.0);
                sr = (sr + g1 * grain_amp * grain_mask + dither).clamp(0.0, 1.0);
                sg = (sg + g1 * grain_amp * grain_mask + dither).clamp(0.0, 1.0);
                sb = (sb + g1 * grain_amp * grain_mask + dither).clamp(0.0, 1.0);
            }

            out.push((sr * 255.0 + 0.5) as u8);
            out.push((sg * 255.0 + 0.5) as u8);
            out.push((sb * 255.0 + 0.5) as u8);
            out.push(255);
        }
    }
    out
}

fn compute_bloom(hdr: &[[f32; 3]], w: usize, h: usize, threshold: f32) -> Vec<[f32; 3]> {
    let knee = threshold * 0.5;
    let mut base = vec![[0.0f32; 3]; w * h];
    for (dst, &src) in base.iter_mut().zip(hdr) {
        let l = luma(src);
        let soft = ((l - threshold + knee).clamp(0.0, 2.0 * knee)).powi(2) / (4.0 * knee + 1e-5);
        let contrib = soft.max(l - threshold).max(0.0);
        if l > 1e-5 && contrib > 0.0 {
            let s = (contrib / l).min(8.0);
            *dst = [src[0] * s, src[1] * s, src[2] * s];
        }
    }

    let mut mips: Vec<(usize, usize, Vec<[f32; 3]>)> = Vec::with_capacity(4);
    let mut cw = w;
    let mut ch = h;
    let mut cur = base;
    for _ in 0..4 {
        let nw = (cw / 2).max(1);
        let nh = (ch / 2).max(1);
        let down = downsample2(&cur, cw, ch, nw, nh);
        let blurred = blur_separable(&down, nw, nh);
        mips.push((nw, nh, blurred.clone()));
        cur = blurred;
        cw = nw;
        ch = nh;
        if cw <= 2 || ch <= 2 {
            break;
        }
    }

    let mut acc = vec![[0.0f32; 3]; w * h];
    let inv_n = 1.0 / mips.len().max(1) as f32;
    for (mw, mh, buf) in &mips {
        for y in 0..h {
            let v = (y as f32 + 0.5) / h as f32 * *mh as f32 - 0.5;
            let y0 = (v.floor() as isize).clamp(0, *mh as isize - 1) as usize;
            let y1 = (y0 + 1).min(*mh - 1);
            let fy = (v - y0 as f32).clamp(0.0, 1.0);
            for x in 0..w {
                let u = (x as f32 + 0.5) / w as f32 * *mw as f32 - 0.5;
                let x0 = (u.floor() as isize).clamp(0, *mw as isize - 1) as usize;
                let x1 = (x0 + 1).min(*mw - 1);
                let fx = (u - x0 as f32).clamp(0.0, 1.0);
                let c00 = buf[y0 * *mw + x0];
                let c10 = buf[y0 * *mw + x1];
                let c01 = buf[y1 * *mw + x0];
                let c11 = buf[y1 * *mw + x1];
                let dst = &mut acc[y * w + x];
                for c in 0..3 {
                    let top = c00[c] + (c10[c] - c00[c]) * fx;
                    let bot = c01[c] + (c11[c] - c01[c]) * fx;
                    dst[c] += (top + (bot - top) * fy) * inv_n;
                }
            }
        }
    }
    acc
}

fn downsample2(src: &[[f32; 3]], sw: usize, sh: usize, dw: usize, dh: usize) -> Vec<[f32; 3]> {
    let mut out = vec![[0.0f32; 3]; dw * dh];
    for y in 0..dh {
        let sy0 = (y * 2).min(sh - 1);
        let sy1 = (sy0 + 1).min(sh - 1);
        for x in 0..dw {
            let sx0 = (x * 2).min(sw - 1);
            let sx1 = (sx0 + 1).min(sw - 1);
            let a = src[sy0 * sw + sx0];
            let b = src[sy0 * sw + sx1];
            let c = src[sy1 * sw + sx0];
            let d = src[sy1 * sw + sx1];
            out[y * dw + x] = [
                (a[0] + b[0] + c[0] + d[0]) * 0.25,
                (a[1] + b[1] + c[1] + d[1]) * 0.25,
                (a[2] + b[2] + c[2] + d[2]) * 0.25,
            ];
        }
    }
    out
}

fn blur_separable(src: &[[f32; 3]], w: usize, h: usize) -> Vec<[f32; 3]> {
    const K: [f32; 5] = [0.0625, 0.25, 0.375, 0.25, 0.0625];
    let mut tmp = vec![[0.0f32; 3]; w * h];
    let mut out = vec![[0.0f32; 3]; w * h];
    for y in 0..h {
        for x in 0..w {
            let mut s = [0.0f32; 3];
            for (i, &wt) in K.iter().enumerate() {
                let sx = (x as isize + i as isize - 2).clamp(0, w as isize - 1) as usize;
                let p = src[y * w + sx];
                s[0] += p[0] * wt;
                s[1] += p[1] * wt;
                s[2] += p[2] * wt;
            }
            tmp[y * w + x] = s;
        }
    }
    for y in 0..h {
        for x in 0..w {
            let mut s = [0.0f32; 3];
            for (i, &wt) in K.iter().enumerate() {
                let sy = (y as isize + i as isize - 2).clamp(0, h as isize - 1) as usize;
                let p = tmp[sy * w + x];
                s[0] += p[0] * wt;
                s[1] += p[1] * wt;
                s[2] += p[2] * wt;
            }
            out[y * w + x] = s;
        }
    }
    out
}

#[inline]
fn tri_noise(x: u32, y: u32, seed: u32) -> f32 {
    let h1 = hash_u32(x.wrapping_mul(374_761_393) ^ y.wrapping_mul(668_265_263) ^ seed);
    let h2 = hash_u32(h1.wrapping_add(0x9e37_79b9));
    let u1 = h1 as f32 * (1.0 / 4_294_967_296.0);
    let u2 = h2 as f32 * (1.0 / 4_294_967_296.0);
    u1 + u2 - 1.0
}

#[inline]
fn hash_u32(mut x: u32) -> u32 {
    x ^= x >> 16;
    x = x.wrapping_mul(0x7feb_352d);
    x ^= x >> 15;
    x = x.wrapping_mul(0x846c_a68b);
    x ^ (x >> 16)
}

#[inline]
fn luma(c: [f32; 3]) -> f32 {
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

#[inline]
fn sanitize_nonneg(x: f32) -> f32 {
    if x.is_finite() {
        x.max(0.0)
    } else {
        0.0
    }
}

fn tm_neutral(c: [f32; 3]) -> [f32; 3] {
    [
        c[0] / (1.0 + c[0]),
        c[1] / (1.0 + c[1]),
        c[2] / (1.0 + c[2]),
    ]
}

fn tm_aces(c: [f32; 3]) -> [f32; 3] {
    let f = |x: f32| {
        let a = 2.51;
        let b = 0.03;
        let cc = 2.43;
        let d = 0.59;
        let e = 0.14;
        ((x * (a * x + b)) / (x * (cc * x + d) + e)).clamp(0.0, 1.0)
    };
    [f(c[0]), f(c[1]), f(c[2])]
}

fn tm_agx(c_in: [f32; 3]) -> [f32; 3] {
    let mut r = 0.842_479_06 * c_in[0] + 0.078_433_6 * c_in[1] + 0.079_223_75 * c_in[2];
    let mut g = 0.042_328_24 * c_in[0] + 0.878_468_64 * c_in[1] + 0.079_166_13 * c_in[2];
    let mut b = 0.042_375_65 * c_in[0] + 0.078_433_6 * c_in[1] + 0.879_143 * c_in[2];

    let min_ev = -12.473_93_f32;
    let max_ev = 4.026_069_f32;
    let curve = |v: f32| {
        let x = ((v.max(1e-10).log2() - min_ev) / (max_ev - min_ev)).clamp(0.0, 1.0);
        let x2 = x * x;
        let x4 = x2 * x2;
        (15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x
            - 0.00232)
            .clamp(0.0, 1.0)
    };
    r = curve(r);
    g = curve(g);
    b = curve(b);

    let or = 1.196_879 * r - 0.098_020_88 * g - 0.099_029_75 * b;
    let og = -0.052_896_85 * r + 1.151_903_1 * g - 0.098_961_18 * b;
    let ob = -0.052_971_64 * r - 0.098_043_45 * g + 1.151_073_7 * b;
    [
        or.max(0.0).powf(2.2).clamp(0.0, 1.0),
        og.max(0.0).powf(2.2).clamp(0.0, 1.0),
        ob.max(0.0).powf(2.2).clamp(0.0, 1.0),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cinema_grade_blooms_highlights_and_vignettes_corners() {
        let (w, h) = (32u32, 32u32);
        let mut aovs = AovBuffers::new(w, h);
        for y in 0..h {
            for x in 0..w {
                let i = (y * w + x) as usize;
                let center = (14..=17).contains(&x) && (14..=17).contains(&y);
                aovs.beauty[i] = if center {
                    [8.0, 7.5, 7.0]
                } else {
                    [0.35, 0.35, 0.35]
                };
            }
        }
        let plain = tone_map_and_grade(&aovs, 0.0, FilmToneMapping::Agx, &FilmGrade::default());
        let graded = tone_map_and_grade(&aovs, 0.0, FilmToneMapping::Agx, &FilmGrade::cinema());
        // Neighboring pixel near bright core should receive bloom + red-biased halation.
        let near = ((14 * w + 12) * 4) as usize;
        assert!(
            graded[near] > plain[near],
            "expected bloom lift near bright core: plain={} graded={}",
            plain[near],
            graded[near]
        );
        // Corner should be darkened by vignette.
        assert!(
            graded[0] < plain[0],
            "expected vignette darkening at corner: plain={} graded={}",
            plain[0],
            graded[0]
        );
    }
}
