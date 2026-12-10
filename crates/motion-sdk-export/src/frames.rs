//! Deterministic frame production with optional motion blur.

use motion_sdk_render::{Image, RenderOptions, Renderer};
use motion_sdk_spec::{Caption, ResolvedExport};

use crate::captions::CaptionBurner;
use crate::ExportError;

/// Renders the frames of one export.
pub struct FrameRenderer<'a> {
    renderer: &'a mut Renderer,
    export: ResolvedExport,
    captions: Option<CaptionBurner>,
    accum: Vec<f32>,
    #[cfg(feature = "path-trace")]
    path_trace: Option<motion_sdk_render::PathTraceConfig>,
}

impl<'a> FrameRenderer<'a> {
    pub fn new(renderer: &'a mut Renderer, export: ResolvedExport) -> Self {
        Self {
            renderer,
            export,
            captions: None,
            accum: Vec::new(),
            #[cfg(feature = "path-trace")]
            path_trace: None,
        }
    }

    /// Enable path tracing for this export (native-only feature).
    #[cfg(feature = "path-trace")]
    pub fn with_path_trace(mut self, pt: motion_sdk_render::PathTraceConfig) -> Self {
        self.path_trace = Some(pt);
        self
    }

    /// Burn `captions` into every frame (inside the export's safe area).
    pub fn with_captions(mut self, captions: &[Caption]) -> Self {
        if !captions.is_empty() {
            let e = &self.export;
            self.captions = Some(CaptionBurner::new(captions, e.safe_area, e.width, e.height));
        }
        self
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

    /// Frame `i` of the export, captions included.
    pub fn frame(&mut self, i: u64) -> Result<Image, ExportError> {
        self.at(self.export.frame_time(i))
    }

    /// The frame shown at time `t` (motion blur and captions included), for
    /// stills at arbitrary times.
    pub fn at(&mut self, t: f64) -> Result<Image, ExportError> {
        let times = self.times(t);
        let mut img = self.blend(&times)?;
        if let Some(c) = &mut self.captions {
            c.apply(&mut img, t);
        }
        Ok(img)
    }

    /// Frame `i` without captions (`i` may be `frame_count()`, the frame a
    /// loop wraps to).
    pub fn scene_frame(&mut self, i: u64) -> Result<Image, ExportError> {
        let times = self.times(self.export.frame_time(i));
        self.blend(&times)
    }

    /// Subframe times for the frame at `t`: a shot's own `motion_blur` (or
    /// a whip's) wins over the export's.
    fn times(&self, t: f64) -> Vec<f64> {
        let shot = motion_sdk_spec::shot::motion_blur_at(self.renderer.shots(), t);
        match shot.or(self.export.motion_blur) {
            Some(mb) => mb.offsets(self.export.fps).map(|o| t + o).collect(),
            None => vec![t],
        }
    }

    /// The average of the frames at `times`, blended in linear light.
    pub fn blend(&mut self, times: &[f64]) -> Result<Image, ExportError> {
        let opts = self.options();

        // Path tracing: single-frame only (no motion blur yet)
        #[cfg(feature = "path-trace")]
        if let Some(pt) = &self.path_trace {
            if let [t] = times {
                return Ok(self.renderer.render_path_traced(
                    *t,
                    opts,
                    pt.samples,
                    pt.max_bounces,
                )?);
            } else {
                return Err(ExportError::Invalid(
                    "path tracing with motion blur not yet supported".into(),
                ));
            }
        }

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
