//! Deterministic frame production with optional motion blur.

use motion_sdk_render::{Image, RenderOptions, Renderer};
use motion_sdk_spec::ResolvedExport;

use crate::ExportError;

/// Renders the frames of one export.
pub struct FrameRenderer<'a> {
    renderer: &'a mut Renderer,
    export: ResolvedExport,
    accum: Vec<f32>,
}

impl<'a> FrameRenderer<'a> {
    pub fn new(renderer: &'a mut Renderer, export: ResolvedExport) -> Self {
        Self {
            renderer,
            export,
            accum: Vec::new(),
        }
    }

    pub fn export(&self) -> &ResolvedExport {
        &self.export
    }

    pub fn options(&self) -> RenderOptions {
        RenderOptions {
            width: self.export.width,
            height: self.export.height,
            framing: self.export.framing,
        }
    }

    /// Frame `i` of the export (`i` may be `frame_count()`, the frame a loop
    /// wraps to).
    pub fn frame(&mut self, i: u64) -> Result<Image, ExportError> {
        let times = self.export.subframe_times(i);
        self.blend(&times)
    }

    /// The average of the frames at `times`, blended in linear light.
    pub fn blend(&mut self, times: &[f64]) -> Result<Image, ExportError> {
        let opts = self.options();
        if let [t] = times {
            return Ok(self.renderer.render(*t, opts)?);
        }
        let n = (opts.width * opts.height * 4) as usize;
        self.accum.clear();
        self.accum.resize(n, 0.0);
        let lut = srgb_to_linear_lut();
        for &t in times {
            let img = self.renderer.render(t, opts)?;
            for (px, a) in img.data.chunks_exact(4).zip(self.accum.chunks_exact_mut(4)) {
                a[0] += lut[px[0] as usize];
                a[1] += lut[px[1] as usize];
                a[2] += lut[px[2] as usize];
                a[3] += px[3] as f32;
            }
        }
        let inv = 1.0 / times.len() as f32;
        let enc = linear_to_srgb_lut();
        let last = (enc.len() - 1) as f32;
        let mut data = vec![0u8; n];
        for (px, a) in data.chunks_exact_mut(4).zip(self.accum.chunks_exact(4)) {
            for c in 0..3 {
                px[c] = enc[((a[c] * inv).clamp(0.0, 1.0) * last + 0.5) as usize];
            }
            px[3] = (a[3] * inv + 0.5) as u8;
        }
        Ok(Image {
            width: opts.width,
            height: opts.height,
            data,
        })
    }
}

fn srgb_to_linear_lut() -> [f32; 256] {
    std::array::from_fn(|i| motion_sdk_render::srgb_to_linear(i as f32 / 255.0))
}

/// 12-bit linear to 8-bit sRGB.
fn linear_to_srgb_lut() -> Vec<u8> {
    (0..4096)
        .map(|i| {
            let l = i as f32 / 4095.0;
            let s = if l <= 0.003_130_8 {
                l * 12.92
            } else {
                1.055 * l.powf(1.0 / 2.4) - 0.055
            };
            (s * 255.0 + 0.5) as u8
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn luts_round_trip() {
        let dec = srgb_to_linear_lut();
        let enc = linear_to_srgb_lut();
        for v in 0..=255usize {
            let back = enc[(dec[v] * 4095.0 + 0.5) as usize] as i32;
            assert!((back - v as i32).abs() <= 1, "{v} -> {back}");
        }
    }
}
