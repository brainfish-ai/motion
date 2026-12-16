//! `motion-sdk lipsync`: mouth cues from a WAV file, with Rhubarb Lip Sync
//! when it is installed (an external MIT-licensed tool, run as a separate
//! program) and the built-in estimator otherwise.
//!
//! With phoneme timings (`--phonemes` from a TTS engine or a voice track,
//! or `--align` to align a transcript with Rhubarb or Montreal Forced
//! Aligner) it writes a `coarticulation: dominance` track instead: one cue
//! per sound with its own jaw and timing, and the stressed syllables as
//! accents for `face.speech`.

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

/// External aligners for `--align`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, clap::ValueEnum)]
pub enum Aligner {
    /// Rhubarb Lip Sync's recognizer, guided by the transcript.
    Rhubarb,
    /// Montreal Forced Aligner (`mfa` on PATH or `$MFA`, with the
    /// `english_us_arpa` dictionary and acoustic model downloaded).
    Mfa,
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
    /// Phone timings to drive the mouth from: a JSON list of
    /// `{"phone", "start", "end"}` (ARPABET or a TTS engine's symbols), a
    /// TextGrid with a `phones` tier, or a Rhubarb log.
    #[arg(long, conflicts_with = "align")]
    phonemes: Option<PathBuf>,
    /// Align the transcript to the recording with this tool and drive the
    /// mouth from the phones it finds.
    #[arg(long, value_enum, requires = "transcript")]
    align: Option<Aligner>,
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
            Ok(Cue::new(t, v, 1.0))
        })
        .collect()
}

/// A temporary file path for this process.
fn temp(name: &str) -> PathBuf {
    std::env::temp_dir().join(format!("motion-sdk-{}-{name}", std::process::id()))
}

