//! View names in a 5x7 pixel font, stamped into a quadrant's corner.

use super::Rect;
use crate::image::Image;

fn glyph(c: char) -> [u8; 7] {
    match c {
        'F' => [0x1F, 0x10, 0x10, 0x1E, 0x10, 0x10, 0x10],
        'R' => [0x1E, 0x11, 0x11, 0x1E, 0x14, 0x12, 0x11],
        'O' => [0x0E, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0E],
        'N' => [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
        'T' => [0x1F, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
        'I' => [0x0E, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0E],
        'G' => [0x0E, 0x11, 0x10, 0x17, 0x11, 0x11, 0x0F],
        'H' => [0x11, 0x11, 0x11, 0x1F, 0x11, 0x11, 0x11],
        'P' => [0x1E, 0x11, 0x11, 0x1E, 0x10, 0x10, 0x10],
        '3' => [0x1E, 0x01, 0x01, 0x0E, 0x01, 0x01, 0x1E],
        '4' => [0x02, 0x06, 0x0A, 0x12, 0x1F, 0x02, 0x02],
        '/' => [0x01, 0x02, 0x02, 0x04, 0x08, 0x08, 0x10],
        _ => [0; 7],
    }
}

/// Stamp `text` near the top-left of `r`, scaled with the quadrant, with a
/// one-pixel shadow so it reads on any backdrop.
pub(crate) fn stamp(img: &mut Image, r: Rect, text: &str) {
    let scale = (r.w.min(r.h) / 160).clamp(1, 4);
    let pad = 4 * scale;
    let mut put = |x: u32, y: u32, rgb: [u8; 3]| {
        if x < r.x + r.w && y < r.y + r.h && x < img.width && y < img.height {
            let i = ((y * img.width + x) * 4) as usize;
            img.data[i..i + 3].copy_from_slice(&rgb);
        }
    };
    for (rgb, shift) in [([8u8, 8, 10], 1), ([214u8, 216, 222], 0)] {
        for (k, c) in text.chars().enumerate() {
            let x0 = r.x + pad + k as u32 * 6 * scale + shift;
            for (row, bits) in glyph(c).iter().enumerate() {
                for col in 0..5u32 {
                    if bits >> (4 - col) & 1 == 0 {
                        continue;
                    }
                    for dy in 0..scale {
                        for dx in 0..scale {
                            put(
                                x0 + col * scale + dx,
                                r.y + pad + row as u32 * scale + dy + shift,
                                rgb,
                            );
                        }
                    }
                }
            }
        }
    }
}
