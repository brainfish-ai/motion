//! Lip sync on a realistic face (`examples/face-realistic.json`, the Rocketbox
//! head with its ARKit shapes, or any head with ARKit-named targets): the
//! numbers behind the evaluation in `examples/face/EVALUATION.md`.
//!
//! For each scene (`MOTION_SDK_FACE_SCENES=label=path,...`, default the
//! example before and after phoneme timing and speech-driven life) it logs
//! the correlation between the voice's RMS energy and `jawOpen`, checks the
//! mouth shape in the middle of every sound of the line per viseme class
//! (the reference sounds are `<audio>.phones.json` beside the scene's sound
//! file, else `MOTION_SDK_FACE_PHONES`, else
//! `examples/face/talk.phones.json`, the synthesized line's), times each lip
//! closure against its M, B or P, and measures blinks (count and length
//! spread), saccades, looking away, brows and head motion (range and
//! speed). With `MOTION_SDK_FACE_TABLE=1` a scene with its own `shapes` is
//! also run without them (`<label>-table`, the built-in ARKit table). The
//! numbers go to `eval.json` in
//! `MOTION_SDK_FACE_EVAL` (default `target/face-eval`); when that variable is
//! set and there is a GPU it also renders a 1080p frame at each of those
//! sounds there, which `examples/face/contact-sheet.mjs` lays out side by
//! side with the sounds.

use std::path::{Path, PathBuf};

use motion_sdk_export::audio::decode_wav;
use motion_sdk_export::lipsync::{energy, mono, FRAMES};
use motion_sdk_render::core::{Evaluator, FrameState, NodeIndex};
use motion_sdk_render::{Gpu, Image, Output, RenderOptions, Renderer};
use motion_sdk_spec::Scene;

/// Sample rate for the eye and head motion measurements.
const MOTION_HZ: f64 = 120.0;
/// An eye turning faster than this is in a saccade.
const SACCADE_DEG_PER_S: f64 = 20.0;
/// Gaze this far from where the eyes usually rest is looking away.
const AVERT_DEG: f64 = 5.0;
/// Sample rate for timing lip closures.
const CLOSURE_HZ: f64 = 200.0;

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Cargo runs tests from the crate directory, so relative paths given in the
/// environment are taken from the workspace root, like the CLI is run.
fn at_root(p: PathBuf) -> PathBuf {
    if p.is_absolute() {
        p
    } else {
        root().join(p)
    }
}

fn scenes() -> Vec<(String, PathBuf)> {
    let list = std::env::var("MOTION_SDK_FACE_SCENES").unwrap_or_else(|_| {
        "before=examples/face-realistic-before.json,after=examples/face-realistic.json".into()
    });
    list.split(',')
        .filter(|s| !s.is_empty())
        .map(|s| {
            let (label, path) = s.split_once('=').unwrap_or(("scene", s));
            (label.into(), at_root(PathBuf::from(path)))
        })
        .collect()
}

