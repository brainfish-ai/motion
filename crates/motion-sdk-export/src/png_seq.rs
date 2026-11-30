//! PNG sequences: `frame_00000.png`, `frame_00001.png`, ... in a directory.

use std::path::{Path, PathBuf};

use motion_sdk_render::Image;

use crate::{ExportError, FrameSink};

pub struct PngSequence {
    dir: PathBuf,
    next: u64,
}

impl PngSequence {
    /// Write into `dir`, creating it if needed.
    pub fn create(dir: &Path) -> Result<Self, ExportError> {
        std::fs::create_dir_all(dir)?;
        Ok(Self {
            dir: dir.to_path_buf(),
            next: 0,
        })
    }

    /// Path of frame `i` in a sequence directory.
    pub fn frame_path(dir: &Path, i: u64) -> PathBuf {
        dir.join(format!("frame_{i:05}.png"))
    }
}

impl FrameSink for PngSequence {
    fn push(&mut self, frame: &Image) -> Result<(), ExportError> {
        frame.save_png(Self::frame_path(&self.dir, self.next))?;
        self.next += 1;
        Ok(())
    }

    fn finish(self: Box<Self>) -> Result<(), ExportError> {
        Ok(())
    }
}
