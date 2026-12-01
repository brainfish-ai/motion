//! The scene's `audio` clips mixed to 48 kHz stereo and muxed into MP4
//! exports with `ffmpeg` (AAC). Without `ffmpeg` the mix is written next
//! to the video as a WAV.

use std::path::{Path, PathBuf};
use std::process::Command;

use motion_sdk_spec::{AudioSource, Scene};

use crate::ExportError;

/// Mix sample rate.
pub const RATE: u32 = 48_000;

/// Where an export's sound ended up.
#[derive(Debug, Clone, PartialEq)]
pub enum AudioOutput {
    /// Muxed into the MP4 as AAC.
    Muxed,
    /// Written beside the video (no `ffmpeg` on PATH to mux it).
    Sidecar(PathBuf),
}

/// A decoded WAV: interleaved stereo samples at its own rate.
#[derive(Debug, Clone)]
pub struct Wav {
    pub rate: u32,
    pub stereo: Vec<[f32; 2]>,
}

impl Wav {
    fn at(&self, t: f64) -> [f32; 2] {
        let x = t * self.rate as f64;
        if x < 0.0 {
            return [0.0; 2];
        }
        let i = x.floor() as usize;
        let (Some(a), b) = (self.stereo.get(i), self.stereo.get(i + 1)) else {
            return [0.0; 2];
        };
        let b = b.unwrap_or(a);
        let k = (x - i as f64) as f32;
        [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]
    }

    fn seconds(&self) -> f64 {
        self.stereo.len() as f64 / self.rate as f64
    }
}

fn u16le(b: &[u8], i: usize) -> u16 {
    u16::from_le_bytes([b[i], b[i + 1]])
}
fn u32le(b: &[u8], i: usize) -> u32 {
    u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]])
}

/// Decode PCM (8/16/24/32-bit) or 32-bit float WAV. Mono plays on both
/// sides; channels past the second are dropped.
pub fn decode_wav(bytes: &[u8]) -> Result<Wav, String> {
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("not a RIFF/WAVE file".into());
    }
    let mut fmt = None;
    let mut data = None;
    let mut i = 12;
    while i + 8 <= bytes.len() {
        let id = &bytes[i..i + 4];
        let len = u32le(bytes, i + 4) as usize;
        let body = &bytes[i + 8..(i + 8 + len).min(bytes.len())];
        match id {
            b"fmt " if body.len() >= 16 => fmt = Some(body),
            b"data" => data = Some(body),
            _ => {}
        }
        i += 8 + len + (len & 1);
    }
    let (fmt, data) = (fmt.ok_or("no fmt chunk")?, data.ok_or("no data chunk")?);
    let mut format = u16le(fmt, 0);
    if format == 0xfffe && fmt.len() >= 26 {
        format = u16le(fmt, 24);
    }
    let channels = u16le(fmt, 2).max(1) as usize;
    let rate = u32le(fmt, 4);
    let bits = u16le(fmt, 14) as usize;
    let size = bits / 8;
    if rate == 0 || size == 0 {
        return Err("bad fmt chunk".into());
    }
    let sample = |b: &[u8]| -> Option<f32> {
        Some(match (format, bits) {
            (1, 8) => (b[0] as f32 - 128.0) / 128.0,
            (1, 16) => i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0,
            (1, 24) => (i32::from_le_bytes([0, b[0], b[1], b[2]]) >> 8) as f32 / 8_388_608.0,
            (1, 32) => i32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f32 / 2_147_483_648.0,
            (3, 32) => f32::from_le_bytes([b[0], b[1], b[2], b[3]]),
            _ => return None,
        })
    };
    let frame = size * channels;
    let mut stereo = Vec::with_capacity(data.len() / frame);
    for f in data.chunks_exact(frame) {
        let l = sample(&f[..size])
            .ok_or_else(|| format!("unsupported WAV format {format} at {bits} bits"))?;
        let r = if channels > 1 {
            sample(&f[size..2 * size]).unwrap_or(l)
        } else {
            l
        };
        stereo.push([l, r]);
    }
    Ok(Wav { rate, stereo })
}

