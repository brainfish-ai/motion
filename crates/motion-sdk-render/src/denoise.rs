#![cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]

//! Denoising pipeline for path-traced HDR frames with albedo and normal AOV
//! guides.
//!
//! Includes:
//! - A pure-Rust, zero-dependency, edge-stopping A-Trous wavelet denoiser
//!   (Dammertz et al., 2010), parallelized deterministically with `rayon`.
//! - An optional external Intel Open Image Denoise (Apache-2.0) backend that
//!   invokes `oidnDenoise` (or `MOTION_OIDN_PATH`) over binary PFM HDR buffers
//!   without `unsafe` code or mandatory link dependencies.
//!
//! AOV layout conventions follow the path-tracer architecture adapted from
//! `mechanical-evolution` (MIT License, Copyright (c) 2026 pradeepxkapoor).

use std::fmt;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::Command;
use std::str::FromStr;
use std::sync::atomic::{AtomicU64, Ordering};

use rayon::prelude::*;

/// Which denoiser backend to execute.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum DenoiserBackend {
    /// Use Intel Open Image Denoise (`oidnDenoise`) when available on the host,
    /// falling back to the built-in pure-Rust A-Trous wavelet denoiser.
    #[default]
    Auto,
    /// Require Intel Open Image Denoise (`oidnDenoise`).
    Oidn,
    /// Use the built-in pure-Rust edge-stopping A-Trous wavelet denoiser.
    Atrous,
    /// Disable denoising and return the raw accumulated HDR beauty buffer.
    None,
}

impl fmt::Display for DenoiserBackend {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Auto => write!(f, "auto"),
            Self::Oidn => write!(f, "oidn"),
            Self::Atrous => write!(f, "atrous"),
            Self::None => write!(f, "none"),
        }
    }
}

impl FromStr for DenoiserBackend {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "auto" => Ok(Self::Auto),
            "oidn" => Ok(Self::Oidn),
            "atrous" | "a-trous" | "wavelet" => Ok(Self::Atrous),
            "none" | "off" => Ok(Self::None),
            other => Err(format!(
                "unknown denoiser '{other}'; expected auto, oidn, atrous, or none"
            )),
        }
    }
}

/// Parameters controlling the denoiser.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DenoiseConfig {
    /// Backend selection.
    pub backend: DenoiserBackend,
    /// Number of A-Trous wavelet passes (each doubles the kernel stride).
    pub passes: u32,
    /// Color/luminance edge-stopping sensitivity for the A-Trous filter.
    pub phi_color: f32,
    /// Surface normal edge-stopping sensitivity (smaller preserves sharper creases).
    pub phi_normal: f32,
    /// Albedo edge-stopping sensitivity (smaller preserves sharper texture edges).
    pub phi_albedo: f32,
    /// Relative depth edge-stopping sensitivity (smaller preserves sharper silhouettes).
    pub phi_depth: f32,
    /// Use the per-pixel variance AOV (when present) to adapt color edge-stopping.
    pub use_variance: bool,
}

impl Default for DenoiseConfig {
    fn default() -> Self {
        Self {
            backend: DenoiserBackend::Auto,
            passes: 5,
            phi_color: 1.5,
            phi_normal: 0.25,
            phi_albedo: 0.18,
            phi_depth: 0.08,
            use_variance: true,
        }
    }
}

/// Linear HDR beauty buffer and auxiliary AOV guides used by denoisers.
/// Row 0 is the top of the image.
#[derive(Debug, Clone, PartialEq)]
pub struct AovBuffers {
    pub width: u32,
    pub height: u32,
    /// Linear HDR beauty radiance (`width * height`).
    pub beauty: Vec<[f32; 3]>,
    /// Linear surface albedo guide in `[0, 1]` (`width * height`).
    pub albedo: Vec<[f32; 3]>,
    /// World-space surface normal guide; `[0, 0, 0]` marks sky/background.
    pub normal: Vec<[f32; 3]>,
    /// Optional linear camera-space hit distance (`width * height`); empty skips
    /// depth edge-stopping. Large values (e.g. `1e5`) mark sky/background.
    pub depth: Vec<f32>,
    /// Optional per-pixel luminance variance (`width * height`); empty uses
    /// standard fixed-width color edge-stopping.
    pub variance: Vec<f32>,
}

