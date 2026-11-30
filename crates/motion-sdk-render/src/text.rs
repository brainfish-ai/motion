//! Text: fonts, a shared glyph atlas, and layout into glyph quads.
//!
//! Natively the six OFL fonts are compiled in (feature `embedded-fonts`); the
//! browser build loads them on demand ([`Fonts::insert`]) so the wasm stays
//! small. Glyphs are rasterized once (coverage masks at a fixed pixel size) into a
//! single R8 atlas shared by all text nodes; each text node becomes a list of
//! quads in node-local world units. Layout is deterministic.

use std::collections::HashMap;

use ab_glyph::{point, Font as _, FontArc, Glyph, GlyphId, PxScale, ScaleFont};
use motion_sdk_spec::{Font, Text, TextAlign};

/// Atlas edge in pixels (fits WebGL2's minimum max texture size).
pub const ATLAS_SIZE: u32 = 2048;
/// Rasterization height (ascent - descent) in pixels.
pub(crate) const RASTER_PX: f32 = 112.0;
const PAD: u32 = 2;

/// Every spec font, in slot order.
pub const ALL_FONTS: [Font; 6] = [
    Font::Inter,
    Font::InterBold,
    Font::SpaceGrotesk,
    Font::JetbrainsMono,
    Font::PlayfairDisplay,
    Font::DisplayBlack,
];

/// Font file name under `assets/fonts/` (also what the web loader fetches).
pub fn font_file(f: Font) -> &'static str {
    match f {
        Font::Inter => "inter-regular.ttf",
        Font::InterBold => "inter-bold.ttf",
        Font::SpaceGrotesk => "space-grotesk-semibold.ttf",
        Font::JetbrainsMono => "jetbrains-mono-regular.ttf",
        Font::PlayfairDisplay => "playfair-display-bold.ttf",
        Font::DisplayBlack => "inter-black.ttf",
    }
}

/// Slot of a font in [`ALL_FONTS`] and in [`Fonts::missing`] bit masks.
pub fn font_index(f: Font) -> usize {
    match f {
        Font::Inter => 0,
        Font::InterBold => 1,
        Font::SpaceGrotesk => 2,
        Font::JetbrainsMono => 3,
        Font::PlayfairDisplay => 4,
        Font::DisplayBlack => 5,
    }
}

#[cfg(feature = "embedded-fonts")]
static FONT_DATA: [&[u8]; 6] = [
    include_bytes!("../assets/fonts/inter-regular.ttf"),
    include_bytes!("../assets/fonts/inter-bold.ttf"),
    include_bytes!("../assets/fonts/space-grotesk-semibold.ttf"),
    include_bytes!("../assets/fonts/jetbrains-mono-regular.ttf"),
    include_bytes!("../assets/fonts/playfair-display-bold.ttf"),
    include_bytes!("../assets/fonts/inter-black.ttf"),
];

/// The loaded font faces, one optional slot per spec font.
#[derive(Clone, Default)]
pub struct Fonts {
    faces: [Option<FontArc>; 6],
}

impl Fonts {
    /// No fonts loaded; text using a font renders once it is inserted.
    pub fn empty() -> Self {
        Self::default()
    }

    /// The compiled-in fonts.
    #[cfg(feature = "embedded-fonts")]
    pub fn bundled() -> Self {
        let mut f = Self::empty();
        for (slot, data) in FONT_DATA.iter().enumerate() {
            f.faces[slot] = Some(FontArc::try_from_slice(data).expect("bundled font parses"));
        }
        f
    }

    /// Bundled fonts when compiled in, otherwise none.
    pub fn default_set() -> Self {
        #[cfg(feature = "embedded-fonts")]
        return Self::bundled();
        #[cfg(not(feature = "embedded-fonts"))]
        Self::empty()
    }

    /// Load a TrueType/OpenType font into `font`'s slot.
    pub fn insert(&mut self, font: Font, data: Vec<u8>) -> Result<(), ab_glyph::InvalidFont> {
        self.faces[font_index(font)] = Some(FontArc::try_from_vec(data)?);
        Ok(())
    }

    pub fn contains(&self, font: Font) -> bool {
        self.faces[font_index(font)].is_some()
    }

