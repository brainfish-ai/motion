//! Captions burned into frames on the CPU, kept inside the safe area.
//!
//! Each caption is laid out with the bundled fonts, wrapped to the safe
//! width, rasterized once per distinct look (size, highlighted words) into a
//! premultiplied layer with outline/shadow/box, and blended over frames while
//! it is on screen. Everything is deterministic.

use std::collections::HashMap;

use motion_sdk_render::text::Fonts;
use motion_sdk_render::Image;
use motion_sdk_spec::{Caption, CaptionPosition, CaptionStyle, Font, SafeArea};

use ab_glyph::{point, Font as _, FontArc, PxScale, ScaleFont};

/// Seconds of the pop-in / fade-in at the start of a caption.
const IN: f64 = 0.18;
/// Seconds of the fade-out at the end.
const OUT: f64 = 0.12;
/// Karaoke highlight color.
const HIGHLIGHT: [f32; 3] = [1.0, 0.84, 0.04];

struct Look {
    font: Font,
    /// Text height as a fraction of the shorter frame side.
    size: f32,
    /// Outline radius as a fraction of the text size (0 = none).
    outline: f32,
    shadow: bool,
    boxed: bool,
}

fn look(style: CaptionStyle) -> Look {
    match style {
        CaptionStyle::BoldPop => Look {
            font: Font::DisplayBlack,
            size: 0.075,
            outline: 0.09,
            shadow: true,
            boxed: false,
        },
        CaptionStyle::Minimal => Look {
            font: Font::Inter,
            size: 0.042,
            outline: 0.0,
            shadow: true,
            boxed: false,
        },
        CaptionStyle::Karaoke => Look {
            font: Font::InterBold,
            size: 0.065,
            outline: 0.08,
            shadow: true,
            boxed: false,
        },
        CaptionStyle::Boxed => Look {
            font: Font::InterBold,
            size: 0.05,
            outline: 0.0,
            shadow: false,
            boxed: true,
        },
    }
}

