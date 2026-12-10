//! High dynamic range sky photos (Radiance `.hdr`, equirectangular): decode,
//! expose and encode an 8-bit PNG backdrop, and read the sky colours and
//! sun direction the scene's lighting should match.

use std::path::{Path, PathBuf};

use serde_json::json;

use crate::manifest::*;
use crate::math::*;
use crate::sha256;

/// A decoded image in linear light.
pub struct Hdr {
    pub width: usize,
    pub height: usize,
    pub rgb: Vec<[f32; 3]>,
}

/// Decode a Radiance RGBE file (flat or run-length encoded scanlines).
pub fn decode(data: &[u8]) -> Result<Hdr, String> {
    let mut at = 0;
    let mut line = || -> Option<String> {
        let start = at;
        while at < data.len() && data[at] != b'\n' {
            at += 1;
        }
        let s = String::from_utf8_lossy(data.get(start..at)?).into_owned();
        at += 1;
        Some(s)
    };
    let magic = line().ok_or("empty file")?;
    if !magic.starts_with("#?") {
        return Err("not a Radiance .hdr file".into());
    }
    loop {
        let l = line().ok_or("header has no end")?;
        if l.is_empty() {
            break;
        }
        if let Some(f) = l.strip_prefix("FORMAT=") {
            if f.trim() != "32-bit_rle_rgbe" {
                return Err(format!("unsupported format {f}"));
            }
        }
    }
    let res = line().ok_or("no resolution line")?;
    let parts: Vec<&str> = res.split_whitespace().collect();
    let (height, width) = match parts.as_slice() {
        ["-Y", h, "+X", w] => (
            h.parse::<usize>().map_err(|e| e.to_string())?,
            w.parse::<usize>().map_err(|e| e.to_string())?,
        ),
        _ => return Err(format!("unsupported orientation `{res}`")),
    };
    let mut rgbe = vec![[0u8; 4]; width * height];
    let mut p = at;
    let byte = |p: &mut usize| -> Result<u8, String> {
        let b = *data.get(*p).ok_or("file ends early")?;
        *p += 1;
        Ok(b)
    };
    let mut row = vec![[0u8; 4]; width];
    for y in 0..height {
        let head = [data.get(p).copied(), data.get(p + 1).copied()];
        let rle = (8..=0x7fff).contains(&width) && head == [Some(2), Some(2)];
        if rle {
            p += 2;
            let w = ((byte(&mut p)? as usize) << 8) | byte(&mut p)? as usize;
            if w != width {
                return Err("scanline width mismatch".into());
            }
            for c in 0..4 {
                let mut x = 0;
                while x < width {
                    let n = byte(&mut p)? as usize;
                    if n > 128 {
                        let v = byte(&mut p)?;
                        for _ in 0..n - 128 {
                            *row.get_mut(x).ok_or("run overflows the scanline")? =
                                set(row[x.min(width - 1)], c, v);
                            x += 1;
                        }
                    } else {
                        for _ in 0..n {
                            let v = byte(&mut p)?;
                            *row.get_mut(x).ok_or("run overflows the scanline")? =
                                set(row[x.min(width - 1)], c, v);
                            x += 1;
                        }
                    }
                }
            }
        } else {
            for px in row.iter_mut() {
                *px = [byte(&mut p)?, byte(&mut p)?, byte(&mut p)?, byte(&mut p)?];
            }
        }
        rgbe[y * width..(y + 1) * width].copy_from_slice(&row);
    }
    let rgb = rgbe
        .iter()
        .map(|&[r, g, b, e]| {
            if e == 0 {
                [0.0; 3]
            } else {
                let f = libm::ldexp(1.0, e as i32 - 136);
                [
                    (r as f64 * f) as f32,
                    (g as f64 * f) as f32,
                    (b as f64 * f) as f32,
                ]
            }
        })
        .collect();
    Ok(Hdr { width, height, rgb })
}

fn set(mut px: [u8; 4], c: usize, v: u8) -> [u8; 4] {
    px[c] = v;
    px
}

