//! `motion-sdk lipsync`: mouth cues from a WAV file, with Rhubarb Lip Sync
//! when it is installed (an external MIT-licensed tool, run as a separate
//! program) and the built-in estimator otherwise.

use std::path::{Path, PathBuf};
use std::process::ExitCode;

use motion_sdk_spec::Cue;

use crate::BoxError;

#[derive(Clone, Copy, Debug, PartialEq, Eq, clap::ValueEnum)]
pub enum Engine {
    /// Rhubarb Lip Sync when it is found, else the built-in estimator.
    Auto,
    /// Rhubarb Lip Sync (fails when it is not installed).
    Rhubarb,
    /// The built-in estimator (loudness, brightness and formants).
    Builtin,
}

#[derive(clap::Args)]
pub struct LipsyncArgs {
    /// The voice recording (WAV).
    audio: PathBuf,
    /// What is said or sung: the text, or a text file. Helps Rhubarb Lip
    /// Sync place the mouth shapes; the built-in estimator ignores it.
    #[arg(long)]
    transcript: Option<String>,
    #[arg(long, value_enum, default_value_t = Engine::Auto)]
    engine: Engine,
    /// The Rhubarb Lip Sync executable (default: `$RHUBARB`, then
    /// `rhubarb` on PATH).
    #[arg(long)]
    rhubarb: Option<PathBuf>,
    /// Write the cues into this scene's `timeline.lipsync` track instead
    /// of printing them.
    #[arg(long)]
    scene: Option<PathBuf>,
    /// With `--scene`: the lipsync track id (default: the audio file's
    /// name).
    #[arg(long, requires = "scene")]
    track: Option<String>,
    /// With `--scene`: the character node, when the track is new.
    #[arg(long, requires = "scene")]
    target: Option<String>,
    /// Output file (default: stdout).
    #[arg(long, short = 'o')]
    output: Option<PathBuf>,
}

/// The Rhubarb Lip Sync binary to run, if one is installed.
fn find_rhubarb(explicit: Option<&Path>) -> Option<PathBuf> {
    if let Some(p) = explicit {
        return Some(p.to_path_buf());
    }
    if let Some(p) = std::env::var_os("RHUBARB") {
        return Some(PathBuf::from(p));
    }
    let file = format!("rhubarb{}", std::env::consts::EXE_SUFFIX);
    std::env::split_paths(&std::env::var_os("PATH")?)
        .map(|d| d.join(&file))
        .find(|p| p.is_file())
}

fn run_rhubarb(bin: &Path, audio: &Path, transcript: Option<&str>) -> Result<Vec<Cue>, BoxError> {
    let mut cmd = std::process::Command::new(bin);
    cmd.args(["-f", "json", "-q", "--extendedShapes", "GHX"]);
    let dialog = match transcript {
        Some(text) => {
            let path =
                std::env::temp_dir().join(format!("motion-sdk-dialog-{}.txt", std::process::id()));
            std::fs::write(&path, text)?;
            cmd.arg("-d").arg(&path);
            Some(path)
        }
        None => None,
    };
    cmd.arg(audio);
    let out = cmd.output();
    if let Some(p) = dialog {
        let _ = std::fs::remove_file(p);
    }
    let out = out.map_err(|e| format!("could not run {}: {e}", bin.display()))?;
    if !out.status.success() {
        return Err(format!(
            "{} failed: {}",
            bin.display(),
            String::from_utf8_lossy(&out.stderr).trim()
        )
        .into());
    }
    Ok(from_rhubarb(&String::from_utf8_lossy(&out.stdout))?)
}

/// Cues from Rhubarb Lip Sync's JSON output (`-f json`).
fn from_rhubarb(json: &str) -> Result<Vec<Cue>, String> {
    let v: serde_json::Value = serde_json::from_str(json).map_err(|e| e.to_string())?;
    let list = v["mouthCues"]
        .as_array()
        .ok_or("no `mouthCues` in the Rhubarb output")?;
    list.iter()
        .map(|c| {
            let t = c["start"].as_f64().ok_or("cue without `start`")?;
            let s = c["value"].as_str().ok_or("cue without `value`")?;
            let v = motion_sdk_spec::Viseme::from_letter(s)
                .ok_or_else(|| format!("unknown mouth shape `{s}`"))?;
            Ok(Cue { t, v, w: 1.0 })
        })
        .collect()
}

