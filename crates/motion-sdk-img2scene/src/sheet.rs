//! The side-by-side sheet an agent looks at: reference, render, and the two
//! silhouettes overlaid (green both, red missing from the render, blue extra
//! in the render), with the two palettes underneath (reference on top).

use motion_sdk_render::Image;

use crate::metrics::{resize, Analysis, Mask, Swatch};

const PANEL_HEIGHT: u32 = 320;
const GAP: u32 = 12;
const STRIP: u32 = 18;
const PAPER: [u8; 3] = [250, 250, 250];

const BOTH: [u8; 3] = [64, 168, 96];
const MISSING: [u8; 3] = [222, 64, 64];
const EXTRA: [u8; 3] = [64, 112, 230];
const NEITHER: [u8; 3] = [236, 236, 236];

fn blit(dst: &mut Image, src: &Image, ox: u32, oy: u32) {
    for y in 0..src.height {
        for x in 0..src.width {
            let s = ((y * src.width + x) * 4) as usize;
            let d = (((oy + y) * dst.width + ox + x) * 4) as usize;
            dst.data[d..d + 3].copy_from_slice(&src.data[s..s + 3]);
            dst.data[d + 3] = 255;
        }
    }
}

fn fill(dst: &mut Image, rect: [u32; 4], c: [u8; 3]) {
    for y in rect[1]..rect[3].min(dst.height) {
        for x in rect[0]..rect[2].min(dst.width) {
            let d = ((y * dst.width + x) * 4) as usize;
            dst.data[d..d + 4].copy_from_slice(&[c[0], c[1], c[2], 255]);
        }
    }
}

fn overlay(a: &Mask, b: &Mask, w: u32, h: u32) -> Image {
    let mut data = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            let sx = (x as usize * a.width / w as usize).min(a.width - 1);
            let sy = (y as usize * a.height / h as usize).min(a.height - 1);
            let i = sy * a.width + sx;
            let c = match (a.bits[i], b.bits[i]) {
                (true, true) => BOTH,
                (true, false) => MISSING,
                (false, true) => EXTRA,
                (false, false) => NEITHER,
            };
            data.extend_from_slice(&[c[0], c[1], c[2], 255]);
        }
    }
    Image {
        width: w,
        height: h,
        data,
    }
}

fn parse_hex(s: &str) -> [u8; 3] {
    let v = u32::from_str_radix(s.trim_start_matches('#'), 16).unwrap_or(0);
    [(v >> 16) as u8, (v >> 8) as u8, v as u8]
}

fn strip(dst: &mut Image, swatches: &[Swatch], x0: u32, y0: u32, width: u32) {
    let mut x = x0;
    let total: f64 = swatches.iter().map(|s| s.weight).sum::<f64>().max(1e-9);
    for (i, s) in swatches.iter().enumerate() {
        let w = if i + 1 == swatches.len() {
            x0 + width - x
        } else {
            ((s.weight / total) * f64::from(width)).round() as u32
        };
        fill(dst, [x, y0, x + w, y0 + STRIP], parse_hex(&s.color));
        x += w;
    }
}

/// Build the sheet for an analysis.
pub fn sheet(a: &Analysis) -> Image {
    let (ww, wh) = (a.reference.width, a.reference.height);
    let pw = (u64::from(ww) * u64::from(PANEL_HEIGHT) / u64::from(wh)).max(1) as u32;
    let width = GAP * 4 + pw * 3;
    let height = GAP * 3 + PANEL_HEIGHT + STRIP * 2 + 4;
    let mut out = Image {
        width,
        height,
        data: vec![0; (width * height * 4) as usize],
    };
    fill(&mut out, [0, 0, width, height], PAPER);
    blit(&mut out, &resize(&a.reference, pw, PANEL_HEIGHT), GAP, GAP);
    blit(
        &mut out,
        &resize(&a.render, pw, PANEL_HEIGHT),
        GAP * 2 + pw,
        GAP,
    );
    blit(
        &mut out,
        &overlay(&a.mask_reference, &a.mask_render, pw, PANEL_HEIGHT),
        GAP * 3 + pw * 2,
        GAP,
    );
    let y = GAP * 2 + PANEL_HEIGHT;
    let inner = width - GAP * 2;
    strip(&mut out, &a.metrics.palette.reference, GAP, y, inner);
    strip(
        &mut out,
        &a.metrics.palette.render,
        GAP,
        y + STRIP + 4,
        inner,
    );
    out
}