fn load(path: &Path) -> Scene {
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

#[derive(Debug, Clone)]
struct Phone {
    phone: String,
    word: String,
    start: f64,
    end: f64,
    viseme: Option<String>,
}

/// The reference sounds for a scene: `<audio>.phones.json` beside its sound
/// file, else `MOTION_SDK_FACE_PHONES`, else the synthesized line's.
fn phones(scene: &Scene, base: &Path) -> Vec<Phone> {
    let beside = base.join(&scene.audio[0].src).with_extension("phones.json");
    let path = if beside.exists() {
        beside
    } else {
        std::env::var_os("MOTION_SDK_FACE_PHONES")
            .map(|p| at_root(p.into()))
            .unwrap_or_else(|| root().join("examples/face/talk.phones.json"))
    };
    let v: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    v.as_array()
        .unwrap()
        .iter()
        .map(|p| Phone {
            phone: p["phone"].as_str().unwrap_or("").into(),
            word: p["word"].as_str().unwrap_or("").into(),
            start: p["start"].as_f64().unwrap(),
            end: p["end"].as_f64().unwrap(),
            viseme: p["viseme"].as_str().map(Into::into),
        })
        .collect()
}

fn voice_energy(scene: &Scene, base: &Path) -> Vec<f32> {
    let src = &scene.audio[0].src;
    let wav = decode_wav(&std::fs::read(base.join(src)).unwrap()).unwrap();
    energy(&mono(&wav), wav.rate, FRAMES)
}

fn pearson(a: &[f64], b: &[f64]) -> f64 {
    let n = a.len().min(b.len()) as f64;
    let (ma, mb) = (a.iter().sum::<f64>() / n, b.iter().sum::<f64>() / n);
    let (mut sab, mut saa, mut sbb) = (0.0, 0.0, 0.0);
    for (x, y) in a.iter().zip(b) {
        sab += (x - ma) * (y - mb);
        saa += (x - ma) * (x - ma);
        sbb += (y - mb) * (y - mb);
    }
    sab / (saa * sbb).sqrt().max(1e-12)
}

/// Best correlation with the mouth shifted up to 150 ms either way; a
/// positive lag means the mouth leads the sound.
fn best_lag(mouth: &[f64], sound: &[f64]) -> (f64, f64) {
    let max = (0.15 * FRAMES).round() as isize;
    let mut best = (f64::MIN, 0.0);
    for lag in -max..=max {
        let (x, y): (Vec<f64>, Vec<f64>) = (0..mouth.len() as isize)
            .filter_map(|i| {
                let j = i + lag;
                (j >= 0 && (j as usize) < sound.len())
                    .then(|| (mouth[i as usize], sound[j as usize]))
            })
            .unzip();
        let r = pearson(&x, &y);
        if r > best.0 {
            best = (r, lag as f64 / FRAMES);
        }
    }
    best
}

fn weight(f: &FrameState, head: motion_sdk_render::core::NodeIndex, name: &str) -> f64 {
    f.morph(head, name).unwrap_or(0.0) as f64
}

/// The mouth's weights at one moment, and whether they make the shape the
/// sound's viseme class calls for.
#[derive(Debug, Clone, Default)]
struct Shape {
    jaw: f64,
    press: f64,
    roll_lower: f64,
    round: f64,
}

impl Shape {
    fn read(f: &FrameState, head: motion_sdk_render::core::NodeIndex) -> Shape {
        Shape {
            jaw: weight(f, head, "jawOpen"),
            press: (weight(f, head, "mouthPressLeft") + weight(f, head, "mouthPressRight")) / 2.0
                + weight(f, head, "mouthClose"),
            roll_lower: weight(f, head, "mouthRollLower"),
            round: weight(f, head, "mouthPucker").max(weight(f, head, "mouthFunnel")),
        }
    }

    fn fits(&self, class: &str) -> bool {
        match class {
            // The press shapes seal this model's lips with the jaw a little open.
            "M/B/P" => self.jaw < 0.05 || (self.jaw < 0.25 && self.press > 0.3),
            "F/V" => self.roll_lower > 0.3 && self.jaw < 0.2,
            "O/U" => self.round > 0.4,
            "A/E" => self.jaw > 0.3 && self.round < 0.4,
            _ => true,
        }
    }
}

const CLASSES: [&str; 4] = ["M/B/P", "F/V", "O/U", "A/E"];

struct Sample {
    phone: Phone,
    t: f64,
    shape: Shape,
    ok: bool,
}

/// One sample per sound with a viseme class, in its middle, and a second
/// chance 40 ms before: a mouth reaches a shape a little ahead of the sound.
fn samples(
    e: &mut Evaluator,
    head: motion_sdk_render::core::NodeIndex,
    phones: &[Phone],
) -> Vec<Sample> {
    phones
        .iter()
        .filter_map(|p| {
            let class = p.viseme.clone()?;
            let mid = (p.start + p.end) / 2.0;
            let at = |e: &mut Evaluator, t: f64| Shape::read(&e.evaluate(t), head);
            let shape = at(e, mid);
            let (t, shape) = if shape.fits(&class) {
                (mid, shape)
            } else {
                let early = at(e, (mid - 0.04).max(p.start - 0.04));
                if early.fits(&class) {
                    (mid - 0.04, early)
                } else {
                    (mid, shape)
                }
            };
            let ok = shape.fits(&class);
            Some(Sample {
                phone: p.clone(),
                t,
                shape,
                ok,
            })
        })
        .collect()
}

/// Forward direction (+Z) of a node's world matrix.
fn forward(f: &FrameState, n: motion_sdk_render::core::NodeIndex) -> [f64; 3] {
    let z = f.world[n as usize].z_axis;
    let l = ((z.x * z.x + z.y * z.y + z.z * z.z) as f64)
        .sqrt()
        .max(1e-9);
    [z.x as f64 / l, z.y as f64 / l, z.z as f64 / l]
}

fn angle(a: [f64; 3], b: [f64; 3]) -> f64 {
    (a[0] * b[0] + a[1] * b[1] + a[2] * b[2])
        .clamp(-1.0, 1.0)
        .acos()
        .to_degrees()
}

/// The nodes a face is measured on.
struct Rig {
    /// The model node with the face's morph targets (the one with `jawOpen`).
    morphs: NodeIndex,
    /// The node whose forward is the head's (`face.head.node`, else the
    /// `face` node).
    skull: NodeIndex,
    /// The eye-look range, for reading gaze back from the eye-look weights.
    range: [f64; 2],
}

impl Rig {
    fn of(e: &mut Evaluator, scene: &Scene) -> Rig {
        let (owner, face) = scene
            .nodes
            .iter()
            .find_map(|(id, n)| n.face.as_ref().map(|f| (id.clone(), f.clone())))
            .expect("a node with `face`");
        let f = e.evaluate(0.5);
        let morphs = f
            .morphs
            .iter()
            .find(|m| &*m.1 == "jawOpen")
            .map(|m| m.0)
            .expect("a model with jawOpen");
        let g = e.graph();
        let skull = face
            .head
            .as_ref()
            .and_then(|h| g.index_of(&h.node))
            .unwrap_or_else(|| g.index_of(&owner).unwrap());
        let range = face
            .eyes
            .as_ref()
            .map_or([25.0, 18.0], |e| [e.range[0] as f64, e.range[1] as f64]);
        Rig {
            morphs,
            skull,
            range,
        }
    }

    /// Left-eye `[yaw, pitch]` degrees from the eye-look weights.
    fn gaze(&self, f: &FrameState) -> [f64; 2] {
        let w = |n: &str| weight(f, self.morphs, n);
        [
            (w("eyeLookOutLeft") - w("eyeLookInLeft")) * self.range[0],
            (w("eyeLookUpLeft") - w("eyeLookDownLeft")) * self.range[1],
        ]
    }
}

#[derive(Debug, Default)]
struct Motion {
    blinks: Vec<(f64, f64)>,
    saccades: Vec<(f64, f64)>,
    /// `(start, seconds, degrees)` of each look away.
    averts: Vec<(f64, f64, f64)>,
    /// Largest angle between the head's forward and its mean forward.
    head_range: f64,
    /// Range of the head's pitch, degrees.
    head_pitch_range: f64,
    head_speed: f64,
    /// 95th percentile of the head's angular speed, deg/s.
    head_peak_speed: f64,
    eye_still_ms: f64,
    brows: f64,
    cheeks: f64,
}

fn motion(e: &mut Evaluator, scene: &Scene, rig: &Rig) -> Motion {
    let n = (scene.timeline.duration * MOTION_HZ) as usize;
    let mut m = Motion::default();
    let mut blink_start = None;
    let mut sacc: Option<(f64, f64)> = None;
    let mut gazes = Vec::with_capacity(n + 1);
    let mut heads = Vec::with_capacity(n + 1);
    for i in 0..=n {
        let t = i as f64 / MOTION_HZ;
        let f = &e.evaluate(t);
        let w = |name: &str| weight(f, rig.morphs, name);
        let lid = (w("eyeBlinkLeft") + w("eyeBlinkRight")) / 2.0;
        match (blink_start, lid > 0.5) {
            (None, true) => blink_start = Some(t),
            (Some(s), false) => {
                m.blinks.push((s, t - s));
                blink_start = None;
            }
            _ => {}
        }
        m.brows = m.brows.max(w("browInnerUp"));
        m.cheeks = m.cheeks.max(w("cheekSquintLeft"));
        gazes.push(rig.gaze(f));
        heads.push(forward(f, rig.skull));
    }
    let mut still = 0usize;
    for (i, w) in gazes.windows(2).enumerate() {
        let step = (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1]);
        if step * MOTION_HZ > SACCADE_DEG_PER_S {
            let s = sacc.get_or_insert(((i + 1) as f64 / MOTION_HZ, 0.0));
            s.1 += step;
        } else {
            still += 1;
            if let Some(s) = sacc.take() {
                m.saccades.push(s);
            }
        }
    }
    m.eye_still_ms = still as f64 / MOTION_HZ * 1000.0 / (m.saccades.len() + 1) as f64;
    let median = |mut v: Vec<f64>| {
        v.sort_by(f64::total_cmp);
        v[v.len() / 2]
    };
    let rest = [
        median(gazes.iter().map(|g| g[0]).collect()),
        median(gazes.iter().map(|g| g[1]).collect()),
    ];
    let mut run: Option<(f64, f64, f64)> = None;
    for (i, g) in gazes.iter().enumerate() {
        let off = (g[0] - rest[0]).hypot(g[1] - rest[1]);
        let t = i as f64 / MOTION_HZ;
        if off > AVERT_DEG {
            let r = run.get_or_insert((t, 0.0, 0.0));
            r.1 = t - r.0;
            r.2 = r.2.max(off);
        } else if let Some(r) = run.take() {
            if r.1 >= 0.15 {
                m.averts.push(r);
            }
        }
    }
    m.averts.extend(run.filter(|r| r.1 >= 0.15));
    let mean = {
        let s = heads
            .iter()
            .fold([0.0; 3], |a, h| [a[0] + h[0], a[1] + h[1], a[2] + h[2]]);
        let l = (s[0] * s[0] + s[1] * s[1] + s[2] * s[2]).sqrt().max(1e-9);
        [s[0] / l, s[1] / l, s[2] / l]
    };
    let pitch = |h: &[f64; 3]| h[1].atan2(h[0].hypot(h[2])).to_degrees();
    let pitches: Vec<f64> = heads.iter().map(pitch).collect();
    m.head_pitch_range = pitches.iter().cloned().fold(f64::MIN, f64::max)
        - pitches.iter().cloned().fold(f64::MAX, f64::min);
    m.head_range = heads.iter().map(|h| angle(mean, *h)).fold(0.0, f64::max);
    let mut speeds: Vec<f64> = heads
        .windows(2)
        .map(|w| angle(w[0], w[1]) * MOTION_HZ)
        .collect();
    m.head_speed = speeds.iter().sum::<f64>() / speeds.len().max(1) as f64;
    speeds.sort_by(f64::total_cmp);
    m.head_peak_speed = speeds.get(speeds.len() * 95 / 100).copied().unwrap_or(0.0);
    m
}