impl AovBuffers {
    /// Allocate zeroed beauty/albedo/normal buffers for a `width x height` frame.
    pub fn new(width: u32, height: u32) -> Self {
        let len = width as usize * height as usize;
        Self {
            width,
            height,
            beauty: vec![[0.0; 3]; len],
            albedo: vec![[0.0; 3]; len],
            normal: vec![[0.0; 3]; len],
            depth: Vec::new(),
            variance: Vec::new(),
        }
    }

    /// Check that all populated buffers have length `width * height`.
    pub fn validate(&self) -> Result<(), String> {
        let expected = self.width as usize * self.height as usize;
        if self.width == 0 || self.height == 0 {
            return Err("AOV dimensions must be positive".into());
        }
        if self.beauty.len() != expected
            || self.albedo.len() != expected
            || self.normal.len() != expected
        {
            return Err(format!(
                "AOV length mismatch: expected {expected}, got beauty={} albedo={} normal={}",
                self.beauty.len(),
                self.albedo.len(),
                self.normal.len()
            ));
        }
        if !self.depth.is_empty() && self.depth.len() != expected {
            return Err(format!(
                "AOV depth length mismatch: expected {expected}, got {}",
                self.depth.len()
            ));
        }
        if !self.variance.is_empty() && self.variance.len() != expected {
            return Err(format!(
                "AOV variance length mismatch: expected {expected}, got {}",
                self.variance.len()
            ));
        }
        Ok(())
    }
}

/// Run the configured denoiser on `aovs`.
/// Returns `(denoised_beauty, backend_used)`.
pub fn denoise(
    aovs: &AovBuffers,
    cfg: &DenoiseConfig,
) -> Result<(Vec<[f32; 3]>, DenoiserBackend), String> {
    aovs.validate()?;
    match cfg.backend {
        DenoiserBackend::None => Ok((aovs.beauty.clone(), DenoiserBackend::None)),
        DenoiserBackend::Atrous => Ok((denoise_atrous(aovs, cfg), DenoiserBackend::Atrous)),
        DenoiserBackend::Oidn => Ok((denoise_oidn(aovs)?, DenoiserBackend::Oidn)),
        DenoiserBackend::Auto => {
            if let Some(bin) = find_oidn_binary() {
                if let Ok(out) = denoise_oidn_with_bin(aovs, &bin) {
                    return Ok((out, DenoiserBackend::Oidn));
                }
            }
            Ok((denoise_atrous(aovs, cfg), DenoiserBackend::Atrous))
        }
    }
}

/// Returns `true` when the optional `oidnDenoise` executable is found.
pub fn is_oidn_available() -> bool {
    find_oidn_binary().is_some()
}

