//! Float image buffers, sRGB conversion, PNG I/O and the masked filters
//! the bake uses. Everything is single-threaded with a fixed loop order,
//! and powers and exponentials come from `libm`, so results are the same
//! bytes on every machine.

use std::path::Path;
use std::sync::OnceLock;

use crate::{io_err, Error};

/// A decoded 8-bit RGBA image.
pub type Rgba8 = motion_sdk_render::Image;

/// Linear RGB, row-major.
#[derive(Debug, Clone, PartialEq)]
pub struct Rgb {
    pub w: u32,
    pub h: u32,
    pub px: Vec<[f32; 3]>,
}

impl Rgb {
    pub fn new(w: u32, h: u32) -> Self {
        Self {
            w,
            h,
            px: vec![[0.0; 3]; (w * h) as usize],
        }
    }

    /// Decode 8-bit sRGB into linear light.
    pub fn from_srgb8(img: &Rgba8) -> Self {
        let lut = srgb_lut();
        let px = img
            .data
            .chunks_exact(4)
            .map(|p| [lut[p[0] as usize], lut[p[1] as usize], lut[p[2] as usize]])
            .collect();
        Self {
            w: img.width,
            h: img.height,
            px,
        }
    }

    /// Bilinear sample at pixel coordinates (pixel centres at `x + 0.5`),
    /// clamped at the borders.
    pub fn sample(&self, x: f64, y: f64) -> [f32; 3] {
        let fx = (x - 0.5).clamp(0.0, (self.w - 1) as f64);
        let fy = (y - 0.5).clamp(0.0, (self.h - 1) as f64);
        let (x0, y0) = (fx as u32, fy as u32);
        let (x1, y1) = ((x0 + 1).min(self.w - 1), (y0 + 1).min(self.h - 1));
        let (tx, ty) = ((fx - x0 as f64) as f32, (fy - y0 as f64) as f32);
        let at = |x: u32, y: u32| self.px[(y * self.w + x) as usize];
        let (a, b, c, d) = (at(x0, y0), at(x1, y0), at(x0, y1), at(x1, y1));
        let mut out = [0.0; 3];
        for k in 0..3 {
            let top = a[k] + (b[k] - a[k]) * tx;
            let bot = c[k] + (d[k] - c[k]) * tx;
            out[k] = top + (bot - top) * ty;
        }
        out
    }
}

/// sRGB 8-bit to linear, as a table.
pub fn srgb_lut() -> &'static [f32; 256] {
    static LUT: OnceLock<[f32; 256]> = OnceLock::new();
    LUT.get_or_init(|| {
        let mut t = [0.0f32; 256];
        for (i, v) in t.iter_mut().enumerate() {
            let c = i as f64 / 255.0;
            *v = if c <= 0.04045 {
                (c / 12.92) as f32
            } else {
                libm::pow((c + 0.055) / 1.055, 2.4) as f32
            };
        }
        t
    })
}

/// Linear light to 8-bit sRGB.
pub fn to_srgb8(v: f32) -> u8 {
    let c = v.clamp(0.0, 1.0) as f64;
    let s = if c <= 0.003_130_8 {
        c * 12.92
    } else {
        1.055 * libm::pow(c, 1.0 / 2.4) - 0.055
    };
    to_u8(s as f32)
}

