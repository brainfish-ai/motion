//! MP4 through the built-in OpenH264 encoder (Cisco, BSD-2-Clause,
//! compiled from source by the `openh264` crate).

use std::path::Path;

use motion_sdk_render::Image;
use motion_sdk_spec::Quality;
use openh264::encoder::{
    BitRate, Complexity, Encoder, EncoderConfig, FrameRate, IntraFramePeriod, RateControlMode,
    VuiConfig,
};
use openh264::formats::YUVSlices;
use openh264::OpenH264API;

use super::yuv::I420;
use super::Mp4Muxer;
use crate::{ExportError, FrameSink};

pub struct OpenH264Sink {
    encoder: Encoder,
    mux: Mp4Muxer,
    yuv: I420,
    nals: Vec<u8>,
    bounds: Vec<(usize, usize)>,
}

impl OpenH264Sink {
    pub fn create(
        path: &Path,
        width: u32,
        height: u32,
        fps: u32,
        quality: Quality,
    ) -> Result<Self, ExportError> {
        let config = EncoderConfig::new()
            .bitrate(BitRate::from_bps(super::bitrate(
                width, height, fps, quality,
            )))
            .max_frame_rate(FrameRate::from_hz(fps as f32))
            .rate_control_mode(RateControlMode::Bitrate)
            .complexity(Complexity::High)
            .skip_frames(false)
            // A keyframe every 2 s for seeking and for players that loop.
            .intra_frame_period(IntraFramePeriod::from_num_frames(fps * 2))
            .num_threads(4)
            .vui(VuiConfig::bt709());
        let encoder = Encoder::with_api_config(OpenH264API::from_source(), config)
            .map_err(|e| ExportError::Encode(format!("openh264: {e}")))?;
        Ok(Self {
            encoder,
            mux: Mp4Muxer::create(path, width, height, fps)?,
            yuv: I420::default(),
            nals: Vec::new(),
            bounds: Vec::new(),
        })
    }
}

impl FrameSink for OpenH264Sink {
    fn push(&mut self, frame: &Image) -> Result<(), ExportError> {
        let (w, h) = (frame.width as usize, frame.height as usize);
        self.yuv.convert(&frame.data, w, h);
        let src = YUVSlices::new(
            (&self.yuv.y, &self.yuv.u, &self.yuv.v),
            (w, h),
            (w, w / 2, w / 2),
        );
        let bs = self
            .encoder
            .encode(&src)
            .map_err(|e| ExportError::Encode(format!("openh264: {e}")))?;
        self.nals.clear();
        self.bounds.clear();
        for l in 0..bs.num_layers() {
            let Some(layer) = bs.layer(l) else { continue };
            for n in 0..layer.nal_count() {
                if let Some(nal) = layer.nal_unit(n) {
                    let start = self.nals.len();
                    self.nals.extend_from_slice(nal);
                    self.bounds.push((start, self.nals.len()));
                }
            }
        }
        let nals = &self.nals;
        self.mux
            .push_frame(self.bounds.iter().map(|&(a, b)| &nals[a..b]))
    }

    fn finish(self: Box<Self>) -> Result<(), ExportError> {
        self.mux.finish().map(|_| ())
    }
}
