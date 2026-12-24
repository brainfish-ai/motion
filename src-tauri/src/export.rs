//! Writing stills and videos. MP4 is encoded by the system's ffmpeg when it is installed;
//! Motion Studio does not ship an encoder.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::process::Command;

type Result<T> = std::result::Result<T, String>;

pub const MAX_FRAMES: u32 = 3600;
const MAX_FRAME_BYTES: usize = 32 * 1024 * 1024;
const MAX_VIDEO_BYTES: usize = 512 * 1024 * 1024;
const MISSING_FFMPEG: &str = "ffmpeg was not found on this computer, so no MP4 was written. \
                              Install ffmpeg, or export WebM, which needs nothing extra.";
/// GUI apps on macOS start with a short PATH, so the usual install folders are tried too.
const CANDIDATES: [&str; 3] = [
    "ffmpeg",
    "/opt/homebrew/bin/ffmpeg",
    "/usr/local/bin/ffmpeg",
];

/// The bytes of a `data:<mime>;base64,` URL whose type is one of `mimes`.
pub fn decode(url: &str, mimes: &[&str], limit: usize) -> Result<Vec<u8>> {
    let (mime, data) = url
        .strip_prefix("data:")
        .and_then(|rest| rest.split_once(";base64,"))
        .ok_or("expected a base64 data URL")?;
    let base = mime.split(';').next().unwrap_or_default();
    if !mimes.contains(&base) {
        return Err(format!("unsupported type {base}"));
    }
    if data.len() / 4 * 3 > limit {
        return Err("the file is too large".into());
    }
    STANDARD
        .decode(data)
        .map_err(|_| "the data is not valid base64".into())
}

pub fn png(url: &str) -> Result<Vec<u8>> {
    decode(url, &["image/png"], MAX_FRAME_BYTES)
}

pub fn video(url: &str) -> Result<Vec<u8>> {
    decode(url, &["video/webm", "video/mp4"], MAX_VIDEO_BYTES)
}

/// Where one export's frames wait to be encoded.
pub fn job_dir(cache: &Path, job: &str) -> Result<PathBuf> {
    let ok = !job.is_empty()
        && job.len() <= 64
        && job.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if !ok {
        return Err("invalid export id".into());
    }
    Ok(cache.join("exports").join(job))
}

pub fn stage_frame(dir: &Path, index: u32, url: &str) -> Result<()> {
    if index >= MAX_FRAMES {
        return Err(format!("at most {MAX_FRAMES} frames"));
    }
    let bytes = png(url)?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(format!("frame_{index:05}.png")), bytes).map_err(|e| e.to_string())
}

/// `name.ext`, or `name-2.ext` and so on when that exists.
pub fn free_file(dir: &Path, name: &str, extension: &str) -> PathBuf {
    let mut candidate = dir.join(format!("{name}.{extension}"));
    let mut n = 2;
    while candidate.exists() {
        candidate = dir.join(format!("{name}-{n}.{extension}"));
        n += 1;
    }
    candidate
}

fn ffmpeg_args(frames: &Path, fps: u32, out: &Path) -> Vec<std::ffi::OsString> {
    let mut args: Vec<std::ffi::OsString> = ["-y", "-loglevel", "error", "-framerate"]
        .iter()
        .map(Into::into)
        .collect();
    args.push(fps.to_string().into());
    args.push("-i".into());
    args.push(frames.join("frame_%05d.png").into());
    args.extend(
        [
            "-c:v",
            "libx264",
            "-preset",
            "medium",
            "-crf",
            "18",
            "-pix_fmt",
            "yuv420p",
            "-vf",
            "scale=trunc(iw/2)*2:trunc(ih/2)*2",
            "-movflags",
            "+faststart",
        ]
        .iter()
        .map(Into::into),
    );
    args.push(out.into());
    args
}

fn run(programs: &[&str], frames: &Path, fps: u32, out: &Path) -> Result<()> {
    if !(1..=120).contains(&fps) {
        return Err("fps must be between 1 and 120".into());
    }
    if !frames.join("frame_00000.png").is_file() {
        return Err("no frames were rendered".into());
    }
    for program in programs {
        match Command::new(program)
            .args(ffmpeg_args(frames, fps, out))
            .output()
        {
            Ok(done) if done.status.success() => return Ok(()),
            Ok(done) => {
                let said: String = String::from_utf8_lossy(&done.stderr)
                    .chars()
                    .take(400)
                    .collect();
                return Err(format!("ffmpeg could not encode H.264: {}", said.trim()));
            }
            Err(e) if e.kind() == ErrorKind::NotFound => continue,
            Err(e) => return Err(format!("could not run ffmpeg: {e}")),
        }
    }
    Err(MISSING_FFMPEG.into())
}

/// Encodes the staged frames into an H.264 MP4.
pub fn mux_mp4(frames: &Path, fps: u32, out: &Path) -> Result<()> {
    run(&CANDIDATES, frames, fps, out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("motion-export-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn pixel() -> String {
        // A 2×2 PNG.
        "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGP4z8AARAwQCgEAKfQF+4NUuoUAAAAASUVORK5CYII=".into()
    }

    #[test]
    fn frames_are_checked_and_stay_inside_their_job() {
        let cache = scratch("job");
        assert!(job_dir(&cache, "../escape").is_err());
        let dir = job_dir(&cache, "export-1").unwrap();
        stage_frame(&dir, 0, &pixel()).unwrap();
        assert!(dir.join("frame_00000.png").is_file());
        assert!(stage_frame(&dir, MAX_FRAMES, &pixel()).is_err());
        assert!(stage_frame(&dir, 1, "data:text/html;base64,PGI+").is_err());
        assert_eq!(
            free_file(&dir, "frame_00000", "png"),
            dir.join("frame_00000-2.png")
        );
        std::fs::remove_dir_all(cache).unwrap();
    }

    #[test]
    fn a_missing_ffmpeg_is_reported_plainly() {
        let dir = scratch("noffmpeg");
        stage_frame(&dir, 0, &pixel()).unwrap();
        let error = run(
            &["motion-studio-no-such-ffmpeg"],
            &dir,
            24,
            &dir.join("a.mp4"),
        )
        .unwrap_err();
        assert!(error.contains("ffmpeg was not found") && error.contains("WebM"));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
