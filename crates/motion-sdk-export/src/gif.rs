//! Animated GIF: one global palette, dithering, frame-difference
//! transparency and infinite looping.
//!
//! The palette is built once (NeuQuant) from sample frames spread over the
//! export, so colors don't flicker between frames. Ordered (Bayer) dithering
//! is the default: it is stable over time, so unchanged areas stay identical
//! and become transparent, which keeps loops small. Floyd-Steinberg looks
//! smoother on stills and gradients but shimmers and grows files.

use std::fs::File;
use std::io::BufWriter;
use std::path::Path;

use color_quant::NeuQuant;
use gif::{DisposalMethod, Encoder, Frame, Repeat};
use motion_sdk_render::Image;

use crate::{ExportError, FrameSink};

/// How colors outside the palette are approximated.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Dither {
    None,
    /// 8x8 Bayer matrix: temporally stable, compresses well.
    #[default]
    Ordered,
    /// Serpentine error diffusion: smoother, but shimmers between frames.
    FloydSteinberg,
}

impl std::str::FromStr for Dither {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        match s {
            "none" => Ok(Dither::None),
            "ordered" | "bayer" => Ok(Dither::Ordered),
            "fs" | "floyd-steinberg" | "floyd_steinberg" => Ok(Dither::FloydSteinberg),
            _ => Err(format!("unknown dither {s:?} (none, ordered, fs)")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GifOptions {
    pub dither: Dither,
    /// Palette size, 2..=255 (one more slot is the transparent color).
    pub colors: u16,
}

impl Default for GifOptions {
    fn default() -> Self {
        Self {
            dither: Dither::default(),
            colors: 255,
        }
    }
}

/// Highest fps GIF delays can express (browsers clamp delays under 2 cs).
pub const MAX_GIF_FPS: u32 = 50;

const CACHE_BITS: u32 = 6;
const EMPTY: u16 = u16::MAX;

/// A quantized palette with a fast nearest-color cache.
pub struct Palette {
    rgb: Vec<u8>,
    colors: usize,
    cache: Vec<u16>,
}

impl Palette {
    /// Build from sample frames (pixels are subsampled).
    pub fn from_samples(frames: &[Image], colors: u16) -> Self {
        let colors = colors.clamp(2, 255) as usize;
        let mut pixels = Vec::new();
        for f in frames {
            for px in f.data.chunks_exact(4).step_by(3) {
                pixels.extend_from_slice(&[px[0], px[1], px[2], 255]);
            }
        }
        if pixels.is_empty() {
            pixels.extend_from_slice(&[0, 0, 0, 255]);
        }
        let nq = NeuQuant::new(10, colors, &pixels);
        let mut rgb = nq.color_map_rgb();
        rgb.resize(256 * 3, 0);
        Self {
            rgb,
            colors,
            cache: vec![EMPTY; 1 << (3 * CACHE_BITS)],
        }
    }

    /// The transparent index (after the palette colors).
    pub fn transparent(&self) -> u8 {
        self.colors as u8
    }

    /// Nearest palette index for a color.
    fn index(&mut self, r: u8, g: u8, b: u8) -> u8 {
        let s = 8 - CACHE_BITS;
        let key = ((r as usize >> s) << (2 * CACHE_BITS))
            | ((g as usize >> s) << CACHE_BITS)
            | (b as usize >> s);
        let hit = self.cache[key];
        if hit != EMPTY {
            return hit as u8;
        }
        // Exact nearest color to the bucket center (NeuQuant's own search
        // is approximate).
        let half = 1i32 << (s - 1);
        let center = |v: u8| ((v as i32 >> s) << s) | half;
        let (cr, cg, cb) = (center(r), center(g), center(b));
        let mut best = (i32::MAX, 0u16);
        for (i, p) in self.rgb.chunks_exact(3).take(self.colors).enumerate() {
            let d =
                (p[0] as i32 - cr).pow(2) + (p[1] as i32 - cg).pow(2) + (p[2] as i32 - cb).pow(2);
            if d < best.0 {
                best = (d, i as u16);
            }
        }
        self.cache[key] = best.1;
        best.1 as u8
    }

    fn color(&self, i: u8) -> [f32; 3] {
        let p = &self.rgb[i as usize * 3..][..3];
        [p[0] as f32, p[1] as f32, p[2] as f32]
    }

    /// Map a frame to palette indices.
    pub fn quantize(&mut self, img: &Image, dither: Dither) -> Vec<u8> {
        let (w, h) = (img.width as usize, img.height as usize);
        let mut out = vec![0u8; w * h];
        match dither {
            Dither::None => {
                for (o, px) in out.iter_mut().zip(img.data.chunks_exact(4)) {
                    *o = self.index(px[0], px[1], px[2]);
                }
            }
            Dither::Ordered => {
                // Spread roughly one palette step around each color.
                let spread = 28.0;
                for y in 0..h {
                    for x in 0..w {
                        let px = &img.data[(y * w + x) * 4..][..4];
                        let d = ((BAYER8[y & 7][x & 7] as f32 + 0.5) / 64.0 - 0.5) * spread;
                        let c = |v: u8| (v as f32 + d).round().clamp(0.0, 255.0) as u8;
                        out[y * w + x] = self.index(c(px[0]), c(px[1]), c(px[2]));
                    }
                }
            }
            Dither::FloydSteinberg => {
                let mut cur = vec![[0.0f32; 3]; w + 2];
                let mut next = vec![[0.0f32; 3]; w + 2];
                for y in 0..h {
                    let ltr = y % 2 == 0;
                    for k in 0..w {
                        let x = if ltr { k } else { w - 1 - k };
                        let px = &img.data[(y * w + x) * 4..][..4];
                        let e = cur[x + 1];
                        let want = [
                            (px[0] as f32 + e[0]).clamp(0.0, 255.0),
                            (px[1] as f32 + e[1]).clamp(0.0, 255.0),
                            (px[2] as f32 + e[2]).clamp(0.0, 255.0),
                        ];
                        let i = self.index(want[0] as u8, want[1] as u8, want[2] as u8);
                        out[y * w + x] = i;
                        let got = self.color(i);
                        let (fwd, back) = if ltr { (x + 2, x) } else { (x, x + 2) };
                        for c in 0..3 {
                            let err = want[c] - got[c];
                            cur[fwd][c] += err * 7.0 / 16.0;
                            next[back][c] += err * 3.0 / 16.0;
                            next[x + 1][c] += err * 5.0 / 16.0;
                            next[fwd][c] += err / 16.0;
                        }
                    }
                    std::mem::swap(&mut cur, &mut next);
                    next.iter_mut().for_each(|e| *e = [0.0; 3]);
                }
            }
        }
        out
    }
}

const BAYER8: [[u8; 8]; 8] = [
    [0, 32, 8, 40, 2, 34, 10, 42],
    [48, 16, 56, 24, 50, 18, 58, 26],
    [12, 44, 4, 36, 14, 46, 6, 38],
    [60, 28, 52, 20, 62, 30, 54, 22],
    [3, 35, 11, 43, 1, 33, 9, 41],
    [51, 19, 59, 27, 49, 17, 57, 25],
    [15, 47, 7, 39, 13, 45, 5, 37],
    [63, 31, 55, 23, 61, 29, 53, 21],
];

/// Delay (centiseconds) of frame `i` at `fps`, rounded so the total stays
/// exact over the loop.
pub fn frame_delay(i: u64, fps: u32) -> u16 {
    let at = |i: u64| (i as f64 * 100.0 / fps as f64).round() as u64;
    (at(i + 1) - at(i)).max(1) as u16
}

/// Writes frames to an infinitely looping GIF.
pub struct GifSink {
    encoder: Encoder<BufWriter<File>>,
    palette: Palette,
    opts: GifOptions,
    fps: u32,
    width: u32,
    height: u32,
    prev: Option<Vec<u8>>,
    index: u64,
}

impl GifSink {
    pub fn create(
        path: &Path,
        width: u32,
        height: u32,
        fps: u32,
        palette: Palette,
        opts: GifOptions,
    ) -> Result<Self, ExportError> {
        if width > u16::MAX as u32 || height > u16::MAX as u32 {
            return Err(ExportError::Invalid(format!(
                "GIF size {width}x{height} is too large"
            )));
        }
        if fps > MAX_GIF_FPS {
            return Err(ExportError::Invalid(format!(
                "GIF fps {fps} is above {MAX_GIF_FPS} (players slow faster GIFs down)"
            )));
        }
        let file = BufWriter::new(File::create(path)?);
        let mut encoder = Encoder::new(file, width as u16, height as u16, &palette.rgb)
            .map_err(|e| ExportError::Encode(e.to_string()))?;
        encoder
            .set_repeat(Repeat::Infinite)
            .map_err(|e| ExportError::Encode(e.to_string()))?;
        Ok(Self {
            encoder,
            palette,
            opts,
            fps,
            width,
            height,
            prev: None,
            index: 0,
        })
    }
}

impl FrameSink for GifSink {
    fn push(&mut self, frame: &Image) -> Result<(), ExportError> {
        let idx = self.palette.quantize(frame, self.opts.dither);
        let (w, h) = (self.width as usize, self.height as usize);
        let delay = frame_delay(self.index, self.fps);
        let transparent = self.palette.transparent();
        let mut out = Frame {
            delay,
            dispose: DisposalMethod::Keep,
            ..Frame::default()
        };
        match &self.prev {
            None => {
                out.width = w as u16;
                out.height = h as u16;
                out.buffer = idx.clone().into();
            }
            Some(prev) => {
                // Only the changed rectangle, with unchanged pixels transparent.
                let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0, 0);
                for y in 0..h {
                    for x in 0..w {
                        if idx[y * w + x] != prev[y * w + x] {
                            x0 = x0.min(x);
                            y0 = y0.min(y);
                            x1 = x1.max(x + 1);
                            y1 = y1.max(y + 1);
                        }
                    }
                }
                if x1 == 0 {
                    (x0, y0, x1, y1) = (0, 0, 1, 1);
                }
                let mut buf = Vec::with_capacity((x1 - x0) * (y1 - y0));
                for y in y0..y1 {
                    for x in x0..x1 {
                        let i = idx[y * w + x];
                        buf.push(if i == prev[y * w + x] { transparent } else { i });
                    }
                }
                out.left = x0 as u16;
                out.top = y0 as u16;
                out.width = (x1 - x0) as u16;
                out.height = (y1 - y0) as u16;
                out.transparent = Some(transparent);
                out.buffer = buf.into();
            }
        }
        self.encoder
            .write_frame(&out)
            .map_err(|e| ExportError::Encode(e.to_string()))?;
        self.prev = Some(idx);
        self.index += 1;
        Ok(())
    }

    fn finish(self: Box<Self>) -> Result<(), ExportError> {
        let mut file = self
            .encoder
            .into_inner()
            .map_err(|e| ExportError::Encode(e.to_string()))?;
        std::io::Write::flush(&mut file)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delays_sum_exactly() {
        for fps in [10, 24, 25, 30, 50] {
            let total: u64 = (0..fps as u64 * 3)
                .map(|i| frame_delay(i, fps) as u64)
                .sum();
            assert_eq!(total, 300, "{fps} fps");
        }
    }

    fn gradient(w: u32, h: u32, shift: u32) -> Image {
        let mut data = Vec::new();
        for y in 0..h {
            for x in 0..w {
                data.extend_from_slice(&[
                    ((x + shift) * 255 / w) as u8,
                    (y * 255 / h) as u8,
                    128,
                    255,
                ]);
            }
        }
        Image {
            width: w,
            height: h,
            data,
        }
    }

    #[test]
    fn dithering_tracks_the_source() {
        let img = gradient(64, 64, 0);
        // A coarse palette that spans the gradient: dithering has to mix.
        let mut pal = Palette::from_samples(&[], 2);
        pal.rgb = Vec::new();
        for r in [0u8, 85, 170, 255] {
            for g in [0u8, 85, 170, 255] {
                pal.rgb.extend_from_slice(&[r, g, 128]);
            }
        }
        pal.colors = 16;
        pal.rgb.resize(256 * 3, 0);
        let mut mean_err = |d: Dither| {
            let idx = pal.quantize(&img, d);
            assert!(idx.iter().all(|&i| i < pal.transparent()));
            // Error of the mean color over 8x8 blocks (what the eye averages).
            let mut total = 0.0f64;
            for by in 0..8 {
                for bx in 0..8 {
                    for k in 0..3 {
                        let mut e = 0.0f64;
                        for y in by * 8..by * 8 + 8 {
                            for x in bx * 8..bx * 8 + 8 {
                                let i = y * 64 + x;
                                e += pal.color(idx[i])[k] as f64 - img.data[i * 4 + k] as f64;
                            }
                        }
                        total += (e / 64.0).abs();
                    }
                }
            }
            total / (64.0 * 3.0)
        };
        let none = mean_err(Dither::None);
        let ordered = mean_err(Dither::Ordered);
        let fs = mean_err(Dither::FloydSteinberg);
        assert!(
            ordered < none && fs < none,
            "none {none} ordered {ordered} fs {fs}"
        );
        assert!(fs < 3.0, "none {none} ordered {ordered} fs {fs}");
    }
}
