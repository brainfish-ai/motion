//! sRGB RGBA to 8-bit 4:2:0 Y'CbCr (BT.709 matrix, limited range), the
//! format every H.264 player expects.

/// Planar I420 buffers.
#[derive(Debug, Clone, Default)]
pub struct I420 {
    pub width: usize,
    pub height: usize,
    pub y: Vec<u8>,
    pub u: Vec<u8>,
    pub v: Vec<u8>,
}

impl I420 {
    /// Convert `rgba` (`width` x `height`, both even).
    pub fn convert(&mut self, rgba: &[u8], width: usize, height: usize) {
        debug_assert!(width % 2 == 0 && height % 2 == 0);
        self.width = width;
        self.height = height;
        self.y.resize(width * height, 0);
        self.u.resize(width * height / 4, 0);
        self.v.resize(width * height / 4, 0);
        for (yrow, src) in self
            .y
            .chunks_exact_mut(width)
            .zip(rgba.chunks_exact(width * 4))
        {
            for (y, p) in yrow.iter_mut().zip(src.chunks_exact(4)) {
                let (r, g, b) = (p[0] as i32, p[1] as i32, p[2] as i32);
                *y = (16 + ((47 * r + 157 * g + 16 * b + 128) >> 8)) as u8;
            }
        }
        let cw = width / 2;
        for cy in 0..height / 2 {
            let top = &rgba[cy * 2 * width * 4..][..width * 4];
            let bot = &rgba[(cy * 2 + 1) * width * 4..][..width * 4];
            for cx in 0..cw {
                let mut s = [0i32; 3];
                for row in [top, bot] {
                    for k in 0..2 {
                        let p = &row[(cx * 2 + k) * 4..][..3];
                        s[0] += p[0] as i32;
                        s[1] += p[1] as i32;
                        s[2] += p[2] as i32;
                    }
                }
                // Sums of 4 pixels: shift 2 more.
                let (r, g, b) = (s[0], s[1], s[2]);
                self.u[cy * cw + cx] = (128 + ((-26 * r - 87 * g + 113 * b + 512) >> 10)) as u8;
                self.v[cy * cw + cx] = (128 + ((113 * r - 103 * g - 10 * b + 512) >> 10)) as u8;
            }
        }
    }
}

/// BT.709 limited-range Y'CbCr back to sRGB (for tests and checks).
pub fn to_rgb(y: u8, u: u8, v: u8) -> [u8; 3] {
    let y = (y as f32 - 16.0) * 255.0 / 219.0;
    let u = (u as f32 - 128.0) * 255.0 / 224.0;
    let v = (v as f32 - 128.0) * 255.0 / 224.0;
    let r = y + 1.5748 * v;
    let g = y - 0.1873 * u - 0.4681 * v;
    let b = y + 1.8556 * u;
    [r, g, b].map(|c| c.round().clamp(0.0, 255.0) as u8)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colors_round_trip() {
        for c in [
            [0u8, 0, 0],
            [255, 255, 255],
            [255, 0, 0],
            [0, 255, 0],
            [0, 0, 255],
            [255, 46, 196],
            [20, 10, 40],
        ] {
            let rgba: Vec<u8> = [c[0], c[1], c[2], 255].repeat(4);
            let mut yuv = I420::default();
            yuv.convert(&rgba, 2, 2);
            let back = to_rgb(yuv.y[0], yuv.u[0], yuv.v[0]);
            for k in 0..3 {
                assert!(
                    (back[k] as i32 - c[k] as i32).abs() <= 3,
                    "{c:?} -> {back:?}"
                );
            }
        }
        let mut yuv = I420::default();
        yuv.convert(&[0, 0, 0, 255].repeat(4), 2, 2);
        assert_eq!((yuv.y[0], yuv.u[0], yuv.v[0]), (16, 128, 128));
        yuv.convert(&[255; 16], 2, 2);
        assert_eq!((yuv.y[0], yuv.u[0], yuv.v[0]), (235, 128, 128));
    }
}
