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

const SUPPORTED_AUDIO_EXTS: [&str; 4] = ["mp3", "wav", "m4a", "aac"];

/// Optional audio track and beat-marker metadata for MP4 export.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct AudioOptions {
    pub path: PathBuf,
    #[serde(default)]
    pub fade_in_sec: f64,
    #[serde(default = "default_fade_out")]
    pub fade_out_sec: f64,
    #[serde(default = "default_volume")]
    pub volume: f64,
    #[serde(default)]
    pub beat_markers_sec: Vec<f64>,
}

fn default_fade_out() -> f64 {
    1.0
}

fn default_volume() -> f64 {
    1.0
}

pub fn validate_beat_markers(markers: &[f64]) -> Result<()> {
    let mut prev = -1.0;
    for &t in markers {
        if !t.is_finite() || t < 0.0 {
            return Err("beat marker timestamps must be finite and zero or greater".into());
        }
        if t < prev {
            return Err("beat marker timestamps must be sorted in ascending order".into());
        }
        prev = t;
    }
    Ok(())
}

pub fn validate_audio_options(audio: &AudioOptions) -> Result<()> {
    let ext = audio
        .path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !SUPPORTED_AUDIO_EXTS.contains(&ext.as_str()) {
        return Err(format!(
            "unsupported audio format `.{ext}`; use MP3, WAV, M4A, or AAC"
        ));
    }
    if !audio.path.is_file() {
        return Err(format!("audio file not found: {}", audio.path.display()));
    }
    if !audio.fade_in_sec.is_finite() || !(0.0..=10.0).contains(&audio.fade_in_sec) {
        return Err("audio fade-in must be between 0 and 10 seconds".into());
    }
    if !audio.fade_out_sec.is_finite() || !(0.0..=10.0).contains(&audio.fade_out_sec) {
        return Err("audio fade-out must be between 0 and 10 seconds".into());
    }
    if !audio.volume.is_finite() || !(0.0..=2.0).contains(&audio.volume) {
        return Err("audio volume must be between 0 and 2".into());
    }
    validate_beat_markers(&audio.beat_markers_sec)
}

fn count_staged_frames(frames: &Path) -> u32 {
    let mut n = 0u32;
    while n < MAX_FRAMES && frames.join(format!("frame_{n:05}.png")).is_file() {
        n += 1;
    }
    n
}

fn build_audio_filter(duration_sec: f64, audio: &AudioOptions) -> String {
    let dur = duration_sec.max(0.01);
    let mut parts = vec![
        format!("atrim=0:{dur:.3}"),
        "asetpts=PTS-STARTPTS".to_string(),
        format!("apad=whole_dur={dur:.3}"),
    ];
    if (audio.volume - 1.0).abs() > 1e-3 {
        parts.push(format!("volume={:.3}", audio.volume));
    }
    let fade_in = audio.fade_in_sec.min(dur);
    let fade_out = audio.fade_out_sec.min((dur - fade_in).max(0.0));
    if fade_in > 0.01 {
        parts.push(format!("afade=t=in:st=0:d={fade_in:.3}"));
    }
    if fade_out > 0.01 {
        let start = (dur - fade_out).max(0.0);
        parts.push(format!("afade=t=out:st={start:.3}:d={fade_out:.3}"));
    }
    parts.join(",")
}

fn ffmpeg_args(
    frames: &Path,
    fps: u32,
    out: &Path,
    audio: Option<&AudioOptions>,
    frame_count: u32,
) -> Vec<std::ffi::OsString> {
    let mut args: Vec<std::ffi::OsString> = ["-y", "-loglevel", "error", "-framerate"]
        .iter()
        .map(Into::into)
        .collect();
    args.push(fps.to_string().into());
    args.push("-i".into());
    args.push(frames.join("frame_%05d.png").into());
    if let Some(audio) = audio {
        args.push("-i".into());
        args.push(audio.path.as_os_str().into());
        args.extend(["-map", "0:v:0", "-map", "1:a:0"].iter().map(Into::into));
    }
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
        ]
        .iter()
        .map(Into::into),
    );
    if let Some(audio) = audio {
        let duration_sec = f64::from(frame_count.max(1)) / f64::from(fps.max(1));
        args.extend(
            [
                "-af".to_string(),
                build_audio_filter(duration_sec, audio),
                "-c:a".to_string(),
                "aac".to_string(),
                "-b:a".to_string(),
                "192k".to_string(),
                "-ac".to_string(),
                "2".to_string(),
                "-ar".to_string(),
                "48000".to_string(),
                "-t".to_string(),
                format!("{duration_sec:.3}"),
            ]
            .into_iter()
            .map(Into::into),
        );
    }
    args.push("-movflags".into());
    args.push("+faststart".into());
    args.push(out.into());
    args
}

