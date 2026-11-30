//! RGBA8 images: PNG encode/decode and tolerance-based comparison.

use std::io::Write;
use std::path::Path;

use crate::RenderError;

/// An 8-bit sRGB RGBA image (row-major, no padding).
#[derive(Debug, Clone, PartialEq)]
pub struct Image {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
}

/// How different two images are.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Diff {
    /// Mean absolute channel difference, 0..255.
    pub mean: f64,
    /// Largest channel difference, 0..255.
    pub max: u8,
    /// Fraction of pixels with any channel differing by more than 32.
    pub outliers: f64,
}

impl Image {
    pub fn pixel(&self, x: u32, y: u32) -> [u8; 4] {
        let i = ((y * self.width + x) * 4) as usize;
        [
            self.data[i],
            self.data[i + 1],
            self.data[i + 2],
            self.data[i + 3],
        ]
    }

    pub fn encode_png(&self) -> Vec<u8> {
        let mut out = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut out, self.width, self.height);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            enc.set_source_srgb(png::SrgbRenderingIntent::Perceptual);
            let mut w = enc.write_header().expect("png header");
            w.write_image_data(&self.data).expect("png data");
        }
        out
    }

    pub fn save_png(&self, path: impl AsRef<Path>) -> Result<(), RenderError> {
        let mut f = std::fs::File::create(path)?;
        f.write_all(&self.encode_png())?;
        Ok(())
    }

    pub fn load_png(path: impl AsRef<Path>) -> Result<Self, RenderError> {
        let file = std::fs::File::open(path)?;
        let mut dec = png::Decoder::new(std::io::BufReader::new(file));
        dec.set_transformations(png::Transformations::EXPAND | png::Transformations::ALPHA);
        let mut reader = dec
            .read_info()
            .map_err(|e| RenderError::Readback(e.to_string()))?;
        let mut buf = vec![0; reader.output_buffer_size().unwrap_or(0)];
        let info = reader
            .next_frame(&mut buf)
            .map_err(|e| RenderError::Readback(e.to_string()))?;
        buf.truncate(info.buffer_size());
        if info.color_type != png::ColorType::Rgba {
            return Err(RenderError::Readback(format!(
                "expected RGBA PNG, got {:?}",
                info.color_type
            )));
        }
        Ok(Self {
            width: info.width,
            height: info.height,
            data: buf,
        })
    }

    /// Compare two same-sized images.
    pub fn diff(&self, other: &Image) -> Option<Diff> {
        if self.width != other.width || self.height != other.height {
            return None;
        }
        let (mut sum, mut max, mut outliers) = (0u64, 0u8, 0u64);
        for (a, b) in self.data.chunks_exact(4).zip(other.data.chunks_exact(4)) {
            let mut px_max = 0u8;
            for k in 0..4 {
                let d = a[k].abs_diff(b[k]);
                sum += d as u64;
                px_max = px_max.max(d);
            }
            max = max.max(px_max);
            if px_max > 32 {
                outliers += 1;
            }
        }
        let px = (self.width * self.height) as f64;
        Some(Diff {
            mean: sum as f64 / (px * 4.0),
            max,
            outliers: outliers as f64 / px,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn png_roundtrip_and_diff() {
        let img = Image {
            width: 2,
            height: 1,
            data: vec![255, 0, 0, 255, 0, 0, 255, 128],
        };
        let dir = std::env::temp_dir().join("motion-sdk-image-test.png");
        img.save_png(&dir).unwrap();
        let back = Image::load_png(&dir).unwrap();
        assert_eq!(img, back);
        let d = img.diff(&back).unwrap();
        assert_eq!((d.mean, d.max, d.outliers), (0.0, 0, 0.0));
        let mut other = img.clone();
        other.data[0] = 155;
        let d = img.diff(&other).unwrap();
        assert_eq!(d.max, 100);
        assert_eq!(d.outliers, 0.5);
    }
}