fn run_tool(cmd: &mut std::process::Command, what: &str) -> Result<(), BoxError> {
    let out = cmd
        .output()
        .map_err(|e| format!("could not run {what}: {e}"))?;
    if !out.status.success() {
        return Err(format!(
            "{what} failed: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        )
        .into());
    }
    Ok(())
}

/// Phone timings for `audio` from an external aligner.
fn align(
    aligner: Aligner,
    audio: &Path,
    transcript: &str,
    rhubarb: Option<&Path>,
) -> Result<Vec<motion_sdk_export::phonemes::Phone>, BoxError> {
    let text = temp("dialog.txt");
    std::fs::write(&text, transcript)?;
    let result = match aligner {
        Aligner::Rhubarb => {
            let bin = find_rhubarb(rhubarb).ok_or(
                "Rhubarb Lip Sync not found: put `rhubarb` on PATH, set RHUBARB, or pass --rhubarb",
            )?;
            let log = temp("rhubarb.log");
            let out = temp("rhubarb.json");
            let r = run_tool(
                std::process::Command::new(&bin)
                    .arg(audio)
                    .arg("-d")
                    .arg(&text)
                    .arg("--logFile")
                    .arg(&log)
                    .args(["--logLevel", "debug", "-q", "-f", "json", "-o"])
                    .arg(&out),
                "Rhubarb Lip Sync",
            )
            .and_then(|_| Ok(std::fs::read_to_string(&log)?));
            let _ = std::fs::remove_file(&log);
            let _ = std::fs::remove_file(&out);
            r
        }
        Aligner::Mfa => {
            let bin = std::env::var_os("MFA").map_or_else(|| PathBuf::from("mfa"), PathBuf::from);
            let grid = temp("align.TextGrid");
            let r = run_tool(
                std::process::Command::new(&bin)
                    .arg("align_one")
                    .arg(audio)
                    .arg(&text)
                    .args(["english_us_arpa", "english_us_arpa"])
                    .arg(&grid),
                "Montreal Forced Aligner (install it with conda and run `mfa model download dictionary english_us_arpa` and `mfa model download acoustic english_us_arpa`)",
            )
            .and_then(|_| Ok(std::fs::read_to_string(&grid)?));
            let _ = std::fs::remove_file(&grid);
            r
        }
    };
    let _ = std::fs::remove_file(&text);
    let result = result?;
    if aligner == Aligner::Rhubarb {
        let (heard, said) = words_heard(&result, transcript);
        if heard * 2 < said {
            eprintln!(
                "warning: Rhubarb Lip Sync recognised {heard} of the transcript's {said} words; \
                 where it heard noise the mouth follows loudness instead, and the rest may be misplaced"
            );
        }
    }
    Ok(motion_sdk_export::phonemes::read(&result)?)
}

/// How many of the transcript's words a Rhubarb log recognised, of how many.
fn words_heard(log: &str, transcript: &str) -> (usize, usize) {
    let norm = |w: &str| {
        w.chars()
            .filter(|c| c.is_alphanumeric() || *c == '\'')
            .collect::<String>()
            .to_lowercase()
    };
    let heard: std::collections::HashSet<String> = log
        .lines()
        .filter_map(|l| l.split_once("##word[").map(|(_, r)| r))
        .filter_map(|r| r.split_once("]: ").map(|(_, w)| w.trim()))
        .filter(|w| !w.starts_with('<') && !w.starts_with('['))
        .map(norm)
        .collect();
    let said: Vec<String> = transcript
        .split_whitespace()
        .map(norm)
        .filter(|w| !w.is_empty())
        .collect();
    (
        said.iter().filter(|w| heard.contains(*w)).count(),
        said.len(),
    )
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

/// Rounds the f32 noise out of numbers (`0.07000000029802322` to `0.07`).
fn tidy(v: &mut serde_json::Value) {
    match v {
        serde_json::Value::Number(n) if n.is_f64() => {
            let x = n.as_f64().unwrap_or(0.0);
            if let Some(r) = serde_json::Number::from_f64((x * 1e4).round() / 1e4) {
                *n = r;
            }
        }
        serde_json::Value::Array(a) => a.iter_mut().for_each(tidy),
        serde_json::Value::Object(o) => o.values_mut().for_each(tidy),
        _ => {}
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
    let phones = match (&args.phonemes, args.align) {
        (Some(file), _) => {
            let text =
                std::fs::read_to_string(file).map_err(|e| format!("{}: {e}", file.display()))?;
            Some((
                motion_sdk_export::phonemes::read(&text)
                    .map_err(|e| format!("{}: {e}", file.display()))?,
                "the phone timings",
            ))
        }
        (None, Some(a)) => {
            let text = transcript.as_deref().unwrap_or_default();
            let who = match a {
                Aligner::Rhubarb => "Rhubarb Lip Sync's aligner",
                Aligner::Mfa => "Montreal Forced Aligner",
            };
            Some((align(a, &args.audio, text, args.rhubarb.as_deref())?, who))
        }
        (None, None) => None,
    };
    // A dominance track carries its own mixing settings and accents.
    let mut extra = serde_json::Map::new();
    let (cues, engine) = match phones {
        Some((phones, from)) => {
            let wav = std::fs::read(&args.audio)
                .ok()
                .and_then(|b| motion_sdk_export::audio::decode_wav(&b).ok());
            let t = motion_sdk_export::phonemes::track(&phones, wav.as_ref());
            extra.insert("coarticulation".into(), "dominance".into());
            extra.insert("lead".into(), motion_sdk_export::phonemes::LEAD.into());
            extra.insert("attack".into(), motion_sdk_export::phonemes::ATTACK.into());
            extra.insert(
                "release".into(),
                motion_sdk_export::phonemes::RELEASE.into(),
            );
            extra.insert("accents".into(), serde_json::to_value(&t.accents)?);
            eprintln!("{} accents", t.accents.len());
            (t.visemes, from)
        }
        None => cues(
            &args.audio,
            transcript.as_deref(),
            args.engine,
            args.rhubarb.as_deref(),
        )?,
    };
    eprintln!("{} mouth cues from {engine}", cues.len());
    let mut cues = serde_json::to_value(&cues)?;
    tidy(&mut cues);
    extra.values_mut().for_each(tidy);
    let text = match &args.scene {
        None if extra.is_empty() => serde_json::to_string_pretty(&cues)?,
        None => {
            let mut t = extra.clone();
            t.insert("visemes".into(), cues.clone());
            serde_json::to_string_pretty(&t)?
        }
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
                    refill(t, cues.clone(), extra);
                    if let Some(target) = &args.target {
                        t.insert("target".into(), target.as_str().into());
                    }
                }
                None => {
                    let target = args.target.as_deref().ok_or_else(|| {
                        format!("track `{track}` is new: name the character with --target <node>")
                    })?;
                    let mut t =
                        serde_json::json!({ "target": target, "audio": index, "visemes": cues });
                    t.as_object_mut().unwrap().extend(extra);
                    lipsync.insert(track.clone(), t);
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

/// New cues for an existing track. Cues without a dominance track's settings
/// turn it back into a crossfading one: its timing was for phone cues.
fn refill(
    t: &mut serde_json::Map<String, serde_json::Value>,
    cues: serde_json::Value,
    extra: serde_json::Map<String, serde_json::Value>,
) {
    t.insert("visemes".into(), cues);
    if extra.is_empty() {
        if t.remove("coarticulation").is_some() {
            for k in ["lead", "attack", "release"] {
                t.remove(k);
            }
        }
        t.remove("accents");
    }
    t.extend(extra);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plain_cues_drop_a_dominance_tracks_timing() {
        let track = |v: serde_json::Value| v.as_object().unwrap().clone();
        let mut t = track(serde_json::json!({
            "target": "ava", "coarticulation": "dominance", "lead": 0.03,
            "attack": 0.07, "release": 0.09, "accents": [], "visemes": []
        }));
        refill(
            &mut t,
            serde_json::json!([{"t": 0, "v": "D"}]),
            Default::default(),
        );
        assert_eq!(
            serde_json::Value::Object(t),
            serde_json::json!({"target": "ava", "visemes": [{"t": 0, "v": "D"}]})
        );
        // A crossfading track keeps the timing its author gave it.
        let mut t = track(serde_json::json!({"lead": 0.06, "visemes": []}));
        refill(&mut t, serde_json::json!([]), Default::default());
        assert_eq!(t["lead"], 0.06);
    }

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

    #[test]
    fn counts_the_words_rhubarb_heard() {
        let log = "[x] 1 [Debug] ##word[0.4-0.5]: <s>\n[x] 1 [Debug] ##word[0.5-0.9]: hello\n[x] 1 [Debug] ##word[1.0-1.2]: [UM]\n[x] 1 [Debug] ##word[2.0-2.4]: saudis\n";
        assert_eq!(words_heard(log, "Hello, Bob. Five more!"), (1, 4));
    }

    #[test]
    fn tidies_f32_noise() {
        let mut v = serde_json::json!({"a": [0.07f32, 1, {"b": 0.3f32}]});
        tidy(&mut v);
        assert_eq!(v.to_string(), r#"{"a":[0.07,1,{"b":0.3}]}"#);
    }
}
