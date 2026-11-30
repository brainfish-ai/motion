//! MP4 through an `ffmpeg` binary on PATH (libx264), fed raw RGBA frames.
//!
//! Optional: nothing is linked. libx264 is GPL and H.264 is patent
//! encumbered; using it is between you and your ffmpeg build.

use std::io::{BufWriter, Write};
use std::path::Path;
use std::process::{Child, ChildStdin, Command, Stdio};

use motion_sdk_render::Image;
use motion_sdk_spec::Quality;

use crate::{ExportError, FrameSink};

/// Whether `ffmpeg` with libx264 is on PATH.
pub fn available() -> bool {
    Command::new("ffmpeg")
        .args(["-hide_banner", "-encoders"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map(|o| o.status.success() && String::from_utf8_lossy(&o.stdout).contains("libx264"))
        .unwrap_or(false)
}

pub struct FfmpegSink {
    child: Child,
    stdin: Option<BufWriter<ChildStdin>>,
}

impl FfmpegSink {
    pub fn spawn(
        path: &Path,
        width: u32,
        height: u32,
        fps: u32,
        quality: Quality,
    ) -> Result<Self, ExportError> {
        if !available() {
            return Err(ExportError::Unsupported(
                "ffmpeg encoder (no ffmpeg with libx264 on PATH)".into(),
            ));
        }
        let crf = match quality {
            Quality::Draft => "28",
            Quality::Standard => "22",
            Quality::High => "18",
        };
        let mut child = Command::new("ffmpeg")
            .args(["-hide_banner", "-loglevel", "error", "-y"])
            .args(["-f", "rawvideo", "-pix_fmt", "rgba"])
            .args(["-s", &format!("{width}x{height}")])
            .args(["-framerate", &fps.to_string()])
            .args(["-i", "-"])
            .args([
                "-vf",
                "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p",
            ])
            .args(["-c:v", "libx264", "-preset", "medium", "-crf", crf])
            .args([
                "-colorspace",
                "bt709",
                "-color_primaries",
                "bt709",
                "-color_trc",
                "bt709",
            ])
            .args(["-movflags", "+faststart", "-tag:v", "avc1"])
            .arg(path)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()?;
        let stdin = child.stdin.take().map(BufWriter::new);
        Ok(Self { child, stdin })
    }
}

impl FrameSink for FfmpegSink {
    fn push(&mut self, frame: &Image) -> Result<(), ExportError> {
        let stdin = self.stdin.as_mut().expect("open until finish");
        stdin
            .write_all(&frame.data)
            .map_err(|e| ExportError::Encode(format!("ffmpeg stopped reading: {e}")))
    }

    fn finish(mut self: Box<Self>) -> Result<(), ExportError> {
        if let Some(mut s) = self.stdin.take() {
            s.flush()?;
        }
        let out =
            std::mem::replace(&mut self.child, Command::new("true").spawn()?).wait_with_output()?;
        if !out.status.success() {
            return Err(ExportError::Encode(format!(
                "ffmpeg failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            )));
        }
        Ok(())
    }
}