/// When the lips close for one M, B or P.
#[derive(Debug, Clone, Copy)]
enum Closure {
    /// They close this many ms from its start (negative is early).
    At(f64),
    /// They were already shut, at rest in the pause before it or still from
    /// the M, B or P before, so there is no closing to time.
    Held,
    Never,
}

impl Closure {
    fn ms(self) -> Option<f64> {
        match self {
            Closure::At(ms) => Some(ms),
            _ => None,
        }
    }
}

/// When the lips first close for each M, B or P, searched from 150 ms
/// before it but not before the previous one ends: a closure still held
/// from that one is not this one's.
fn closures(e: &mut Evaluator, rig: &Rig, phones: &[Phone]) -> Vec<(Phone, Closure)> {
    let pause = |t: f64| {
        phones
            .iter()
            .any(|q| q.phone == "_" && q.start <= t && t < q.end)
    };
    let mut prev_end = f64::NEG_INFINITY;
    phones
        .iter()
        .filter(|p| p.viseme.as_deref() == Some("M/B/P"))
        .map(|p| {
            let after_prev = prev_end > p.start - 0.15;
            let a = if after_prev { prev_end } else { p.start - 0.15 };
            prev_end = p.end;
            let n = ((p.end - a) * CLOSURE_HZ).ceil() as usize;
            let shut: Vec<(f64, bool)> = (0..=n)
                .map(|i| a + i as f64 / CLOSURE_HZ)
                .map(|t| (t, Shape::read(&e.evaluate(t), rig.morphs).fits("M/B/P")))
                .collect();
            let held = if after_prev {
                shut.iter().take_while(|s| s.1).count()
            } else {
                0
            };
            let at = match shut[held..].iter().find(|s| s.1) {
                _ if held == shut.len() => Closure::Held,
                None => Closure::Never,
                Some(&(t, _)) if t < p.start && pause(t) => Closure::Held,
                Some(&(t, _)) => Closure::At((t - p.start) * 1000.0),
            };
            (p.clone(), at)
        })
        .collect()
}