/// Locate `oidnDenoise` via `MOTION_OIDN_PATH` or `PATH`.
fn find_oidn_binary() -> Option<PathBuf> {
    if let Some(explicit) = std::env::var_os("MOTION_OIDN_PATH") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }
    let path_var = std::env::var_os("PATH")?;
    let candidates: &[&str] = if cfg!(windows) {
        &["oidnDenoise.exe", "oidnDenoise.cmd", "oidnDenoise"]
    } else {
        &["oidnDenoise"]
    };
    for dir in std::env::split_paths(&path_var) {
        for name in candidates {
            let p = dir.join(name);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

/// Pure-Rust edge-stopping A-Trous wavelet denoiser guided by albedo, normal,
/// optional linear depth, and optional per-pixel luminance variance AOVs.
/// Deterministic across thread counts.
pub fn denoise_atrous(aovs: &AovBuffers, cfg: &DenoiseConfig) -> Vec<[f32; 3]> {
    let w = aovs.width as usize;
    let h = aovs.height as usize;
    let passes = cfg.passes.clamp(1, 8);
    let len = w * h;

    let mut current: Vec<[f32; 3]> = aovs.beauty.iter().copied().map(sanitize_rgb).collect();
    let mut next = vec![[0.0f32; 3]; len];

    // 5-tap B3 cubic wavelet weights: [1/16, 1/4, 3/8, 1/4, 1/16].
    const KERNEL: [f32; 5] = [1.0 / 16.0, 4.0 / 16.0, 6.0 / 16.0, 4.0 / 16.0, 1.0 / 16.0];
    let inv_phi_n2 = 1.0 / (cfg.phi_normal.max(1e-4) * cfg.phi_normal.max(1e-4));
    let inv_phi_a2 = 1.0 / (cfg.phi_albedo.max(1e-4) * cfg.phi_albedo.max(1e-4));
    let inv_phi_z2 = 1.0 / (cfg.phi_depth.max(1e-4) * cfg.phi_depth.max(1e-4));
    let has_depth = aovs.depth.len() == len;
    let has_var = cfg.use_variance && aovs.variance.len() == len;

    // Pre-smooth the variance estimate with a 3x3 Gaussian so isolated firefly
    // samples do not punch holes in the edge-stopping weights.
    let mut var_cur: Vec<f32> = if has_var {
        aovs.variance
            .iter()
            .map(|&v| if v.is_finite() && v > 0.0 { v } else { 0.0 })
            .collect()
    } else {
        Vec::new()
    };
    let mut var_next: Vec<f32> = if has_var { vec![0.0; len] } else { Vec::new() };
    if has_var {
        const G3: [f32; 3] = [0.25, 0.5, 0.25];
        let v_src = &var_cur;
        var_next.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
            let yi = y as isize;
            for (x, out_v) in row.iter_mut().enumerate() {
                let xi = x as isize;
                let mut s = 0.0f32;
                for (ky, &wy) in G3.iter().enumerate() {
                    let sy = (yi + ky as isize - 1).clamp(0, h as isize - 1) as usize;
                    for (kx, &wx) in G3.iter().enumerate() {
                        let sx = (xi + kx as isize - 1).clamp(0, w as isize - 1) as usize;
                        s += v_src[sy * w + sx] * (wx * wy);
                    }
                }
                *out_v = s;
            }
        });
        std::mem::swap(&mut var_cur, &mut var_next);
    }

    let base_phi_c = cfg.phi_color.max(1e-3);

    for pass in 0..passes {
        let step = 1isize << pass;
        let phi_c = base_phi_c * 0.5f32.powi(pass as i32);
        let inv_phi_c2 = 1.0 / (phi_c * phi_c);
        let var_scale = (base_phi_c * 1.15).max(0.1) * 0.72f32.powi(pass as i32);
        let src = &current;
        let albedo = &aovs.albedo;
        let normal = &aovs.normal;
        let depth = &aovs.depth;
        let var_ref = &var_cur;

        next.par_chunks_mut(w).enumerate().for_each(|(y, row_out)| {
            let yi = y as isize;
            for (x, out_px) in row_out.iter_mut().enumerate() {
                let xi = x as isize;
                let idx = y * w + x;
                let c0 = src[idx];
                let a0 = albedo[idx];
                let n0 = normal[idx];
                let sky0 = normal_is_zero(n0);
                let d0 = if has_depth {
                    let d = depth[idx];
                    if d.is_finite() && d > 0.0 {
                        d
                    } else {
                        1e5
                    }
                } else {
                    0.0
                };

                // Compress HDR range during distance evaluation so highlights
                // retain edge sharpness without creating NaN/Inf weights.
                let c0_tm = tonemap_weight(c0);
                let lum0 = luma(c0_tm);
                let sigma_l = if has_var {
                    let v0 = var_ref[idx].max(0.0);
                    // Compress variance with the same HDR mapping scale as c0_tm.
                    let hdr_m = c0[0].max(c0[1]).max(c0[2]);
                    let s = 1.0 / (1.0 + hdr_m);
                    ((v0.sqrt() * s) * var_scale).max(0.008)
                } else {
                    0.0
                };

                let mut sum = [0.0f32; 3];
                let mut w_sum = 0.0f32;

                for (ky, &wy) in KERNEL.iter().enumerate() {
                    let sy = (yi + (ky as isize - 2) * step).clamp(0, h as isize - 1) as usize;
                    let row_base = sy * w;
                    for (kx, &wx) in KERNEL.iter().enumerate() {
                        let sx = (xi + (kx as isize - 2) * step).clamp(0, w as isize - 1) as usize;
                        let q = row_base + sx;
                        let cq = src[q];
                        let aq = albedo[q];
                        let nq = normal[q];
                        let skyq = normal_is_zero(nq);

                        if sky0 != skyq {
                            continue;
                        }

                        let k = wx * wy;
                        let cq_tm = tonemap_weight(cq);
                        let lum_d = lum0 - luma(cq_tm);
                        let w_c = if has_var {
                            let w_lum = (-lum_d.abs() / sigma_l).exp();
                            let w_chr = (-sq_dist3(c0_tm, cq_tm) * 0.5 * inv_phi_c2).exp();
                            w_lum * w_chr
                        } else {
                            let cd = sq_dist3(c0_tm, cq_tm) * 0.5 + lum_d * lum_d * 0.5;
                            (-cd * inv_phi_c2).exp()
                        };

                        let w_n = if sky0 {
                            1.0
                        } else {
                            let nd = (1.0 - dot3(n0, nq)).max(0.0);
                            (-(nd * nd) * inv_phi_n2).exp()
                        };

                        let ad = sq_dist3(a0, aq);
                        let w_a = (-ad * inv_phi_a2).exp();

                        let w_z = if has_depth && !sky0 {
                            let dq_raw = depth[q];
                            let dq = if dq_raw.is_finite() && dq_raw > 0.0 {
                                dq_raw
                            } else {
                                1e5
                            };
                            let rel = (d0 - dq).abs() / d0.max(dq).max(0.05);
                            (-(rel * rel) * inv_phi_z2).exp()
                        } else {
                            1.0
                        };

                        let weight = k * w_c * w_n * w_a * w_z;
                        sum[0] += cq[0] * weight;
                        sum[1] += cq[1] * weight;
                        sum[2] += cq[2] * weight;
                        w_sum += weight;
                    }
                }

                if w_sum > 1e-6 {
                    let inv = 1.0 / w_sum;
                    *out_px = [sum[0] * inv, sum[1] * inv, sum[2] * inv];
                } else {
                    *out_px = c0;
                }
            }
        });

        std::mem::swap(&mut current, &mut next);

        // Down-propagate variance proportional to squared kernel contraction.
        if has_var && pass + 1 < passes {
            let v_src = &var_cur;
            var_next.par_chunks_mut(w).enumerate().for_each(|(y, row)| {
                let yi = y as isize;
                for (x, out_v) in row.iter_mut().enumerate() {
                    let xi = x as isize;
                    let mut vs = 0.0f32;
                    let mut ws = 0.0f32;
                    for (ky, &wy) in KERNEL.iter().enumerate() {
                        let sy = (yi + (ky as isize - 2) * step).clamp(0, h as isize - 1) as usize;
                        for (kx, &wx) in KERNEL.iter().enumerate() {
                            let sx =
                                (xi + (kx as isize - 2) * step).clamp(0, w as isize - 1) as usize;
                            let k = wx * wy;
                            vs += v_src[sy * w + sx] * k * k;
                            ws += k;
                        }
                    }
                    *out_v = if ws > 1e-6 { vs / (ws * ws) } else { 0.0 };
                }
            });
            std::mem::swap(&mut var_cur, &mut var_next);
        }
    }

    current
}