/// 16-bit stereo WAV bytes.
pub fn encode_wav(samples: &[[f32; 2]], rate: u32) -> Vec<u8> {
    let data = samples.len() * 4;
    let mut out = Vec::with_capacity(44 + data);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data as u32).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&rate.to_le_bytes());
    out.extend_from_slice(&(rate * 4).to_le_bytes());
    out.extend_from_slice(&4u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&(data as u32).to_le_bytes());
    for s in samples {
        for c in s {
            out.extend_from_slice(&((c.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes());
        }
    }
    out
}

/// Mix the scene's clips over `[start, start + duration)` of the timeline
/// (`None` when the scene has no audio). WAV paths resolve against `base`.
pub fn mix(
    scene: &Scene,
    base: &Path,
    start: f64,
    duration: f64,
) -> Result<Option<Vec<[f32; 2]>>, ExportError> {
    if scene.audio.is_empty() {
        return Ok(None);
    }
    let n = (duration * RATE as f64).round().max(0.0) as usize;
    let mut out = vec![[0.0f32; 2]; n];
    let beats = scene.timeline.beats.as_ref();
    let end = start + duration;
    for clip in &scene.audio {
        let source = AudioSource::parse(&clip.src).map_err(ExportError::Invalid)?;
        let wav = match &source {
            AudioSource::File(p) => {
                let path = base.join(p);
                let bytes = std::fs::read(&path)
                    .map_err(|e| ExportError::Invalid(format!("audio {}: {e}", path.display())))?;
                Some(
                    decode_wav(&bytes).map_err(|e| {
                        ExportError::Invalid(format!("audio {}: {e}", path.display()))
                    })?,
                )
            }
            _ => None,
        };
        let (c0, len) = clip.span(beats);
        let len = len
            .or_else(|| wav.as_ref().map(|w| (w.seconds() - clip.offset).max(0.0)))
            .unwrap_or((end - c0).max(0.0));
        let c1 = c0 + len;
        // Beat times inside the clip, for clicks.
        let clicks: Vec<(f64, bool)> = match (&source, beats) {
            (AudioSource::Clicks, Some(b)) if b.is_valid() => {
                let per_bar = b.per_bar.max(1) as i64;
                (0..100_000)
                    .map(|k| (b.time(k as f64), k % per_bar == 0))
                    .skip_while(|(t, _)| *t < c0)
                    .take_while(|(t, _)| *t < c1)
                    .collect()
            }
            _ => Vec::new(),
        };
        let from = (((c0 - start) * RATE as f64).floor().max(0.0) as usize).min(n);
        let to = (((c1 - start) * RATE as f64).ceil().max(0.0) as usize).min(n);
        let mut next_click = 0;
        for (i, s) in out.iter_mut().enumerate().take(to).skip(from) {
            let t = start + i as f64 / RATE as f64;
            let local = t - c0;
            if local < 0.0 || t >= c1 {
                continue;
            }
            let mut gain = clip.volume;
            if clip.fade_in > 0.0 {
                gain *= (local / clip.fade_in).min(1.0) as f32;
            }
            if clip.fade_out > 0.0 {
                gain *= ((c1 - t) / clip.fade_out).min(1.0) as f32;
            }
            let v = match &source {
                AudioSource::Silence => [0.0; 2],
                AudioSource::Tone(hz) => {
                    let x = (std::f64::consts::TAU * *hz as f64 * local).sin() as f32 * 0.25;
                    [x, x]
                }
                AudioSource::Clicks => {
                    while next_click + 1 < clicks.len() && clicks[next_click + 1].0 <= t {
                        next_click += 1;
                    }
                    match clicks.get(next_click) {
                        Some(&(bt, accent)) if t >= bt && t - bt < 0.04 => {
                            let dt = t - bt;
                            let hz = if accent { 2000.0 } else { 1200.0 };
                            let x = ((std::f64::consts::TAU * hz * dt).sin() * (-dt * 120.0).exp())
                                as f32
                                * 0.6;
                            [x, x]
                        }
                        _ => [0.0; 2],
                    }
                }
                AudioSource::File(_) => {
                    wav.as_ref().map_or([0.0; 2], |w| w.at(clip.offset + local))
                }
            };
            s[0] += v[0] * gain;
            s[1] += v[1] * gain;
        }
    }
    Ok(Some(out))
}

/// Whether `ffmpeg` (any build; AAC is built in) is on PATH.
pub fn ffmpeg_available() -> bool {
    Command::new("ffmpeg")
        .arg("-version")
        .output()
        .is_ok_and(|o| o.status.success())
}

/// Put `samples` into the MP4 at `video` (replacing it), or beside it as
/// `<name>.wav` when `ffmpeg` is missing.
pub fn attach(video: &Path, samples: &[[f32; 2]]) -> Result<AudioOutput, ExportError> {
    let wav = video.with_extension("wav");
    std::fs::write(&wav, encode_wav(samples, RATE))?;
    if !ffmpeg_available() {
        return Ok(AudioOutput::Sidecar(wav));
    }
    let mut tmp = video.as_os_str().to_owned();
    tmp.push(".audio.mp4");
    let tmp = PathBuf::from(tmp);
    let out = Command::new("ffmpeg")
        .args(["-v", "error", "-y", "-i"])
        .arg(video)
        .arg("-i")
        .arg(&wav)
        .args([
            "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
        ])
        .args(["-movflags", "+faststart", "-f", "mp4"])
        .arg(&tmp)
        .output()?;
    if !out.status.success() {
        let _ = std::fs::remove_file(&tmp);
        return Err(ExportError::Encode(format!(
            "ffmpeg could not mux the audio: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        )));
    }
    std::fs::rename(&tmp, video)?;
    std::fs::remove_file(&wav)?;
    Ok(AudioOutput::Muxed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wav_round_trips() {
        let s: Vec<[f32; 2]> = (0..100)
            .map(|i| [i as f32 / 200.0, -(i as f32) / 200.0])
            .collect();
        let w = decode_wav(&encode_wav(&s, 22_050)).unwrap();
        assert_eq!((w.rate, w.stereo.len()), (22_050, 100));
        assert!((w.stereo[50][0] - 0.25).abs() < 1e-3 && (w.stereo[50][1] + 0.25).abs() < 1e-3);
    }

    #[test]
    fn clips_mix_at_their_start_with_fades() {
        let scene: Scene = serde_json::from_value(serde_json::json!({
            "timeline": {"duration": 4, "beats": {"bpm": 120}},
            "audio": [
                {"src": "tone(440)", "start": 1, "duration": 1, "fade_in": 0.5},
                {"src": "clicks", "start": 4, "in_beats": true, "volume": 0.5}
            ]
        }))
        .unwrap();
        let m = mix(&scene, Path::new("."), 0.0, 4.0).unwrap().unwrap();
        assert_eq!(m.len(), 4 * RATE as usize);
        let peak = |a: f64, b: f64| {
            m[(a * RATE as f64) as usize..(b * RATE as f64) as usize]
                .iter()
                .map(|s| s[0].abs())
                .fold(0.0, f32::max)
        };
        assert_eq!(peak(0.0, 0.99), 0.0, "silent before the tone");
        assert!(peak(1.0, 1.1) < 0.06, "fading in");
        assert!(peak(1.6, 1.9) > 0.2, "full tone");
        assert!(peak(2.05, 2.45) < 1e-4, "clicks only on the beat");
        assert!(peak(2.5, 2.54) > 0.1, "a click on beat 5");
    }
}
