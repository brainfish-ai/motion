//! MP4 (H.264) output: a small ISO-BMFF muxer, the built-in OpenH264
//! encoder and an optional `ffmpeg` encoder.

pub mod ffmpeg;
#[cfg(feature = "openh264")]
pub mod h264;
mod mux;
pub mod yuv;

pub use mux::{boxes, Mp4Info, Mp4Muxer};

/// Which H.264 encoder writes MP4s.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum VideoEncoder {
    /// OpenH264 when built in, else `ffmpeg` from PATH.
    #[default]
    Auto,
    /// Built-in OpenH264 (feature `openh264`).
    OpenH264,
    /// `ffmpeg` with libx264 found on PATH.
    Ffmpeg,
}

impl std::str::FromStr for VideoEncoder {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, String> {
        match s {
            "auto" => Ok(VideoEncoder::Auto),
            "openh264" => Ok(VideoEncoder::OpenH264),
            "ffmpeg" => Ok(VideoEncoder::Ffmpeg),
            _ => Err(format!("unknown encoder {s:?} (auto, openh264, ffmpeg)")),
        }
    }
}

impl VideoEncoder {
    /// The concrete encoder `Auto` stands for in this build.
    pub fn resolve(self) -> VideoEncoder {
        match self {
            VideoEncoder::Auto if cfg!(feature = "openh264") => VideoEncoder::OpenH264,
            VideoEncoder::Auto => VideoEncoder::Ffmpeg,
            e => e,
        }
    }
}

/// Target bitrate for a frame size and quality (bits per pixel per frame).
pub fn bitrate(width: u32, height: u32, fps: u32, quality: motion_sdk_spec::Quality) -> u32 {
    let bpp = match quality {
        motion_sdk_spec::Quality::Draft => 0.05,
        motion_sdk_spec::Quality::Standard => 0.1,
        motion_sdk_spec::Quality::High => 0.16,
    };
    (width as f64 * height as f64 * fps as f64 * bpp).min(60e6) as u32
}