    /// The face loaded into `font`'s slot (e.g. to rasterize captions on
    /// the CPU).
    pub fn face(&self, font: Font) -> Option<&FontArc> {
        self.faces[font_index(font)].as_ref()
    }
}

/// One positioned glyph.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GlyphQuad {
    /// Node-local rectangle `[x0, y0, x1, y1]` in world units (y up).
    pub rect: [f32; 4],
    /// Atlas UVs `[u0, v0, u1, v1]` (v0 = top).
    pub uv: [f32; 4],
    /// Index among visible glyphs (for staggered animation).
    pub index: u32,
}

#[derive(Debug, Clone, Copy)]
struct Entry {
    uv: [f32; 4],
    /// Bounds relative to the pen position at the baseline, pixels, y down.
    min: [f32; 2],
    size: [f32; 2],
}

pub struct Atlas {
    fonts: Fonts,
    /// Bit mask (by [`font_index`]) of fonts that laid-out text needed but
    /// that are not loaded.
    pub missing: u32,
    pub data: Vec<u8>,
    entries: HashMap<(u8, u16), Option<Entry>>,
    cursor: [u32; 2],
    shelf_h: u32,
    pub dirty: bool,
    /// Glyphs that did not fit.
    pub overflowed: u32,
}

impl Default for Atlas {
    fn default() -> Self {
        Self::new()
    }
}

impl Atlas {
    /// An atlas over [`Fonts::default_set`].
    pub fn new() -> Self {
        Self::with_fonts(Fonts::default_set())
    }

    pub fn with_fonts(fonts: Fonts) -> Self {
        Self {
            fonts,
            missing: 0,
            data: vec![0; (ATLAS_SIZE * ATLAS_SIZE) as usize],
            entries: HashMap::new(),
            cursor: [PAD, PAD],
            shelf_h: 0,
            dirty: true,
            overflowed: 0,
        }
    }

    fn entry(&mut self, font: usize, id: GlyphId) -> Option<Entry> {
        let key = (font as u8, id.0);
        if let Some(e) = self.entries.get(&key) {
            return *e;
        }
        let f = self.fonts.faces[font].as_ref()?;
        let glyph: Glyph = id.with_scale_and_position(PxScale::from(RASTER_PX), point(0.0, 0.0));
        let entry = f.outline_glyph(glyph).and_then(|og| {
            let b = og.px_bounds();
            let (w, h) = (b.width() as u32, b.height() as u32);
            if self.cursor[0] + w + PAD > ATLAS_SIZE {
                self.cursor = [PAD, self.cursor[1] + self.shelf_h + PAD];
                self.shelf_h = 0;
            }
            if self.cursor[1] + h + PAD > ATLAS_SIZE {
                self.overflowed += 1;
                return None;
            }
            let [ox, oy] = self.cursor;
            og.draw(|x, y, c| {
                let i = ((oy + y) * ATLAS_SIZE + ox + x) as usize;
                self.data[i] = (c.clamp(0.0, 1.0) * 255.0).round() as u8;
            });
            self.cursor[0] += w + PAD;
            self.shelf_h = self.shelf_h.max(h);
            self.dirty = true;
            let s = ATLAS_SIZE as f32;
            Some(Entry {
                uv: [
                    ox as f32 / s,
                    oy as f32 / s,
                    (ox + w) as f32 / s,
                    (oy + h) as f32 / s,
                ],
                min: [b.min.x, b.min.y],
                size: [w as f32, h as f32],
            })
        });
        self.entries.insert(key, entry);
        entry
    }

    /// Load a font (glyphs of other fonts stay cached).
    pub fn insert_font(&mut self, font: Font, data: Vec<u8>) -> Result<(), ab_glyph::InvalidFont> {
        self.fonts.insert(font, data)?;
        self.missing &= !(1 << font_index(font));
        Ok(())
    }

    pub fn fonts(&self) -> &Fonts {
        &self.fonts
    }