/// 0..1 to 0..255, rounded.
pub fn to_u8(v: f32) -> u8 {
    (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8
}

/// Rec. 709 luminance of linear RGB.
pub fn luminance(c: [f32; 3]) -> f32 {
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

/// OKLab `a` (green to red) of linear RGB.
pub fn oklab_a(c: [f32; 3]) -> f32 {
    let [r, g, b] = c.map(|v| v.max(0.0) as f64);
    let l = 0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_992_9 * b;
    let m = 0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b;
    let s = 0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b;
    let (l, m, s) = (libm::cbrt(l), libm::cbrt(m), libm::cbrt(s));
    (1.978_017_615_7 * l - 2.428_592_205_0 * m + 0.450_574_589_3 * s) as f32
}

/// Pixel layout of a PNG to write.
#[derive(Debug, Clone, Copy)]
pub enum Channels {
    Gray,
    Rgb,
    Rgba,
}

/// Encode 8-bit pixels as PNG bytes. No time or text chunks, fixed
/// compression and filter: the same pixels give the same bytes.
pub fn encode_png(w: u32, h: u32, ch: Channels, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, w, h);
        enc.set_color(match ch {
            Channels::Gray => png::ColorType::Grayscale,
            Channels::Rgb => png::ColorType::Rgb,
            Channels::Rgba => png::ColorType::Rgba,
        });
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::Balanced);
        enc.set_filter(png::Filter::Adaptive);
        let mut wr = enc.write_header().expect("png header");
        wr.write_image_data(data).expect("png data");
    }
    out
}

/// Write a PNG and return its bytes (for hashing).
pub fn write_png(path: &Path, w: u32, h: u32, ch: Channels, data: &[u8]) -> Result<(), Error> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| io_err(dir, e))?;
    }
    std::fs::write(path, encode_png(w, h, ch, data)).map_err(|e| io_err(path, e))
}

/// Decode a PNG, JPEG or WebP file to RGBA8.
pub fn load(path: &Path) -> Result<Rgba8, Error> {
    let bytes = std::fs::read(path).map_err(|e| io_err(path, e))?;
    decode(&bytes).map_err(|e| Error::Input(format!("{}: {e}", path.display())))
}

/// Decode PNG, JPEG or WebP bytes to RGBA8.
pub fn decode(bytes: &[u8]) -> Result<Rgba8, String> {
    motion_sdk_render::texture::decode_bytes(bytes).map_err(|e| e.to_string())
}

/// Write linear RGB as an sRGB PNG.
pub fn write_srgb(path: &Path, img: &Rgb) -> Result<(), Error> {
    let data: Vec<u8> = img
        .px
        .iter()
        .flat_map(|c| [to_srgb8(c[0]), to_srgb8(c[1]), to_srgb8(c[2])])
        .collect();
    write_png(path, img.w, img.h, Channels::Rgb, &data)
}

/// Write 0..1 values as a greyscale PNG (linear data).
pub fn write_gray(path: &Path, w: u32, h: u32, v: &[f32]) -> Result<(), Error> {
    let data: Vec<u8> = v.iter().map(|x| to_u8(*x)).collect();
    write_png(path, w, h, Channels::Gray, &data)
}

/// Gaussian kernel half (index 0 is the centre), radius `ceil(3 sigma)`.
fn kernel(sigma: f64) -> Vec<f32> {
    let r = (3.0 * sigma).ceil().max(1.0) as usize;
    let k: Vec<f64> = (0..=r)
        .map(|i| libm::exp(-((i * i) as f64) / (2.0 * sigma * sigma)))
        .collect();
    let sum = k[0] + 2.0 * k[1..].iter().sum::<f64>();
    k.into_iter().map(|v| (v / sum) as f32).collect()
}