/// Mouth cues for `audio`, and which engine wrote them.
pub fn cues(
    audio: &Path,
    transcript: Option<&str>,
    engine: Engine,
    rhubarb: Option<&Path>,
) -> Result<(Vec<Cue>, &'static str), BoxError> {
    let bin = match engine {
        Engine::Builtin => None,
        _ => find_rhubarb(rhubarb),
    };
    match (engine, bin) {
        (Engine::Rhubarb, None) => Err("Rhubarb Lip Sync not found: install it (https://github.com/DanielSWolf/rhubarb-lip-sync) and put `rhubarb` on PATH, set RHUBARB, or pass --rhubarb".into()),
        (_, Some(bin)) => Ok((run_rhubarb(&bin, audio, transcript)?, "Rhubarb Lip Sync")),
        (_, None) => {
            let bytes = std::fs::read(audio).map_err(|e| format!("{}: {e}", audio.display()))?;
            let wav = motion_sdk_export::audio::decode_wav(&bytes)
                .map_err(|e| format!("{}: {e}", audio.display()))?;
            Ok((motion_sdk_export::lipsync::estimate(&wav), "the built-in estimator"))
        }
    }
}

/// `audio` as the scene refers to it: relative to the scene's folder when
/// it sits under it.
fn src_for(audio: &Path, scene: &Path) -> String {
    let dir = scene.parent().unwrap_or(Path::new("."));
    let rel = match (audio.canonicalize(), dir.canonicalize()) {
        (Ok(a), Ok(d)) => a.strip_prefix(&d).map(Path::to_path_buf).ok(),
        _ => None,
    };
    rel.unwrap_or_else(|| audio.to_path_buf())
        .to_string_lossy()
        .replace('\\', "/")
}

pub fn run(args: LipsyncArgs) -> Result<ExitCode, BoxError> {
    let transcript = match &args.transcript {
        Some(t) if Path::new(t).is_file() => Some(std::fs::read_to_string(t)?),
        t => t.clone(),
    };
    let (cues, engine) = cues(
        &args.audio,
        transcript.as_deref(),
        args.engine,
        args.rhubarb.as_deref(),
    )?;
    eprintln!("{} mouth cues from {engine}", cues.len());
    let text = match &args.scene {
        None => serde_json::to_string_pretty(&cues)?,
        Some(scene) => {
            let mut doc: serde_json::Value = serde_json::from_str(&crate::read_scene(scene)?)
                .map_err(|e| format!("{}: {e}", scene.display()))?;
            let src = src_for(&args.audio, scene);
            let track = args.track.clone().unwrap_or_else(|| {
                args.audio
                    .file_stem()
                    .map_or("speech".into(), |s| s.to_string_lossy().into_owned())
            });
            let audio = doc
                .as_object_mut()
                .ok_or("the scene is not a JSON object")?
                .entry("audio")
                .or_insert_with(|| serde_json::json!([]));
            let list = audio.as_array_mut().ok_or("`audio` is not a list")?;
            let index = match list.iter().position(|c| c["src"] == src.as_str()) {
                Some(i) => i,
                None => {
                    list.push(serde_json::json!({ "src": src }));
                    list.len() - 1
                }
            };
            let timeline = doc
                .as_object_mut()
                .and_then(|o| {
                    o.entry("timeline")
                        .or_insert_with(|| serde_json::json!({}))
                        .as_object_mut()
                })
                .ok_or("`timeline` is not an object")?;
            let lipsync = timeline
                .entry("lipsync")
                .or_insert_with(|| serde_json::json!({}))
                .as_object_mut()
                .ok_or("`timeline.lipsync` is not an object")?;
            match lipsync.get_mut(&track).and_then(|t| t.as_object_mut()) {
                Some(t) => {
                    t.insert("visemes".into(), serde_json::to_value(&cues)?);
                    if let Some(target) = &args.target {
                        t.insert("target".into(), target.as_str().into());
                    }
                }
                None => {
                    let target = args.target.as_deref().ok_or_else(|| {
                        format!("track `{track}` is new: name the character with --target <node>")
                    })?;
                    lipsync.insert(
                        track.clone(),
                        serde_json::json!({ "target": target, "audio": index, "visemes": cues }),
                    );
                }
            }
            serde_json::to_string_pretty(&doc)?
        }
    };
    match &args.output {
        Some(path) => std::fs::write(path, text + "\n")?,
        None => println!("{text}"),
    }
    Ok(ExitCode::SUCCESS)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_rhubarb_json() {
        let cues = from_rhubarb(
            r#"{"metadata": {"soundFile": "a.wav", "duration": 1.0},
                "mouthCues": [{"start": 0.00, "end": 0.12, "value": "X"}, {"start": 0.12, "end": 0.4, "value": "D"}]}"#,
        )
        .unwrap();
        assert_eq!(cues.len(), 2);
        assert_eq!(cues[1].v, motion_sdk_spec::Viseme::D);
        assert!(from_rhubarb(r#"{"mouthCues": [{"start": 0, "value": "Q"}]}"#).is_err());
    }
}
