//! PNG sequences: `frame_00000.png`, `frame_00001.png`, ... in a directory.
//!
//! PNG compression is by far the slowest part of writing a frame, and frames
//! are independent, so a small pool of threads encodes them concurrently.
//! Each file depends only on its frame, so the output is identical to
//! writing them one by one.

use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::JoinHandle;

use motion_sdk_render::Image;

use crate::{ExportError, FrameSink};

pub struct PngSequence {
    next: u64,
    tx: Option<mpsc::SyncSender<(u64, Image)>>,
    workers: Vec<JoinHandle<Result<(), ExportError>>>,
}

impl PngSequence {
    /// Write into `dir`, creating it if needed. Frames are encoded on as
    /// many threads as the global thread pool has (`--jobs`).
    pub fn create(dir: &Path) -> Result<Self, ExportError> {
        Self::with_workers(dir, rayon::current_num_threads())
    }

    /// Write into `dir`, encoding on `workers` threads.
    pub fn with_workers(dir: &Path, workers: usize) -> Result<Self, ExportError> {
        std::fs::create_dir_all(dir)?;
        let workers = workers.max(1);
        // One frame queued per worker keeps them busy without piling up
        // full-resolution frames in memory.
        let (tx, rx) = mpsc::sync_channel::<(u64, Image)>(workers);
        let rx = Arc::new(Mutex::new(rx));
        let workers = (0..workers)
            .map(|_| {
                let rx = Arc::clone(&rx);
                let dir = dir.to_path_buf();
                std::thread::spawn(move || -> Result<(), ExportError> {
                    loop {
                        let job = rx.lock().unwrap_or_else(|e| e.into_inner()).recv();
                        let Ok((i, frame)) = job else { return Ok(()) };
                        frame.save_png(Self::frame_path(&dir, i))?;
                    }
                })
            })
            .collect();
        Ok(Self {
            next: 0,
            tx: Some(tx),
            workers,
        })
    }

    /// Path of frame `i` in a sequence directory.
    pub fn frame_path(dir: &Path, i: u64) -> PathBuf {
        dir.join(format!("frame_{i:05}.png"))
    }

    fn join(&mut self) -> Result<(), ExportError> {
        self.tx = None;
        let mut result = Ok(());
        for w in self.workers.drain(..) {
            let r = w
                .join()
                .unwrap_or_else(|_| Err(ExportError::Encode("PNG encoder panicked".into())));
            result = result.and(r);
        }
        result
    }
}

impl FrameSink for PngSequence {
    fn push(&mut self, frame: &Image) -> Result<(), ExportError> {
        self.push_owned(frame.clone())
    }

    fn push_owned(&mut self, frame: Image) -> Result<(), ExportError> {
        let i = self.next;
        self.next += 1;
        let sent = self
            .tx
            .as_ref()
            .is_some_and(|tx| tx.send((i, frame)).is_ok());
        if sent {
            return Ok(());
        }
        match self.join() {
            Ok(()) => Err(ExportError::Encode("PNG encoders stopped early".into())),
            Err(e) => Err(e),
        }
    }

    fn finish(mut self: Box<Self>) -> Result<(), ExportError> {
        self.join()
    }
}

impl Drop for PngSequence {
    fn drop(&mut self) {
        let _ = self.join();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(i: u32) -> Image {
        let (width, height) = (37u32, 21u32);
        let data = (0..width * height * 4)
            .map(|k| (k.wrapping_mul(31) ^ i.wrapping_mul(97)) as u8)
            .collect();
        Image {
            width,
            height,
            data,
        }
    }

    fn write(dir: &Path, workers: usize) {
        let mut seq = Box::new(PngSequence::with_workers(dir, workers).unwrap());
        for i in 0..12 {
            seq.push_owned(frame(i)).unwrap();
        }
        seq.finish().unwrap();
    }

    #[test]
    fn worker_count_does_not_change_output() {
        let root = std::env::temp_dir().join(format!("motion-png-seq-{}", std::process::id()));
        let (one, many) = (root.join("one"), root.join("many"));
        write(&one, 1);
        write(&many, 4);
        for i in 0..12 {
            let a = std::fs::read(PngSequence::frame_path(&one, i)).unwrap();
            let b = std::fs::read(PngSequence::frame_path(&many, i)).unwrap();
            assert_eq!(a, b, "frame {i}");
        }
        assert!(!PngSequence::frame_path(&many, 12).exists());
        std::fs::remove_dir_all(root).unwrap();
    }
}