/// Gaussian blur of `n` interleaved channels that only mixes texels where
/// `mask > 0` (normalised convolution): UV islands don't bleed into each
/// other or into the gutter. Unmasked texels keep their input value.
pub fn blur_masked(src: &[f32], n: usize, mask: &[f32], w: u32, h: u32, sigma: f64) -> Vec<f32> {
    if sigma <= 0.0 {
        return src.to_vec();
    }
    let (w, h) = (w as usize, h as usize);
    let k = kernel(sigma);
    let r = k.len() - 1;
    // Premultiply by the mask, blur values and mask together, divide.
    let stride = n + 1;
    let mut a = vec![0.0f32; w * h * stride];
    for i in 0..w * h {
        let m = mask[i];
        for c in 0..n {
            a[i * stride + c] = src[i * n + c] * m;
        }
        a[i * stride + n] = m;
    }
    let mut b = vec![0.0f32; w * h * stride];
    for y in 0..h {
        for x in 0..w {
            let o = (y * w + x) * stride;
            for c in 0..stride {
                let mut acc = a[o + c] * k[0];
                for (d, kv) in k.iter().enumerate().skip(1) {
                    let xl = x.saturating_sub(d);
                    let xr = (x + d).min(w - 1);
                    acc += (a[(y * w + xl) * stride + c] + a[(y * w + xr) * stride + c]) * kv;
                }
                b[o + c] = acc;
            }
        }
    }
    let mut out = src.to_vec();
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            if mask[i] <= 0.0 {
                continue;
            }
            let mut acc = [0.0f32; 8];
            for c in 0..stride {
                let mut v = b[i * stride + c] * k[0];
                for (d, kv) in k.iter().enumerate().take(r + 1).skip(1) {
                    let yu = y.saturating_sub(d);
                    let yd = (y + d).min(h - 1);
                    v += (b[(yu * w + x) * stride + c] + b[(yd * w + x) * stride + c]) * kv;
                }
                acc[c] = v;
            }
            let wsum = acc[n];
            if wsum > 1e-8 {
                for c in 0..n {
                    out[i * n + c] = acc[c] / wsum;
                }
            }
        }
    }
    out
}

/// Fill texels where `known` is false from their neighbours with a
/// push-pull pyramid (average down, interpolate up), so the gutter and any
/// unseen texels carry nearby colour instead of black.
pub fn push_pull(v: &mut [f32], n: usize, known: &[bool], w: u32, h: u32) {
    let (w, h) = (w as usize, h as usize);
    let weights: Vec<f32> = known.iter().map(|k| if *k { 1.0 } else { 0.0 }).collect();
    let filled = push_pull_level(v, n, &weights, w, h);
    for i in 0..w * h {
        if !known[i] {
            v[i * n..i * n + n].copy_from_slice(&filled[i * n..i * n + n]);
        }
    }
}

fn push_pull_level(v: &[f32], n: usize, wt: &[f32], w: usize, h: usize) -> Vec<f32> {
    if w <= 1 && h <= 1 {
        return v.to_vec();
    }
    let (cw, ch) = (w.div_ceil(2), h.div_ceil(2));
    let mut cv = vec![0.0f32; cw * ch * n];
    let mut cwt = vec![0.0f32; cw * ch];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let j = (y / 2) * cw + x / 2;
            for c in 0..n {
                cv[j * n + c] += v[i * n + c] * wt[i];
            }
            cwt[j] += wt[i];
        }
    }
    for j in 0..cw * ch {
        if cwt[j] > 0.0 {
            for c in 0..n {
                cv[j * n + c] /= cwt[j];
            }
            cwt[j] = cwt[j].min(1.0);
        }
    }
    let coarse = push_pull_level(&cv, n, &cwt, cw, ch);
    let mut out = v.to_vec();
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            if wt[i] >= 1.0 {
                continue;
            }
            // Bilinear from the coarse level (texel centres at 2x + 0.5).
            let fx = ((x as f32 + 0.5) / 2.0 - 0.5).clamp(0.0, (cw - 1) as f32);
            let fy = ((y as f32 + 0.5) / 2.0 - 0.5).clamp(0.0, (ch - 1) as f32);
            let (x0, y0) = (fx as usize, fy as usize);
            let (x1, y1) = ((x0 + 1).min(cw - 1), (y0 + 1).min(ch - 1));
            let (tx, ty) = (fx - x0 as f32, fy - y0 as f32);
            for c in 0..n {
                let at = |xx: usize, yy: usize| coarse[(yy * cw + xx) * n + c];
                let top = at(x0, y0) + (at(x1, y0) - at(x0, y0)) * tx;
                let bot = at(x0, y1) + (at(x1, y1) - at(x0, y1)) * tx;
                let up = top + (bot - top) * ty;
                out[i * n + c] = v[i * n + c] * wt[i] + up * (1.0 - wt[i]);
            }
        }
    }
    out
}