/// Denoise `aovs` using the external Intel Open Image Denoise (`oidnDenoise`)
/// executable (Apache-2.0). Fails with a clear message if not installed.
pub fn denoise_oidn(aovs: &AovBuffers) -> Result<Vec<[f32; 3]>, String> {
    let bin = find_oidn_binary().ok_or_else(|| {
        "oidnDenoise not found on PATH (or MOTION_OIDN_PATH); install Intel Open Image Denoise or use denoiser=atrous"
            .to_string()
    })?;
    denoise_oidn_with_bin(aovs, &bin)
}

fn denoise_oidn_with_bin(aovs: &AovBuffers, bin: &PathBuf) -> Result<Vec<[f32; 3]>, String> {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let id = COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!("motion-oidn-{}-{id}", std::process::id()));
    fs::create_dir_all(&dir).map_err(|e| format!("create oidn temp dir: {e}"))?;
    let _cleanup = TempDirGuard(dir.clone());

    let color_path = dir.join("beauty.pfm");
    let albedo_path = dir.join("albedo.pfm");
    let normal_path = dir.join("normal.pfm");
    let out_path = dir.join("denoised.pfm");

    write_pfm(&color_path, aovs.width, aovs.height, &aovs.beauty)?;
    write_pfm(&albedo_path, aovs.width, aovs.height, &aovs.albedo)?;
    write_pfm(&normal_path, aovs.width, aovs.height, &aovs.normal)?;

    let status = Command::new(bin)
        .arg("--hdr")
        .arg(&color_path)
        .arg("--alb")
        .arg(&albedo_path)
        .arg("--nrm")
        .arg(&normal_path)
        .arg("-o")
        .arg(&out_path)
        .output()
        .map_err(|e| format!("failed to run {}: {e}", bin.display()))?;

    if !status.status.success() {
        let stderr = String::from_utf8_lossy(&status.stderr);
        return Err(format!(
            "oidnDenoise exited with {}: {}",
            status.status,
            stderr.trim()
        ));
    }

    read_pfm(&out_path, aovs.width, aovs.height)
}

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