fn mean_sd(v: &[f64]) -> (f64, f64) {
    if v.is_empty() {
        return (0.0, 0.0);
    }
    let m = v.iter().sum::<f64>() / v.len() as f64;
    let var = v.iter().map(|x| (x - m).powi(2)).sum::<f64>() / v.len() as f64;
    (m, var.sqrt())
}

/// Pixels of open mouth (the dark inside and the teeth) in the box around
/// the lips, for the example's framing.
fn mouth_pixels(img: &Image) -> u32 {
    let (w, h) = (img.width as f64, img.height as f64);
    let mut n = 0;
    for y in (h * 0.555) as u32..(h * 0.65) as u32 {
        for x in (w * 0.39) as u32..(w * 0.465) as u32 {
            let [r, g, b, _] = img.pixel(x, y).map(f64::from);
            let luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            let teeth = r.min(g).min(b) > 185.0 && r.max(g).max(b) - r.min(g).min(b) < 45.0;
            if luma < 105.0 || teeth {
                n += 1;
            }
        }
    }
    n
}

fn json_str(s: &str) -> String {
    serde_json::to_string(s).unwrap()
}

#[test]
fn realistic_face_follows_the_voice() {
    let frames_to = std::env::var_os("MOTION_SDK_FACE_EVAL").map(|p| at_root(p.into()));
    let out = frames_to
        .clone()
        .unwrap_or_else(|| root().join("target/face-eval"));
    let _ = std::fs::remove_dir_all(&out);
    std::fs::create_dir_all(&out).unwrap();
    let gpu = match frames_to.as_ref().map(|_| Gpu::shared()) {
        None => None,
        Some(Ok(gpu)) => Some(gpu),
        Some(Err(e)) if std::env::var_os("MOTION_SDK_REQUIRE_GPU").is_none() => {
            eprintln!("rendering nothing: {e}");
            None
        }
        Some(Err(e)) => panic!("{e}"),
    };

    let mut runs = Vec::new();
    for (label, path) in scenes() {
        let scene = load(&path);
        let table = std::env::var_os("MOTION_SDK_FACE_TABLE").is_some();
        if table
            && scene
                .timeline
                .lipsync
                .values()
                .any(|l| !l.shapes.is_empty())
        {
            let mut table = scene.clone();
            table
                .timeline
                .lipsync
                .values_mut()
                .for_each(|l| l.shapes.clear());
            runs.push((format!("{label}-table"), path.clone(), table));
        }
        runs.push((label, path, scene));
    }
    let mut reports = Vec::new();
    let mut scores = std::collections::BTreeMap::new();
    for (label, path, scene) in runs {
        let base = path.parent().unwrap().to_path_buf();
        let energy = voice_energy(&scene, &base);
        let phones = phones(&scene, &base);
        let mut e = Evaluator::new(&scene);
        let rig = Rig::of(&mut e, &scene);
        let head = rig.morphs;
        let jaw: Vec<f64> = (0..energy.len())
            .map(|i| weight(&e.evaluate(i as f64 / FRAMES), head, "jawOpen"))
            .collect();
        let energy: Vec<f64> = energy.iter().map(|&v| v as f64).collect();
        let r0 = pearson(&energy, &jaw);
        let (r, lag) = best_lag(&jaw, &energy);
        let samples = samples(&mut e, head, &phones);
        let motion = motion(&mut e, &scene, &rig);
        let closures = closures(&mut e, &rig, &phones);
        let onsets: Vec<f64> = closures.iter().filter_map(|c| c.1.ms()).collect();
        let resting = closures
            .iter()
            .filter(|c| matches!(c.1, Closure::Held))
            .count();
        let closed = onsets.len() + resting;
        let (closure_ms, _) = mean_sd(&onsets);
        let (closure_abs_ms, _) = mean_sd(&onsets.iter().map(|x| x.abs()).collect::<Vec<_>>());
        let mut closure_text = if onsets.is_empty() {
            "none closed on cue".to_string()
        } else {
            format!(
                "{closure_ms:+.0} ms from its start (mean |error| {closure_abs_ms:.0} ms: {})",
                onsets
                    .iter()
                    .map(|o| format!("{o:+.0}"))
                    .collect::<Vec<_>>()
                    .join(", ")
            )
        };
        if resting > 0 {
            closure_text += &format!(", {resting} already shut before it");
        }
        let json_ms = |x: f64| {
            if onsets.is_empty() {
                "null".to_string()
            } else {
                format!("{x:.1}")
            }
        };
        let lens: Vec<f64> = motion.blinks.iter().map(|b| b.1 * 1000.0).collect();
        let (blink_ms, blink_sd_ms) = mean_sd(&lens);

        let rate = |class: &str| {
            let of: Vec<&Sample> = samples
                .iter()
                .filter(|s| s.phone.viseme.as_deref() == Some(class))
                .collect();
            (of.iter().filter(|s| s.ok).count(), of.len())
        };
        let rates: Vec<String> = CLASSES
            .iter()
            .map(|c| {
                let (ok, n) = rate(c);
                format!("{c} {ok}/{n}")
            })
            .collect();
        let gaps: Vec<f64> = motion.blinks.windows(2).map(|w| w[1].0 - w[0].0).collect();
        let sacc_mean =
            motion.saccades.iter().map(|s| s.1).sum::<f64>() / motion.saccades.len().max(1) as f64;
        println!(
            "face eval [{label}]: jawOpen vs RMS energy r = {r0:.3} at lag 0, best r = {r:.3} at {:+.0} ms; visemes {}; lips close {}/{} m/b/p, {closure_text}; {} blinks, {blink_ms:.0} +/- {blink_sd_ms:.0} ms ({}); {} saccades (mean {sacc_mean:.1} deg, eyes still {:.0} ms between); {} looks away; head within {:.1} deg of its mean (pitch range {:.1} deg), mean {:.1} deg/s, peak {:.1} deg/s; brows up to {:.2}, cheeks up to {:.2}",
            lag * 1000.0,
            rates.join(", "),
            closed,
            closures.len(),
            motion.blinks.len(),
            motion.blinks.iter().map(|b| format!("{:.2}s for {:.0} ms", b.0, b.1 * 1000.0)).collect::<Vec<_>>().join(", "),
            motion.saccades.len(),
            motion.eye_still_ms,
            motion.averts.len(),
            motion.head_range,
            motion.head_pitch_range,
            motion.head_speed,
            motion.head_peak_speed,
            motion.brows,
            motion.cheeks,
        );
        for (p, at) in &closures {
            println!(
                "  [{label}] lips close for {} in {} ({:.2}s): {}",
                p.phone,
                p.word,
                p.start,
                match at {
                    Closure::At(ms) => format!("{ms:+.0} ms"),
                    Closure::Held => "already shut before it".into(),
                    Closure::Never => "never".into(),
                }
            );
        }
        for s in &samples {
            println!(
                "  [{label}] {:>5} {:<2} in {:<7} at {:.2}s: jawOpen {:.2}, press {:.2}, rollLower {:.2}, round {:.2} -> {}",
                s.phone.viseme.as_deref().unwrap_or(""),
                s.phone.phone,
                s.phone.word,
                s.t,
                s.shape.jaw,
                s.shape.press,
                s.shape.roll_lower,
                s.shape.round,
                if s.ok { "ok" } else { "MISS" }
            );
        }

        let mut frames = Vec::new();
        let mut open_px: Vec<u32> = Vec::new();
        if let Some(gpu) = gpu.clone() {
            let mut r = Renderer::with_gpu(gpu, &scene, Output::Headless);
            let mut errors = r.load_textures(&scene, &base);
            errors.extend(r.load_models(&scene, &base));
            assert!(errors.is_empty(), "{errors:?}");
            let opts = RenderOptions::new(scene.canvas.width, scene.canvas.height);
            for (k, s) in samples.iter().enumerate() {
                let file = format!("{label}_{k:02}_{}.png", s.phone.phone);
                let img = r.render(s.t, opts).unwrap();
                open_px.push(mouth_pixels(&img));
                img.save_png(out.join(&file)).unwrap();
                frames.push(file);
            }
            println!("  [{label}] open-mouth pixels per sample: {open_px:?}");
        }

        let rows: Vec<String> = samples
            .iter()
            .enumerate()
            .map(|(k, s)| {
                format!(
                    "      {{\"viseme\": {}, \"phone\": {}, \"word\": {}, \"start\": {:.3}, \"end\": {:.3}, \"t\": {:.3}, \"jaw_open\": {:.3}, \"press\": {:.3}, \"roll_lower\": {:.3}, \"round\": {:.3}, \"ok\": {}, \"open_px\": {}, \"frame\": {}}}",
                    json_str(s.phone.viseme.as_deref().unwrap_or("")),
                    json_str(&s.phone.phone),
                    json_str(&s.phone.word),
                    s.phone.start,
                    s.phone.end,
                    s.t,
                    s.shape.jaw,
                    s.shape.press,
                    s.shape.roll_lower,
                    s.shape.round,
                    s.ok,
                    open_px.get(k).map_or("null".into(), |p| p.to_string()),
                    frames.get(k).map_or("null".into(), |f| json_str(f)),
                )
            })
            .collect();
        let classes: Vec<String> = CLASSES
            .iter()
            .map(|c| {
                let (ok, n) = rate(c);
                format!("{}: [{ok}, {n}]", json_str(c))
            })
            .collect();
        let closure_rows: Vec<String> = closures
            .iter()
            .map(|(p, at)| {
                format!(
                    "{{\"phone\": {}, \"word\": {}, \"start\": {:.3}, \"onset_ms\": {}, \"held\": {}}}",
                    json_str(&p.phone),
                    json_str(&p.word),
                    p.start,
                    at.ms().map_or("null".into(), |ms| format!("{ms:.0}")),
                    matches!(at, Closure::Held)
                )
            })
            .collect();
        reports.push(format!(
            "  {}: {{\n    \"scene\": {},\n    \"r_jaw_open_energy\": {r0:.4},\n    \"best_r\": {r:.4},\n    \"best_lag_ms\": {:.0},\n    \"visemes\": {{{}}},\n    \"closures\": [{}],\n    \"closure_mean_ms\": {},\n    \"closure_mean_abs_ms\": {},\n    \"blinks\": [{}],\n    \"blink_gaps\": [{}],\n    \"blink_mean_ms\": {blink_ms:.1},\n    \"blink_sd_ms\": {blink_sd_ms:.1},\n    \"saccades\": [{}],\n    \"looks_away\": [{}],\n    \"head_range_deg\": {:.2},\n    \"head_pitch_range_deg\": {:.2},\n    \"head_speed_deg_s\": {:.2},\n    \"head_peak_speed_deg_s\": {:.2},\n    \"brows_max\": {:.3},\n    \"cheeks_max\": {:.3},\n    \"samples\": [\n{}\n    ]\n  }}",
            json_str(&label),
            json_str(&path.display().to_string()),
            lag * 1000.0,
            classes.join(", "),
            closure_rows.join(", "),
            json_ms(closure_ms),
            json_ms(closure_abs_ms),
            motion.blinks.iter().map(|b| format!("[{:.3}, {:.3}]", b.0, b.1)).collect::<Vec<_>>().join(", "),
            gaps.iter().map(|g| format!("{g:.3}")).collect::<Vec<_>>().join(", "),
            motion.saccades.iter().map(|s| format!("[{:.3}, {:.2}]", s.0, s.1)).collect::<Vec<_>>().join(", "),
            motion.averts.iter().map(|a| format!("[{:.3}, {:.3}, {:.1}]", a.0, a.1, a.2)).collect::<Vec<_>>().join(", "),
            motion.head_range,
            motion.head_pitch_range,
            motion.head_speed,
            motion.head_peak_speed,
            motion.brows,
            motion.cheeks,
            rows.join(",\n"),
        ));

        scores.insert(label.clone(), (r0, CLASSES.map(rate)));
        if label == "before" {
            assert!(
                r0 > 0.6,
                "[{label}] jawOpen barely follows the voice: r = {r0:.3}"
            );
            let (open, n) = rate("A/E");
            assert!(
                open * 4 >= n * 3,
                "[{label}] the mouth opens on only {open} of {n} open vowels"
            );
            let (closed, n) = rate("M/B/P");
            assert!(
                closed * 2 >= n,
                "[{label}] the lips close on only {closed} of {n} m, b, p"
            );
            assert!(
                !motion.blinks.is_empty() && !motion.saccades.is_empty(),
                "[{label}] the eyes never blink or move"
            );
        }
        if label.ends_with("-after") {
            let (ok, n) = rate("M/B/P");
            assert!(ok == n, "[{label}] M/B/P hit on only {ok} of {n}");
            assert!(
                closures.iter().all(|(_, at)| !matches!(at, Closure::Never))
                    && closure_abs_ms <= 35.0,
                "[{label}] lips close off time: mean |error| {closure_abs_ms:.0} ms"
            );
        }
        if label == "after" {
            for c in ["M/B/P", "F/V"] {
                let (ok, n) = rate(c);
                assert!(ok == n, "[{label}] {c} hit on only {ok} of {n}");
            }
            let (ok, n) = rate("O/U");
            assert!(ok * 5 >= n * 4, "[{label}] rounds on only {ok} of {n}");
            assert!(
                closures.iter().all(|(_, at)| !matches!(at, Closure::Never))
                    && closure_abs_ms <= 35.0,
                "[{label}] lips close off time: mean |error| {closure_abs_ms:.0} ms"
            );
            assert!(
                motion.blinks.len() >= 2 && blink_sd_ms > 3.0,
                "[{label}] blinks are missing or all alike ({blink_sd_ms:.1} ms sd)"
            );
            assert!(
                !motion.averts.is_empty(),
                "[{label}] the eyes never look away"
            );
            assert!(
                motion.head_range > 3.0 && motion.head_peak_speed < 60.0,
                "[{label}] head moves {:.1} deg at up to {:.0} deg/s",
                motion.head_range,
                motion.head_peak_speed
            );
        }
    }
    std::fs::write(
        out.join("eval.json"),
        format!("{{\n{}\n}}\n", reports.join(",\n")),
    )
    .unwrap();

    // The jaw follows the voice at least as well as the old mouth did on the
    // same line and cues, and the new mouth makes no fewer of the shapes.
    for (label, (r, rates)) in &scores {
        let Some((r_old, old)) = scores.get(&label.replacen("after", "before", 1)) else {
            continue;
        };
        if !label.contains("after") {
            continue;
        }
        assert!(
            r >= r_old,
            "[{label}] jawOpen follows the voice less than before: r = {r:.3} against {r_old:.3}"
        );
        if label.contains("rhubarb") {
            continue;
        }
        for (k, c) in CLASSES.iter().enumerate() {
            if *c != "A/E" {
                assert!(
                    rates[k].0 >= old[k].0,
                    "[{label}] {c} hit on {} of {}, fewer than the {} before",
                    rates[k].0,
                    rates[k].1,
                    old[k].0
                );
            }
        }
        let hits = |v: &[(usize, usize); 4]| v.iter().map(|h| h.0).sum::<usize>();
        assert!(
            hits(rates) > hits(old),
            "[{label}] no more shapes than before"
        );
    }
    for (label, floor) in JAW_FLOORS {
        if let Some((r, _)) = scores.get(label) {
            assert!(
                *r >= floor,
                "[{label}] jawOpen vs voice r = {r:.3}, under its floor {floor}"
            );
        }
    }
}

/// Lowest jawOpen-to-loudness correlation per run: the old mouth's 0.78 on
/// the synthesized line, and a little under what the new one reaches on the
/// two recorded lines (`examples/face/speech`).
const JAW_FLOORS: [(&str, f64); 4] = [
    ("after", 0.78),
    ("ict", 0.78),
    ("female-after", 0.70),
    ("male-after", 0.50),
];