/// Scharr gradient of a height field at texel `(x, y)`, reading only
/// texels where `mask > 0` (others count as the centre value), as
/// `(d/dx, d/drow)`.
pub fn scharr(hgt: &[f32], mask: &[f32], w: usize, h: usize, x: usize, y: usize) -> (f32, f32) {
    let c = hgt[y * w + x];
    let at = |dx: isize, dy: isize| {
        let xx = (x as isize + dx).clamp(0, w as isize - 1) as usize;
        let yy = (y as isize + dy).clamp(0, h as isize - 1) as usize;
        let i = yy * w + xx;
        if mask[i] > 0.0 {
            hgt[i]
        } else {
            c
        }
    };
    let gx = 3.0 * (at(1, -1) - at(-1, -1))
        + 10.0 * (at(1, 0) - at(-1, 0))
        + 3.0 * (at(1, 1) - at(-1, 1));
    let gy = 3.0 * (at(-1, 1) - at(-1, -1))
        + 10.0 * (at(0, 1) - at(0, -1))
        + 3.0 * (at(1, 1) - at(1, -1));
    (gx / 32.0, gy / 32.0)
}

/// A tangent-space normal (OpenGL convention: +X along +U, +Y up the
/// image) from a height gradient, encoded as 8-bit RGB.
pub fn encode_normal(gx: f32, grow: f32, strength: f32) -> [u8; 3] {
    // Height rising to the right tilts the normal left; rising down the
    // image (toward -V up) tilts it up.
    let (nx, ny, nz) = (-gx * strength, grow * strength, 1.0f32);
    let len = (nx * nx + ny * ny + nz * nz).sqrt();
    [
        to_u8(nx / len * 0.5 + 0.5),
        to_u8(ny / len * 0.5 + 0.5),
        to_u8(nz / len * 0.5 + 0.5),
    ]
}

/// Decode an 8-bit tangent-space normal to a unit vector.
pub fn decode_normal(p: [u8; 3]) -> [f32; 3] {
    let v = p.map(|c| c as f32 / 255.0 * 2.0 - 1.0);
    let len = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt().max(1e-6);
    v.map(|c| c / len)
}

/// Whiteout blend of a detail normal over a base normal.
pub fn blend_normals(base: [f32; 3], detail: [f32; 3]) -> [f32; 3] {
    let n = [
        base[0] + detail[0],
        base[1] + detail[1],
        base[2] * detail[2],
    ];
    let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-6);
    n.map(|c| c / len)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn srgb_round_trips() {
        let lut = srgb_lut();
        for i in 0..=255u8 {
            assert_eq!(to_srgb8(lut[i as usize]), i);
        }
    }

    #[test]
    fn flat_normal_is_128_128_255() {
        assert_eq!(encode_normal(0.0, 0.0, 6.0), [128, 128, 255]);
    }

    #[test]
    fn push_pull_fills_every_hole() {
        let (w, h) = (16, 8);
        let mut v = vec![0.0f32; w * h];
        let mut known = vec![false; w * h];
        v[3 * w + 4] = 1.0;
        known[3 * w + 4] = true;
        push_pull(&mut v, 1, &known, w as u32, h as u32);
        assert!(v.iter().all(|x| (*x - 1.0).abs() < 1e-6));
    }

    #[test]
    fn masked_blur_ignores_the_gutter() {
        let (w, h) = (8, 1);
        let src = [1.0, 1.0, 1.0, 1.0, 9.0, 1.0, 1.0, 1.0];
        let mask = [1.0, 1.0, 1.0, 1.0, 0.0, 1.0, 1.0, 1.0];
        let out = blur_masked(&src, 1, &mask, w, h, 2.0);
        for (i, v) in out.iter().enumerate() {
            let want = if i == 4 { 9.0 } else { 1.0 };
            assert!((v - want).abs() < 1e-6, "{i}: {v}");
        }
    }
}