/// Write a top-down RGB buffer as a bottom-up little-endian binary PFM (`PF`).
fn write_pfm(path: &PathBuf, width: u32, height: u32, pixels: &[[f32; 3]]) -> Result<(), String> {
    let mut file = fs::File::create(path).map_err(|e| format!("create PFM: {e}"))?;
    writeln!(file, "PF\n{width} {height}\n-1.0").map_err(|e| format!("write PFM header: {e}"))?;
    let w = width as usize;
    let h = height as usize;
    let mut row_bytes = Vec::with_capacity(w * 12);
    for y in (0..h).rev() {
        row_bytes.clear();
        for p in &pixels[y * w..(y + 1) * w] {
            let s = sanitize_signed_rgb(*p);
            row_bytes.extend_from_slice(&s[0].to_le_bytes());
            row_bytes.extend_from_slice(&s[1].to_le_bytes());
            row_bytes.extend_from_slice(&s[2].to_le_bytes());
        }
        file.write_all(&row_bytes)
            .map_err(|e| format!("write PFM pixels: {e}"))?;
    }
    Ok(())
}

/// Read a binary PFM (`PF`) file into a top-down RGB buffer.
fn read_pfm(path: &PathBuf, expected_w: u32, expected_h: u32) -> Result<Vec<[f32; 3]>, String> {
    let file = fs::File::open(path).map_err(|e| format!("open PFM: {e}"))?;
    let mut reader = BufReader::new(file);
    let mut magic = String::new();
    let mut dims = String::new();
    let mut scale_line = String::new();
    reader
        .read_line(&mut magic)
        .map_err(|e| format!("read PFM magic: {e}"))?;
    if magic.trim() != "PF" {
        return Err(format!("expected PF PFM format, got '{}'", magic.trim()));
    }
    reader
        .read_line(&mut dims)
        .map_err(|e| format!("read PFM dims: {e}"))?;
    let mut parts = dims.split_whitespace();
    let w: u32 = parts
        .next()
        .ok_or("missing PFM width")?
        .parse()
        .map_err(|_| "invalid PFM width")?;
    let h: u32 = parts
        .next()
        .ok_or("missing PFM height")?
        .parse()
        .map_err(|_| "invalid PFM height")?;
    if w != expected_w || h != expected_h {
        return Err(format!(
            "PFM size mismatch: expected {expected_w}x{expected_h}, got {w}x{h}"
        ));
    }
    reader
        .read_line(&mut scale_line)
        .map_err(|e| format!("read PFM scale: {e}"))?;
    let scale: f32 = scale_line.trim().parse().map_err(|_| "invalid PFM scale")?;
    let little_endian = scale < 0.0;
    let abs_scale = scale.abs().max(1e-8);

    let row_len = w as usize * 12;
    let mut buf = vec![0u8; row_len * h as usize];
    reader
        .read_exact(&mut buf)
        .map_err(|e| format!("read PFM pixels: {e}"))?;

    let mut out = vec![[0.0f32; 3]; w as usize * h as usize];
    for y in 0..h as usize {
        let src_row = (h as usize - 1 - y) * row_len;
        for x in 0..w as usize {
            let off = src_row + x * 12;
            let read_f = |o: usize| {
                let b = [buf[o], buf[o + 1], buf[o + 2], buf[o + 3]];
                let v = if little_endian {
                    f32::from_le_bytes(b)
                } else {
                    f32::from_be_bytes(b)
                };
                v * abs_scale
            };
            out[y * w as usize + x] = [read_f(off), read_f(off + 4), read_f(off + 8)];
        }
    }
    Ok(out)
}

