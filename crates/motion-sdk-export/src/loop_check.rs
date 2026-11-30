//! Seamless-loop verification: the frame after the last one (`start +
//! duration`, where playback wraps to) must match the first frame.
//!
//! Captions are left out (they are timed content, not part of the seam).

use crate::{ExportError, FrameRenderer};

/// Mean channel difference (0-255) allowed between the first frame and the
/// frame the loop wraps to.
pub const MAX_SEAM_MEAN: f64 = 1.0;
/// Fraction of pixels allowed to differ by more than 32.
pub const MAX_SEAM_OUTLIERS: f64 = 0.002;
/// The step from the last to the first frame may be at most this many
/// ordinary steps (plus one level), so motion doesn't visibly lurch.
pub const MAX_WRAP_STEP_RATIO: f64 = 2.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct LoopCheck {
    /// First frame vs the wrap frame (`frame_count()`): the seam.
    pub seam_mean: f64,
    pub seam_max: u8,
    pub seam_outliers: f64,
    /// Last frame vs the wrap frame: the change a viewer sees as playback
    /// wraps around.
    pub wrap_step_mean: f64,
    /// First vs second frame: an ordinary step of motion, for scale.
    pub step_mean: f64,
    pub seamless: bool,
}

impl std::fmt::Display for LoopCheck {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{}: first vs last+1 frame mean diff {:.3} (max {}, {:.3}% pixels > 32); wrap step {:.3} vs normal step {:.3}",
            if self.seamless { "seamless" } else { "loop jumps" },
            self.seam_mean,
            self.seam_max,
            self.seam_outliers * 100.0,
            self.wrap_step_mean,
            self.step_mean
        )
    }
}

/// Compare the first frame with the frame the loop wraps to, and the wrap
/// step with an ordinary step.
pub fn verify(source: &mut FrameRenderer<'_>) -> Result<LoopCheck, ExportError> {
    let n = source.export().frame_count();
    let first = source.scene_frame(0)?;
    let second = source.scene_frame(1.min(n))?;
    let last = source.scene_frame(n.saturating_sub(1))?;
    let wrap = source.scene_frame(n)?;
    let seam = first.diff(&wrap).expect("same size");
    let wrap_step = last.diff(&first).expect("same size").mean;
    let step = first.diff(&second).expect("same size").mean;
    Ok(LoopCheck {
        seam_mean: seam.mean,
        seam_max: seam.max,
        seam_outliers: seam.outliers,
        wrap_step_mean: wrap_step,
        step_mean: step,
        seamless: seam.mean <= MAX_SEAM_MEAN
            && seam.outliers <= MAX_SEAM_OUTLIERS
            && wrap_step <= step * MAX_WRAP_STEP_RATIO + 1.0,
    })
}