/// A rasterized caption: premultiplied RGBA (0..1) at a frame position.
#[derive(Clone)]
struct Layer {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    rgba: Vec<f32>,
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
struct Key {
    caption: usize,
    px: u32,
    highlighted: usize,
}

/// Burns a target's captions into its frames.
pub struct CaptionBurner {
    fonts: Fonts,
    captions: Vec<Caption>,
    safe: [f32; 4],
    width: u32,
    height: u32,
    cache: HashMap<Key, Layer>,
}

impl CaptionBurner {
    pub fn new(captions: &[Caption], safe: SafeArea, width: u32, height: u32) -> Self {
        Self {
            fonts: Fonts::bundled(),
            captions: captions.to_vec(),
            safe: safe.rect(width, height),
            width,
            height,
            cache: HashMap::new(),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.captions.is_empty()
    }

    /// Draw the captions on screen at `t` into `frame`.
    pub fn apply(&mut self, frame: &mut Image, t: f64) {
        for i in 0..self.captions.len() {
            if let Some((key, alpha)) = self.state(i, t) {
                let layer = self.layer(key);
                composite(frame, layer, alpha);
            }
        }
    }

    /// Frame-space bounds `[x0, y0, x1, y1]` of the caption layers visible at
    /// `t` (for checking safe areas).
    pub fn bounds(&mut self, t: f64) -> Vec<[i32; 4]> {
        let keys: Vec<Key> = (0..self.captions.len())
            .filter_map(|i| self.state(i, t))
            .map(|(key, _)| key)
            .collect();
        keys.into_iter()
            .map(|key| {
                let l = self.layer(key);
                [l.x, l.y, l.x + l.width as i32, l.y + l.height as i32]
            })
            .collect()
    }

    /// The look of caption `i` at `t`, if visible, and its opacity.
    fn state(&self, i: usize, t: f64) -> Option<(Key, f32)> {
        let c = &self.captions[i];
        if !(c.start..c.end).contains(&t) || c.text.trim().is_empty() {
            return None;
        }
        let since = t - c.start;
        let fade_in = if c.style == CaptionStyle::BoldPop {
            0.1
        } else {
            IN
        };
        let alpha = (since / fade_in).min((c.end - t) / OUT).clamp(0.0, 1.0) as f32;
        let base = self.width.min(self.height) as f32 * look(c.style).size;
        let scale = if c.style == CaptionStyle::BoldPop {
            0.6 + 0.4 * ease_out_back((since / IN).min(1.0) as f32)
        } else {
            1.0
        };
        let words = c.text.split_whitespace().count();
        let highlighted = if c.style == CaptionStyle::Karaoke {
            let p = since / (c.end - c.start);
            ((p * words as f64).floor() as usize + 1).min(words)
        } else {
            0
        };
        Some((
            Key {
                caption: i,
                px: (base * scale).round().max(4.0) as u32,
                highlighted,
            },
            alpha,
        ))
    }

    fn layer(&mut self, key: Key) -> &Layer {
        if !self.cache.contains_key(&key) {
            let layer = self.rasterize(key);
            self.cache.insert(key, layer);
        }
        &self.cache[&key]
    }

    fn rasterize(&self, key: Key) -> Layer {
        let c = &self.captions[key.caption];
        let lk = look(c.style);
        let face = self
            .fonts
            .face(lk.font)
            .or(self.fonts.face(Font::InterBold))
            .expect("bundled fonts")
            .clone();
        let [sx0, sy0, sx1, sy1] = self.safe;
        let mut px = key.px as f32;
        let outline = |px: f32| (px * lk.outline).ceil();
        let pad = |px: f32| {
            let mut p = outline(px) + 2.0;
            if lk.shadow {
                p += (px * 0.06).ceil();
            }
            if lk.boxed {
                p += (px * 0.45).ceil();
            }
            p
        };
        // Wrap to the safe width; shrink if it would take more than 3 lines or
        // overflow the safe height.
        let words: Vec<&str> = c.text.split_whitespace().collect();
        let (lines, scaled) = loop {
            let scaled = face.as_scaled(PxScale::from(px));
            let max_w = (sx1 - sx0) - 2.0 * pad(px);
            let lines = wrap(&scaled, &words, max_w);
            let line_h = scaled.height() + scaled.line_gap();
            let widest = lines
                .iter()
                .map(|l| line_width(&scaled, &words[l.0..l.1]))
                .fold(0.0, f32::max);
            let fits = lines.len() <= 3
                && widest <= max_w
                && lines.len() as f32 * line_h + 2.0 * pad(px) <= sy1 - sy0;
            if fits || px <= 8.0 {
                break (lines, scaled);
            }
            px *= 0.9;
        };
        let line_h = scaled.height() + scaled.line_gap();
        let p = pad(px);
        let text_w = lines
            .iter()
            .map(|l| line_width(&scaled, &words[l.0..l.1]))
            .fold(0.0, f32::max);
        let width = (text_w + 2.0 * p).ceil() as u32;
        let height = (lines.len() as f32 * line_h - scaled.line_gap() + 2.0 * p).ceil() as u32;
        let n = (width * height) as usize;
        let mut fill = vec![0.0f32; n];
        let mut hi = vec![0.0f32; n];
        for (li, &(a, b)) in lines.iter().enumerate() {
            let lw = line_width(&scaled, &words[a..b]);
            let mut x = p + (text_w - lw) / 2.0;
            let baseline = p + li as f32 * line_h + scaled.ascent();
            for (wi, word) in words[a..b].iter().enumerate() {
                let target = if a + wi < key.highlighted {
                    &mut hi
                } else {
                    &mut fill
                };
                x = draw_word(&face, &scaled, word, x, baseline, target, width, height);
                x += scaled.h_advance(scaled.glyph_id(' '));
            }
        }
        let text: Vec<f32> = fill.iter().zip(&hi).map(|(a, b)| a.max(*b)).collect();
        let mut rgba = vec![0.0f32; n * 4];
        if lk.boxed {
            let r = px * 0.35;
            for y in 0..height {
                for x in 0..width {
                    let cov = rounded_rect(
                        x as f32 + 0.5,
                        y as f32 + 0.5,
                        width as f32,
                        height as f32,
                        r,
                    );
                    over(
                        &mut rgba[(y * width + x) as usize * 4..][..4],
                        [0.0, 0.0, 0.0],
                        cov * 0.6,
                    );
                }
            }
        }
        let r = outline(px);
        let edge = if r > 0.0 {
            dilate(&text, width, height, r)
        } else {
            text.clone()
        };
        if lk.shadow {
            let off = (px * 0.05).ceil().max(1.0) as i32;
            for y in 0..height as i32 {
                for x in 0..width as i32 {
                    let (sx, sy) = (x - off / 2, y - off);
                    if sx < 0 || sy < 0 {
                        continue;
                    }
                    let a = edge[(sy as u32 * width + sx as u32) as usize];
                    over(
                        &mut rgba[(y as u32 * width + x as u32) as usize * 4..][..4],
                        [0.0; 3],
                        a * 0.45,
                    );
                }
            }
        }
        for i in 0..n {
            let px4 = &mut rgba[i * 4..][..4];
            if r > 0.0 {
                over(px4, [0.0; 3], edge[i] * 0.92);
            }
            over(px4, [1.0; 3], fill[i]);
            over(px4, HIGHLIGHT, hi[i]);
        }
        // Keep the whole layer (padding included) inside the safe area.
        let cx = (sx0 + sx1) / 2.0;
        let x = (cx - width as f32 / 2.0).round().max(sx0.floor()) as i32;
        let y = match c.position {
            CaptionPosition::Top => sy0.ceil(),
            CaptionPosition::Center => ((sy0 + sy1) / 2.0 - height as f32 / 2.0).round(),
            CaptionPosition::Bottom => (sy1 - height as f32).floor(),
        }
        .max(sy0.ceil()) as i32;
        Layer {
            x,
            y,
            width,
            height,
            rgba,
        }
    }
}

/// Greedy word wrap: `(first word, end word)` per line.
fn wrap<F: ab_glyph::Font>(
    font: &ab_glyph::PxScaleFont<F>,
    words: &[&str],
    max_w: f32,
) -> Vec<(usize, usize)> {
    let mut lines = Vec::new();
    let mut start = 0;
    for i in 1..=words.len() {
        if i == words.len() {
            lines.push((start, i));
        } else if line_width(font, &words[start..=i]) > max_w && i > start {
            lines.push((start, i));
            start = i;
        }
    }
    lines
}

fn word_width<F: ab_glyph::Font>(font: &ab_glyph::PxScaleFont<F>, word: &str) -> f32 {
    let mut w = 0.0;
    let mut prev = None;
    for ch in word.chars() {
        let id = font.glyph_id(ch);
        if let Some(p) = prev {
            w += font.kern(p, id);
        }
        w += font.h_advance(id);
        prev = Some(id);
    }
    w
}

fn line_width<F: ab_glyph::Font>(font: &ab_glyph::PxScaleFont<F>, words: &[&str]) -> f32 {
    let space = font.h_advance(font.glyph_id(' '));
    words.iter().map(|w| word_width(font, w)).sum::<f32>()
        + space * words.len().saturating_sub(1) as f32
}

/// Rasterize `word` at pen `x` into the coverage buffer; returns the pen
/// position after it.
#[allow(clippy::too_many_arguments)]
fn draw_word(
    face: &FontArc,
    font: &ab_glyph::PxScaleFont<&FontArc>,
    word: &str,
    mut x: f32,
    baseline: f32,
    cov: &mut [f32],
    width: u32,
    height: u32,
) -> f32 {
    let mut prev = None;
    for ch in word.chars() {
        let id = font.glyph_id(ch);
        if let Some(p) = prev {
            x += font.kern(p, id);
        }
        let glyph = id.with_scale_and_position(font.scale(), point(x, baseline));
        if let Some(outlined) = face.outline_glyph(glyph) {
            let b = outlined.px_bounds();
            outlined.draw(|gx, gy, c| {
                let px = b.min.x as i32 + gx as i32;
                let py = b.min.y as i32 + gy as i32;
                if px >= 0 && py >= 0 && (px as u32) < width && (py as u32) < height {
                    let i = (py as u32 * width + px as u32) as usize;
                    cov[i] = cov[i].max(c.min(1.0));
                }
            });
        }
        x += font.h_advance(id);
        prev = Some(id);
    }
    x
}

/// Grow coverage by a disk of radius `r` (antialiased edge).
fn dilate(src: &[f32], width: u32, height: u32, r: f32) -> Vec<f32> {
    let ri = r.ceil() as i32;
    let mut taps = Vec::new();
    for dy in -ri..=ri {
        for dx in -ri..=ri {
            let d = ((dx * dx + dy * dy) as f32).sqrt();
            let w = (r + 0.5 - d).clamp(0.0, 1.0);
            if w > 0.0 {
                taps.push((dx, dy, w));
            }
        }
    }
    let (w, h) = (width as i32, height as i32);
    let mut out = vec![0.0f32; src.len()];
    for y in 0..h {
        for x in 0..w {
            let mut m = 0.0f32;
            for &(dx, dy, tw) in &taps {
                let (sx, sy) = (x + dx, y + dy);
                if sx >= 0 && sy >= 0 && sx < w && sy < h {
                    m = m.max(src[(sy * w + sx) as usize] * tw);
                    if m >= 1.0 {
                        break;
                    }
                }
            }
            out[(y * w + x) as usize] = m;
        }
    }
    out
}

/// Coverage of a rounded rectangle filling `w` x `h` at pixel center `(x, y)`.
fn rounded_rect(x: f32, y: f32, w: f32, h: f32, r: f32) -> f32 {
    let qx = (x - w / 2.0).abs() - (w / 2.0 - r);
    let qy = (y - h / 2.0).abs() - (h / 2.0 - r);
    let outside = (qx.max(0.0).powi(2) + qy.max(0.0).powi(2)).sqrt() + qx.max(qy).min(0.0) - r;
    (0.5 - outside).clamp(0.0, 1.0)
}

/// Premultiplied "over" of a solid color with coverage `a`.
fn over(dst: &mut [f32], color: [f32; 3], a: f32) {
    if a <= 0.0 {
        return;
    }
    let k = 1.0 - a;
    for c in 0..3 {
        dst[c] = color[c] * a + dst[c] * k;
    }
    dst[3] = a + dst[3] * k;
}

fn ease_out_back(t: f32) -> f32 {
    let c1 = 1.70158;
    let c3 = c1 + 1.0;
    1.0 + c3 * (t - 1.0).powi(3) + c1 * (t - 1.0).powi(2)
}

/// Blend a premultiplied layer over an sRGB frame with extra opacity.
fn composite(frame: &mut Image, layer: &Layer, alpha: f32) {
    if alpha <= 0.0 {
        return;
    }
    for ly in 0..layer.height as i32 {
        let fy = layer.y + ly;
        if fy < 0 || fy >= frame.height as i32 {
            continue;
        }
        for lx in 0..layer.width as i32 {
            let fx = layer.x + lx;
            if fx < 0 || fx >= frame.width as i32 {
                continue;
            }
            let s = &layer.rgba[(ly as u32 * layer.width + lx as u32) as usize * 4..][..4];
            let a = s[3] * alpha;
            if a <= 0.0 {
                continue;
            }
            let d = &mut frame.data[(fy as u32 * frame.width + fx as u32) as usize * 4..][..4];
            for c in 0..3 {
                let v = s[c] * alpha * 255.0 + d[c] as f32 * (1.0 - a);
                d[c] = v.round().clamp(0.0, 255.0) as u8;
            }
            d[3] = (a * 255.0 + d[3] as f32 * (1.0 - a))
                .round()
                .clamp(0.0, 255.0) as u8;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn caption(text: &str, style: CaptionStyle, position: CaptionPosition) -> Caption {
        Caption {
            start: 0.0,
            end: 3.0,
            text: text.into(),
            position,
            style,
        }
    }

    fn blank(w: u32, h: u32) -> Image {
        Image {
            width: w,
            height: h,
            data: [40, 40, 60, 255].repeat((w * h) as usize),
        }
    }

    #[test]
    fn captions_stay_inside_the_safe_area() {
        let safe = SafeArea::new(0.08, 0.12, 0.2, 0.06);
        let (w, h) = (540, 960);
        let [x0, y0, x1, y1] = safe.rect(w, h);
        for style in [
            CaptionStyle::BoldPop,
            CaptionStyle::Minimal,
            CaptionStyle::Karaoke,
            CaptionStyle::Boxed,
        ] {
            for pos in [
                CaptionPosition::Top,
                CaptionPosition::Center,
                CaptionPosition::Bottom,
            ] {
                let c = caption(
                    "One JSON scene. Every format, every platform, burned in where nothing covers it.",
                    style,
                    pos,
                );
                let mut b = CaptionBurner::new(&[c], safe, w, h);
                for t in [0.02, 0.5, 2.9] {
                    for r in b.bounds(t) {
                        assert!(
                            r[0] as f32 >= x0.floor()
                                && r[1] as f32 >= y0.floor()
                                && r[2] as f32 <= x1.ceil()
                                && r[3] as f32 <= y1.ceil(),
                            "{style:?} {pos:?} t={t}: {r:?} outside {:?}",
                            [x0, y0, x1, y1]
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn captions_draw_only_while_on_screen() {
        let c = caption("Hello", CaptionStyle::BoldPop, CaptionPosition::Bottom);
        let mut b = CaptionBurner::new(&[c], SafeArea::default(), 320, 180);
        let mut before = blank(320, 180);
        b.apply(&mut before, 3.5);
        assert_eq!(before, blank(320, 180));
        let mut on = blank(320, 180);
        b.apply(&mut on, 1.0);
        let white = on
            .data
            .chunks_exact(4)
            .filter(|p| p[0] > 240 && p[1] > 240)
            .count();
        assert!(white > 40, "{white} white text pixels");
        let mut again = blank(320, 180);
        b.apply(&mut again, 1.0);
        assert_eq!(on, again, "deterministic");
    }

    #[test]
    fn bold_pop_grows_in() {
        let c = caption("Pop", CaptionStyle::BoldPop, CaptionPosition::Center);
        let b = CaptionBurner::new(&[c], SafeArea::default(), 400, 400);
        let early = b.state(0, 0.03).unwrap();
        let late = b.state(0, 1.0).unwrap();
        assert!(early.0.px < late.0.px);
        assert!(early.1 < late.1);
    }

    #[test]
    fn karaoke_highlights_words_over_time() {
        let c = caption(
            "one two three four",
            CaptionStyle::Karaoke,
            CaptionPosition::Bottom,
        );
        let b = CaptionBurner::new(&[c], SafeArea::default(), 400, 400);
        let n = |t| b.state(0, t).unwrap().0.highlighted;
        assert_eq!((n(0.1), n(1.0), n(2.9)), (1, 2, 4));
    }
}