#[inline]
fn sanitize_rgb(c: [f32; 3]) -> [f32; 3] {
    [
        if c[0].is_finite() && c[0] > 0.0 {
            c[0]
        } else {
            0.0
        },
        if c[1].is_finite() && c[1] > 0.0 {
            c[1]
        } else {
            0.0
        },
        if c[2].is_finite() && c[2] > 0.0 {
            c[2]
        } else {
            0.0
        },
    ]
}

#[inline]
fn sanitize_signed_rgb(c: [f32; 3]) -> [f32; 3] {
    [
        if c[0].is_finite() { c[0] } else { 0.0 },
        if c[1].is_finite() { c[1] } else { 0.0 },
        if c[2].is_finite() { c[2] } else { 0.0 },
    ]
}

#[inline]
fn tonemap_weight(c: [f32; 3]) -> [f32; 3] {
    let m = c[0].max(c[1]).max(c[2]);
    let s = 1.0 / (1.0 + m);
    [c[0] * s, c[1] * s, c[2] * s]
}

#[inline]
fn luma(c: [f32; 3]) -> f32 {
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

#[inline]
fn sq_dist3(a: [f32; 3], b: [f32; 3]) -> f32 {
    let dx = a[0] - b[0];
    let dy = a[1] - b[1];
    let dz = a[2] - b[2];
    dx * dx + dy * dy + dz * dz
}

#[inline]
fn dot3(a: [f32; 3], b: [f32; 3]) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

#[inline]
fn normal_is_zero(n: [f32; 3]) -> bool {
    dot3(n, n) < 1e-4
}

#[cfg(test)]
mod tests {
    use super::*;

    fn variance(buf: &[[f32; 3]]) -> f32 {
        let mean = buf.iter().map(|c| c[0]).sum::<f32>() / buf.len() as f32;
        buf.iter()
            .map(|c| (c[0] - mean) * (c[0] - mean))
            .sum::<f32>()
            / buf.len() as f32
    }

    #[test]
    fn atrous_reduces_flat_noise_and_preserves_edges() {
        let (w, h) = (32u32, 32u32);
        let mut aovs = AovBuffers::new(w, h);
        for y in 0..h {
            for x in 0..w {
                let i = (y * w + x) as usize;
                let left = x < w / 2;
                let base = if left {
                    [0.2, 0.25, 0.3]
                } else {
                    [1.8, 1.1, 0.6]
                };
                // Deterministic pseudo-noise checkerboard
                let n: f32 = if (x + y) % 2 == 0 { 0.12 } else { -0.12 };
                aovs.beauty[i] = [
                    (base[0] + n).max(0.0),
                    (base[1] + n).max(0.0),
                    (base[2] + n).max(0.0),
                ];
                aovs.albedo[i] = if left {
                    [0.2, 0.2, 0.2]
                } else {
                    [0.9, 0.6, 0.3]
                };
                aovs.normal[i] = if left {
                    [0.0, 0.0, 1.0]
                } else {
                    [1.0, 0.0, 0.0]
                };
            }
        }
        let beauty = &aovs.beauty;
        let noisy_left: Vec<[f32; 3]> = (0..h)
            .flat_map(|y| (0..12).map(move |x| beauty[(y * w + x) as usize]))
            .collect();
        let (out, used) = denoise(
            &aovs,
            &DenoiseConfig {
                backend: DenoiserBackend::Atrous,
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(used, DenoiserBackend::Atrous);

        let out_ref = &out;
        let clean_left: Vec<[f32; 3]> = (0..h)
            .flat_map(|y| (0..12).map(move |x| out_ref[(y * w + x) as usize]))
            .collect();
        let clean_right: Vec<[f32; 3]> = (0..h)
            .flat_map(|y| (20..w).map(move |x| out_ref[(y * w + x) as usize]))
            .collect();
        assert!(
            variance(&clean_left) < variance(&noisy_left) * 0.1,
            "expected large noise reduction: before={}, after={}",
            variance(&noisy_left),
            variance(&clean_left)
        );
        let mean_l = clean_left.iter().map(|c| c[0]).sum::<f32>() / clean_left.len() as f32;
        let mean_r = clean_right.iter().map(|c| c[0]).sum::<f32>() / clean_right.len() as f32;
        assert!(
            mean_r - mean_l > 1.3,
            "edge between left ({mean_l}) and right ({mean_r}) should remain sharp"
        );
    }

    #[test]
    fn atrous_preserves_depth_discontinuity_with_identical_guides() {
        let (w, h) = (24u32, 24u32);
        let mut aovs = AovBuffers::new(w, h);
        aovs.depth = vec![0.0; (w * h) as usize];
        aovs.variance = vec![0.0; (w * h) as usize];
        for y in 0..h {
            for x in 0..w {
                let i = (y * w + x) as usize;
                let near = x < w / 2;
                aovs.beauty[i] = if near {
                    [0.2, 0.2, 0.22]
                } else {
                    [1.6, 1.6, 1.65]
                };
                aovs.albedo[i] = [0.5, 0.5, 0.5];
                aovs.normal[i] = [0.0, 0.0, 1.0];
                aovs.depth[i] = if near { 2.0 } else { 12.0 };
                aovs.variance[i] = 0.001;
            }
        }
        let out = denoise_atrous(&aovs, &DenoiseConfig::default());
        let near_edge = out[(12 * w + 11) as usize][0];
        let far_edge = out[(12 * w + 12) as usize][0];
        assert!(
            far_edge - near_edge > 1.2,
            "depth edge blurred: near={near_edge} far={far_edge}"
        );
    }

    #[test]
    fn atrous_handles_nan_and_inf_and_sky_edges() {
        let mut aovs = AovBuffers::new(8, 8);
        for y in 0..8 {
            for x in 0..8 {
                let i = (y * 8 + x) as usize;
                if x < 4 {
                    aovs.beauty[i] = [0.5, 0.7, 1.0];
                    aovs.albedo[i] = [0.5, 0.7, 1.0];
                    aovs.normal[i] = [0.0, 0.0, 0.0]; // sky
                } else {
                    aovs.beauty[i] = [2.0, 0.2, 0.1];
                    aovs.albedo[i] = [0.8, 0.1, 0.05];
                    aovs.normal[i] = [0.0, 1.0, 0.0];
                }
            }
        }
        aovs.beauty[5] = [f32::NAN, f32::INFINITY, -3.0];
        let out = denoise_atrous(&aovs, &DenoiseConfig::default());
        assert!(out
            .iter()
            .all(|p| p.iter().all(|v| v.is_finite() && *v >= 0.0)));
        // Sky pixel right at the border must not pick up red from the object.
        let sky_border = out[3];
        assert!(
            sky_border[2] > sky_border[0],
            "sky border bled: {sky_border:?}"
        );
    }

    #[test]
    fn pfm_round_trip_preserves_hdr_and_signed_normals() {
        let dir = std::env::temp_dir().join(format!("motion-pfm-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let _guard = TempDirGuard(dir.clone());
        let p = dir.join("test.pfm");
        let src = vec![
            [0.0, 1.5, 12.25],
            [-0.5, 0.75, -0.25],
            [3.2, 0.1, 0.0],
            [1.0, 1.0, 1.0],
        ];
        write_pfm(&p, 2, 2, &src).unwrap();
        let dst = read_pfm(&p, 2, 2).unwrap();
        assert_eq!(src, dst);
    }

    #[test]
    fn denoiser_backend_parse_round_trip() {
        for b in [
            DenoiserBackend::Auto,
            DenoiserBackend::Oidn,
            DenoiserBackend::Atrous,
            DenoiserBackend::None,
        ] {
            assert_eq!(b.to_string().parse::<DenoiserBackend>().unwrap(), b);
        }
        assert!("bogus".parse::<DenoiserBackend>().is_err());
    }
}