impl Hdr {
    /// Shrink by a whole factor (box filter) until at most `width` wide.
    pub fn shrink_to(&self, width: usize) -> Hdr {
        let k = self.width.div_ceil(width.max(1)).max(1);
        if k == 1 {
            return Hdr {
                width: self.width,
                height: self.height,
                rgb: self.rgb.clone(),
            };
        }
        let (w, h) = (self.width / k, self.height / k);
        let mut rgb = vec![[0.0f32; 3]; w * h];
        for y in 0..h {
            for x in 0..w {
                let mut s = [0.0f64; 3];
                for dy in 0..k {
                    for dx in 0..k {
                        let q = self.rgb[(y * k + dy) * self.width + x * k + dx];
                        for c in 0..3 {
                            s[c] += q[c] as f64;
                        }
                    }
                }
                let n = (k * k) as f64;
                rgb[y * w + x] = [(s[0] / n) as f32, (s[1] / n) as f32, (s[2] / n) as f32];
            }
        }
        Hdr {
            width: w,
            height: h,
            rgb,
        }
    }

    fn mean(&self, y0: f64, y1: f64, gain: f64) -> [f64; 3] {
        let (a, b) = (
            (y0 * self.height as f64) as usize,
            ((y1 * self.height as f64) as usize).max((y0 * self.height as f64) as usize + 1),
        );
        let mut s = [0.0f64; 3];
        let mut n = 0.0f64;
        for y in a..b.min(self.height) {
            for x in 0..self.width {
                let q = self.rgb[y * self.width + x];
                for c in 0..3 {
                    s[c] += q[c] as f64 * gain;
                }
                n += 1.0;
            }
        }
        s.map(|v| v / n.max(1.0))
    }
}

fn srgb8(linear: f64) -> u8 {
    let x = linear.clamp(0.0, 1.0);
    let s = if x <= 0.003_130_8 {
        12.92 * x
    } else {
        1.055 * pow(x, 1.0 / 2.4) - 0.055
    };
    (s * 255.0).round().clamp(0.0, 255.0) as u8
}

fn hex(c: [f64; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", srgb8(c[0]), srgb8(c[1]), srgb8(c[2]))
}

/// The backdrop PNG (exposed, clipped, sRGB) for a decoded sky.
pub fn backdrop_png(img: &Hdr, gain: f64) -> Vec<u8> {
    let mut data = Vec::with_capacity(img.width * img.height * 3);
    for q in &img.rgb {
        for c in q {
            data.push(srgb8(*c as f64 * gain));
        }
    }
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, img.width as u32, img.height as u32);
        enc.set_color(png::ColorType::Rgb);
        enc.set_depth(png::BitDepth::Eight);
        if let Ok(mut w) = enc.write_header() {
            let _ = w.write_image_data(&data);
        }
    }
    out
}

/// The derived backdrop's file name in the cache.
pub fn derived_name(m: &Manifest) -> String {
    let (sha, width) = match &m.source {
        Source::Download { sha256, width, .. } => (sha256.as_str(), width.unwrap_or(2048)),
        _ => ("", 0),
    };
    format!("{}-{width}.png", &sha[..sha.len().min(16)])
}

/// The backdrop PNG in the cache, made from the download if missing.
pub fn backdrop(m: &Manifest, hdr_path: &Path) -> Result<PathBuf, String> {
    let out = hdr_path.with_file_name(derived_name(m));
    if out.is_file() {
        return Ok(out);
    }
    build(m, hdr_path)?;
    Ok(out)
}