    /// Lay out a text node into quads (appended to `out`). Text whose font is
    /// not loaded produces no quads and is recorded in [`Atlas::missing`].
    pub fn layout(&mut self, text: &Text, out: &mut Vec<GlyphQuad>) {
        let fi = font_index(text.font);
        let Some(font) = self.fonts.faces[fi].clone() else {
            self.missing |= 1 << fi;
            return;
        };
        let (wpp, pens) = pen_layout(&font, text);
        let mut index = 0u32;
        for (id, x, baseline) in pens {
            let Some(e) = self.entry(fi, id) else {
                continue;
            };
            let left = (x + e.min[0]) * wpp;
            let top = (baseline - e.min[1]) * wpp;
            out.push(GlyphQuad {
                rect: [left, top - e.size[1] * wpp, left + e.size[0] * wpp, top],
                uv: e.uv,
                index,
            });
            index += 1;
        }
    }
}

/// Lay `text` out: world units per raster pixel, and each glyph's pen
/// position (x, baseline y up) in raster pixels, in reading order.
pub(crate) fn pen_layout(font: &FontArc, text: &Text) -> (f32, Vec<(GlyphId, f32, f32)>) {
    let scaled = font.as_scaled(PxScale::from(RASTER_PX));
    let cap_px = font
        .outline_glyph(font.glyph_id('H').with_scale(PxScale::from(RASTER_PX)))
        .map(|g| g.px_bounds().height())
        .unwrap_or(RASTER_PX * 0.7)
        .max(1.0);
    let wpp = text.size.max(1e-4) / cap_px; // world units per pixel
    let em_px = RASTER_PX * font.units_per_em().unwrap_or(1000.0) / font.height_unscaled();
    let spacing = text.letter_spacing * em_px;
    let line_h = (scaled.height() + scaled.line_gap()) * 1.05;
    let max_px = if text.max_width > 0.0 {
        text.max_width / wpp
    } else {
        f32::INFINITY
    };

    // Greedy word wrap into lines of (glyph id, x) in pixels.
    let wrap = |limit: f32| -> (Vec<Vec<(GlyphId, f32)>>, Vec<f32>) {
        let mut lines: Vec<Vec<(GlyphId, f32)>> = vec![Vec::new()];
        let mut widths = vec![0.0f32];
        for (li, para) in text.content.split('\n').enumerate() {
            if li > 0 {
                lines.push(Vec::new());
                widths.push(0.0);
            }
            let mut pen = 0.0f32;
            let mut prev: Option<GlyphId> = None;
            for word in para.split_inclusive(' ') {
                let ids: Vec<GlyphId> = word.chars().map(|c| font.glyph_id(c)).collect();
                let word_w: f32 = ids.iter().map(|id| scaled.h_advance(*id) + spacing).sum();
                let trimmed_w = word_w
                    - if word.ends_with(' ') {
                        scaled.h_advance(font.glyph_id(' ')) + spacing
                    } else {
                        0.0
                    };
                if pen > 0.0 && pen + trimmed_w > limit {
                    lines.push(Vec::new());
                    widths.push(0.0);
                    pen = 0.0;
                    prev = None;
                }
                let line = lines.last_mut().expect("non-empty");
                for id in ids {
                    if let Some(p) = prev {
                        pen += scaled.kern(p, id);
                    }
                    line.push((id, pen));
                    pen += scaled.h_advance(id) + spacing;
                    prev = Some(id);
                }
                *widths.last_mut().expect("non-empty") = pen
                    - if word.ends_with(' ') {
                        scaled.h_advance(font.glyph_id(' ')) + spacing
                    } else {
                        0.0
                    };
            }
        }
        (lines, widths)
    };
    let (mut lines, mut widths) = wrap(max_px);
    // Balanced wrapping: the narrowest width that keeps the same number
    // of lines, so captions break evenly instead of leaving an orphan.
    if lines.len() > 1 && max_px.is_finite() {
        let n = lines.len();
        let (mut lo, mut hi) = (max_px * 0.3, max_px);
        for _ in 0..18 {
            let mid = (lo + hi) / 2.0;
            if wrap(mid).0.len() <= n {
                hi = mid;
            } else {
                lo = mid;
            }
        }
        (lines, widths) = wrap(hi);
    }

    // Center the block vertically on the node origin (cap-height based).
    let block_h = (lines.len() - 1) as f32 * line_h + cap_px;
    let first_baseline = block_h / 2.0 - cap_px; // y up, pixels
    let mut pens = Vec::new();
    for (li, line) in lines.iter().enumerate() {
        let w = widths[li];
        let x0 = match text.align {
            TextAlign::Left => 0.0,
            TextAlign::Center => -w / 2.0,
            TextAlign::Right => -w,
        };
        let baseline = first_baseline - li as f32 * line_h;
        pens.extend(line.iter().map(|&(id, x)| (id, x0 + x, baseline)));
    }
    (wpp, pens)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(json: &str) -> Text {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn missing_fonts_are_reported_then_loaded() {
        let mut atlas = Atlas::with_fonts(Fonts::empty());
        let t = text(r#"{"content": "Hi", "font": "space_grotesk"}"#);
        let mut q = Vec::new();
        atlas.layout(&t, &mut q);
        assert!(q.is_empty());
        assert_eq!(atlas.missing, 1 << font_index(Font::SpaceGrotesk));
        let data = std::fs::read(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/assets/fonts/space-grotesk-semibold.ttf"
        ))
        .unwrap();
        atlas.insert_font(Font::SpaceGrotesk, data).unwrap();
        assert_eq!(atlas.missing, 0);
        atlas.layout(&t, &mut q);
        assert_eq!(q.len(), 2);
        assert!(atlas.insert_font(Font::Inter, vec![1, 2, 3]).is_err());
    }

    #[test]
    fn cap_height_matches_size_and_center_alignment() {
        let mut atlas = Atlas::new();
        let mut q = Vec::new();
        atlas.layout(&text(r#"{"content": "HH", "size": 0.5}"#), &mut q);
        assert_eq!(q.len(), 2);
        let h = q[0].rect[3] - q[0].rect[1];
        assert!((h - 0.5).abs() < 0.02, "cap height {h}");
        let (min, max) = (q[0].rect[0], q[1].rect[2]);
        assert!((min + max).abs() < 0.05, "centered: {min} {max}");
        assert!(
            (q[0].rect[1] + q[0].rect[3]).abs() < 0.02,
            "vertically centered"
        );
    }

    #[test]
    fn wraps_at_max_width_and_is_deterministic() {
        let t = text(
            r#"{"content": "one two three four", "size": 0.3, "max_width": 1.2, "align": "left"}"#,
        );
        let mut a = Vec::new();
        let mut b = Vec::new();
        Atlas::new().layout(&t, &mut a);
        Atlas::new().layout(&t, &mut b);
        assert_eq!(a, b);
        assert!(
            a.iter().all(|g| g.rect[2] <= 1.3),
            "wrapped within max width"
        );
        let lines = a
            .iter()
            .map(|g| (g.rect[3] * 100.0).round() as i32)
            .collect::<std::collections::BTreeSet<_>>();
        assert!(lines.len() >= 2);
        assert!(a.iter().all(|g| g.rect[0] >= -0.05), "left aligned");
    }

    #[test]
    fn balanced_wrap_avoids_orphans() {
        let t =
            text(r#"{"content": "Made by an agent in 3 seconds", "size": 0.2, "max_width": 3.6}"#);
        let mut q = Vec::new();
        Atlas::new().layout(&t, &mut q);
        let mut by_center: Vec<&GlyphQuad> = q.iter().collect();
        by_center.sort_by(|a, b| (b.rect[1] + b.rect[3]).total_cmp(&(a.rect[1] + a.rect[3])));
        let mut rows: Vec<(f32, f32, f32)> = Vec::new(); // (center, min x, max x)
        for g in by_center {
            let c = (g.rect[1] + g.rect[3]) / 2.0;
            match rows.last_mut() {
                Some(r) if (r.0 - c).abs() < 0.12 => {
                    r.1 = r.1.min(g.rect[0]);
                    r.2 = r.2.max(g.rect[2]);
                }
                _ => rows.push((c, g.rect[0], g.rect[2])),
            }
        }
        let widths: Vec<f32> = rows.iter().map(|r| r.2 - r.1).collect();
        assert_eq!(widths.len(), 2, "{widths:?}");
        let ratio = widths[0].min(widths[1]) / widths[0].max(widths[1]);
        assert!(ratio > 0.6, "balanced lines: {widths:?}");
    }
}