fn run(
    programs: &[&str],
    frames: &Path,
    fps: u32,
    out: &Path,
    audio: Option<&AudioOptions>,
) -> Result<()> {
    if !(1..=120).contains(&fps) {
        return Err("fps must be between 1 and 120".into());
    }
    if !frames.join("frame_00000.png").is_file() {
        return Err("no frames were rendered".into());
    }
    if let Some(audio) = audio {
        validate_audio_options(audio)?;
    }
    let frame_count = count_staged_frames(frames);
    let args = ffmpeg_args(frames, fps, out, audio, frame_count);
    for program in programs {
        match Command::new(program).args(&args).output() {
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

/// Encodes the staged frames into a silent H.264 MP4.
#[allow(dead_code)]
pub fn mux_mp4(frames: &Path, fps: u32, out: &Path) -> Result<()> {
    mux_mp4_with_audio(frames, fps, out, None)
}

/// Encodes the staged frames into an H.264 MP4, optionally muxing stereo AAC audio.
pub fn mux_mp4_with_audio(
    frames: &Path,
    fps: u32,
    out: &Path,
    audio: Option<&AudioOptions>,
) -> Result<()> {
    run(&CANDIDATES, frames, fps, out, audio)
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
        // A 2x2 PNG.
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
            None,
        )
        .unwrap_err();
        assert!(error.contains("ffmpeg was not found") && error.contains("WebM"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn silent_and_audio_ffmpeg_args_are_constructed_correctly() {
        let dir = scratch("args");
        let silent: Vec<String> = ffmpeg_args(&dir, 24, &dir.join("silent.mp4"), None, 240)
            .into_iter()
            .map(|s| s.to_string_lossy().into_owned())
            .collect();
        assert!(!silent.contains(&"-c:a".to_string()));
        assert!(!silent.contains(&"-af".to_string()));
        assert!(silent.contains(&"libx264".to_string()));
        assert!(silent.contains(&"yuv420p".to_string()));

        let audio = AudioOptions {
            path: dir.join("track.wav"),
            fade_in_sec: 0.5,
            fade_out_sec: 1.5,
            volume: 0.85,
            beat_markers_sec: vec![0.0, 0.5, 1.0, 2.0],
        };
        let with_audio: Vec<String> =
            ffmpeg_args(&dir, 24, &dir.join("audio.mp4"), Some(&audio), 240)
                .into_iter()
                .map(|s| s.to_string_lossy().into_owned())
                .collect();
        assert!(with_audio.contains(&"-c:a".to_string()));
        assert!(with_audio.contains(&"aac".to_string()));
        assert!(with_audio.contains(&"-ac".to_string()));
        assert!(with_audio.contains(&"2".to_string()));
        assert!(with_audio.contains(&"-ar".to_string()));
        assert!(with_audio.contains(&"48000".to_string()));
        assert!(!with_audio.contains(&"-shortest".to_string()));
        assert!(with_audio.windows(2).any(|w| w == ["-map", "0:v:0"]));
        assert!(with_audio.windows(2).any(|w| w == ["-map", "1:a:0"]));
        assert!(with_audio.windows(2).any(|w| w == ["-t", "10.000"]));
        let af_idx = with_audio.iter().position(|a| a == "-af").unwrap();
        let af = &with_audio[af_idx + 1];
        assert!(af.contains("atrim=0:10.000"), "{af}");
        assert!(af.contains("apad=whole_dur=10.000"), "{af}");
        assert!(af.contains("volume=0.850"), "{af}");
        assert!(af.contains("afade=t=in:st=0:d=0.500"), "{af}");
        assert!(af.contains("afade=t=out:st=8.500:d=1.500"), "{af}");
    }

    #[test]
    fn shorter_audio_pads_and_keeps_all_frames_and_maps_video_stream() {
        if Command::new("ffmpeg").arg("-version").output().is_err()
            || Command::new("ffprobe").arg("-version").output().is_err()
        {
            return;
        }
        let dir = scratch("shortaudio");
        let frames = dir.join("frames");
        std::fs::create_dir_all(&frames).unwrap();
        // 4s render at 24 fps = 96 frames (solid green 16x16 PNGs generated via ffmpeg).
        let created = Command::new("ffmpeg")
            .args([
                "-y",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=0x1d5cff:s=16x16:r=24:d=4",
                "-frames:v",
                "96",
                "-start_number",
                "0",
            ])
            .arg(frames.join("frame_%05d.png"))
            .status()
            .unwrap();
        assert!(created.success());

        // 1s WAV audio track (shorter than the 4s video render).
        let wav = dir.join("short.wav");
        let wav_gen = Command::new("ffmpeg")
            .args([
                "-y",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=1",
                "-ar",
                "48000",
                "-ac",
                "2",
            ])
            .arg(&wav)
            .status()
            .unwrap();
        assert!(wav_gen.success());

        let out = dir.join("padded.mp4");
        let audio = AudioOptions {
            path: wav,
            fade_in_sec: 0.2,
            fade_out_sec: 0.5,
            volume: 1.0,
            beat_markers_sec: vec![],
        };
        mux_mp4_with_audio(&frames, 24, &out, Some(&audio)).unwrap();

        let nb_frames = Command::new("ffprobe")
            .args([
                "-v",
                "error",
                "-select_streams",
                "v:0",
                "-count_frames",
                "-show_entries",
                "stream=nb_read_frames",
                "-of",
                "csv=p=0",
            ])
            .arg(&out)
            .output()
            .unwrap();
        let count: u32 = String::from_utf8_lossy(&nb_frames.stdout)
            .trim()
            .parse()
            .unwrap();
        assert_eq!(count, 96, "expected all 96 frames to be preserved");

        // Audio container with a video stream must NOT replace rendered video.
        let m4a_with_video = dir.join("trojan.m4a");
        let trojan = Command::new("ffmpeg")
            .args([
                "-y",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=0xff0000:s=16x16:r=24:d=1",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=220:duration=1",
                "-c:v",
                "libx264",
                "-c:a",
                "aac",
                "-f",
                "mp4",
            ])
            .arg(&m4a_with_video)
            .status()
            .unwrap();
        assert!(trojan.success());

        let out_mapped = dir.join("mapped.mp4");
        let mapped_audio = AudioOptions {
            path: m4a_with_video,
            fade_in_sec: 0.0,
            fade_out_sec: 0.2,
            volume: 1.0,
            beat_markers_sec: vec![],
        };
        mux_mp4_with_audio(&frames, 24, &out_mapped, Some(&mapped_audio)).unwrap();
        // Verify first frame's RGB color is close to rendered blue (#1d5cff), not red (#ff0000).
        let raw_px = Command::new("ffmpeg")
            .args(["-loglevel", "error", "-i"])
            .arg(&out_mapped)
            .args([
                "-frames:v",
                "1",
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgb24",
                "pipe:1",
            ])
            .output()
            .unwrap();
        assert!(raw_px.status.success());
        let (r, b) = (raw_px.stdout[0], raw_px.stdout[2]);
        assert!(b > r, "expected rendered blue frame, got r={r} b={b}");

        // Input with no audio stream must fail cleanly.
        let silent_m4a = dir.join("no_audio.m4a");
        let no_audio = Command::new("ffmpeg")
            .args([
                "-y",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=c=0x00ff00:s=16x16:r=24:d=1",
                "-c:v",
                "libx264",
                "-f",
                "mp4",
            ])
            .arg(&silent_m4a)
            .status()
            .unwrap();
        assert!(no_audio.success());
        let err = mux_mp4_with_audio(
            &frames,
            24,
            &dir.join("should_fail.mp4"),
            Some(&AudioOptions {
                path: silent_m4a,
                fade_in_sec: 0.0,
                fade_out_sec: 0.0,
                volume: 1.0,
                beat_markers_sec: vec![],
            }),
        )
        .unwrap_err();
        assert!(err.contains("ffmpeg could not encode H.264"), "{err}");

        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn validates_audio_options_and_clamps_long_fades() {
        let dir = scratch("audiovalid");
        std::fs::create_dir_all(&dir).unwrap();
        let wav = dir.join("score.wav");
        std::fs::write(&wav, b"RIFF").unwrap();
        let bad_ext = dir.join("score.ogg");
        std::fs::write(&bad_ext, b"OggS").unwrap();

        let ok = AudioOptions {
            path: wav.clone(),
            fade_in_sec: 4.0,
            fade_out_sec: 5.0,
            volume: 1.0,
            beat_markers_sec: vec![0.0, 0.5, 1.0],
        };
        assert!(validate_audio_options(&ok).is_ok());
        // Long fade-in + fade-out clamps cleanly to a 2s clip.
        let filter = build_audio_filter(2.0, &ok);
        assert!(filter.contains("afade=t=in:st=0:d=2.000"), "{filter}");
        assert!(!filter.contains("afade=t=out"), "{filter}");

        assert!(
            validate_audio_options(&AudioOptions {
                path: bad_ext,
                ..ok.clone()
            })
            .is_err()
        );
        assert!(
            validate_audio_options(&AudioOptions {
                path: dir.join("missing.mp3"),
                ..ok.clone()
            })
            .is_err()
        );
        assert!(
            validate_audio_options(&AudioOptions {
                beat_markers_sec: vec![1.0, 0.5],
                ..ok.clone()
            })
            .is_err()
        );
        assert!(
            validate_audio_options(&AudioOptions {
                beat_markers_sec: vec![-0.2],
                ..ok
            })
            .is_err()
        );
        std::fs::remove_dir_all(dir).unwrap();
    }
}