/// `build` for a downloaded sky: decode, write the backdrop next to the
/// download, and read its sky colours and sun.
pub fn build(m: &Manifest, hdr_path: &Path) -> Result<Build, String> {
    let Source::Download {
        sha256: src_sha,
        bytes,
        width,
        exposure,
        ..
    } = &m.source
    else {
        return Err(format!("`{}` is not a download", m.id));
    };
    let data = std::fs::read(hdr_path).map_err(|e| format!("{}: {e}", hdr_path.display()))?;
    let img = decode(&data)?.shrink_to(width.unwrap_or(2048) as usize);
    let gain = pow(2.0, exposure.unwrap_or(0.0));
    let png = backdrop_png(&img, gain);
    let out = hdr_path.with_file_name(derived_name(m));
    std::fs::write(&out, &png).map_err(|e| format!("{}: {e}", out.display()))?;

    let zenith = img.mean(0.0, 0.08, gain);
    let horizon = img.mean(0.44, 0.5, gain);
    let ground = img.mean(0.52, 0.62, gain);
    // Brightest pixel in the upper half, if it stands well clear of the
    // sky around it, is the sun (or moon).
    let mut best = (0.0f64, 0usize, 0usize);
    let mut sum = 0.0;
    for y in 0..img.height / 2 {
        for x in 0..img.width {
            let q = img.rgb[y * img.width + x];
            let l = 0.2126 * q[0] as f64 + 0.7152 * q[1] as f64 + 0.0722 * q[2] as f64;
            sum += l;
            if l > best.0 {
                best = (l, x, y);
            }
        }
    }
    let avg = sum / (img.width * img.height / 2).max(1) as f64;
    // A sun or moon carries a real share of the sky's light; a bright star
    // or glint doesn't.
    let r = (img.width / 180).max(2) as isize;
    let mut disc = 0.0;
    for dy in -r..=r {
        for dx in -r..=r {
            let y = best.2 as isize + dy;
            let x = (best.1 as isize + dx).rem_euclid(img.width as isize);
            if y >= 0 && (y as usize) < img.height / 2 && dx * dx + dy * dy <= r * r {
                let q = img.rgb[y as usize * img.width + x as usize];
                disc += 0.2126 * q[0] as f64 + 0.7152 * q[1] as f64 + 0.0722 * q[2] as f64;
            }
        }
    }
    let mut lights = Vec::new();
    let to_dir = |x: usize, y: usize| -> V3 {
        // The backdrop sphere is mirrored in x so the photo reads the right
        // way round from inside.
        let th = TAU * (x as f64 + 0.5) / img.width as f64;
        let ph = PI * (y as f64 + 0.5) / img.height as f64;
        [cos(th) * sin(ph), cos(ph), sin(th) * sin(ph)]
    };
    let sky_light = mul(add(zenith, horizon), 0.5);
    lights.push(json!({"ambient": {"color": hex(norm_color(sky_light)), "intensity": round3((luma(sky_light) * 1.5).clamp(0.05, 1.2))}}));
    if best.0 > 30.0 * avg && disc > 0.03 * sum {
        let d = to_dir(best.1, best.2);
        let q = img.rgb[best.2 * img.width + best.1];
        let c = [q[0] as f64, q[1] as f64, q[2] as f64];
        let day = luma(zenith) > 0.15;
        lights.push(json!({"directional": {
            "color": hex(norm_color(c)),
            "intensity": if day { 2.5 } else { 0.35 },
            "direction": mul(d, -1.0).map(round3),
            "cast_shadows": true,
        }}));
    }
    let environment = json!({
        "reflections": "sky",
        "sky": {
            "zenith": hex(zenith),
            "horizon": hex(horizon),
            "ground": hex(ground),
            "sun": null,
            "clouds": null,
            "haze": 0.0,
        },
    });
    Ok(Build {
        sha256: src_sha.clone(),
        bytes: *bytes,
        pivot: Pivot::None,
        size: None,
        bounds: None,
        lods: Vec::new(),
        materials: Default::default(),
        lights,
        environment: Some(environment),
        weather: None,
        animations: Vec::new(),
        rig: None,
        params: Default::default(),
        derived: Some(Derived {
            file: derived_name(m),
            sha256: sha256::hex(&png),
            bytes: png.len() as u64,
            width: img.width as u32,
            height: img.height as u32,
        }),
        thumbnail: None,
    })
}

fn luma(c: [f64; 3]) -> f64 {
    0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

/// The hue of a colour at full brightness (light colours).
fn norm_color(c: [f64; 3]) -> [f64; 3] {
    let m = c[0].max(c[1]).max(c[2]);
    if m <= 0.0 {
        [1.0; 3]
    } else {
        c.map(|v| v / m)
    }
}

fn round3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}
