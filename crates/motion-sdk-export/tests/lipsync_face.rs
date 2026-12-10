//! Lip sync on a realistic face (`examples/face-realistic.json`, the Rocketbox
//! head with its ARKit shapes): the numbers behind the evaluation in
//! `examples/face/EVALUATION.md`.
//!
//! For each scene (`MOTION_SDK_FACE_SCENES=label=path,...`, default the
//! example with its built-in cues) it logs the correlation between the
//! voice's RMS energy and `jawOpen`, checks the mouth shape in the middle of
//! every sound of the line (`MOTION_SDK_FACE_PHONES`, default
//! `examples/face/talk.phones.json`, the synthesized line's exact timings)
//! per viseme class, and measures blinks, saccades and head motion. A scene
//! with its own `shapes` is also run without them (`<label>-table`, the
//! built-in ARKit table). The numbers go to `eval.json` in
//! `MOTION_SDK_FACE_EVAL` (default `target/face-eval`); when that variable is
//! set and there is a GPU it also renders a 1080p frame at each of those
//! sounds there, which `examples/face/contact-sheet.mjs` lays out side by
//! side with the sounds.

use std::path::{Path, PathBuf};

use motion_sdk_export::audio::decode_wav;
use motion_sdk_export::lipsync::{energy, mono, FRAMES};
use motion_sdk_render::core::{Evaluator, FrameState};
use motion_sdk_render::{Gpu, Image, Output, RenderOptions, Renderer};
use motion_sdk_spec::Scene;

/// The model node the face's morph weights land on.
const HEAD: &str = "ava_head";
/// Sample rate for the eye and head motion measurements.
const MOTION_HZ: f64 = 120.0;
/// An eye turning faster than this is in a saccade.
const SACCADE_DEG_PER_S: f64 = 20.0;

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
    let list = std::env::var("MOTION_SDK_FACE_SCENES")
        .unwrap_or_else(|_| "builtin=examples/face-realistic.json".into());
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

fn phones() -> Vec<Phone> {
    let path = std::env::var_os("MOTION_SDK_FACE_PHONES")
        .map(|p| at_root(p.into()))
        .unwrap_or_else(|| root().join("examples/face/talk.phones.json"));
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
                let j = i - lag;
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

#[derive(Debug, Default)]
struct Motion {
    blinks: Vec<(f64, f64)>,
    saccades: Vec<(f64, f64)>,
    head_range: f64,
    head_speed: f64,
    eye_still_ms: f64,
}

fn motion(e: &mut Evaluator, scene: &Scene) -> Motion {
    let g = e.graph();
    let (head, eye, skull) = (
        g.index_of(HEAD).unwrap(),
        g.index_of("j_leye").unwrap(),
        g.index_of("j_head").unwrap(),
    );
    let n = (scene.timeline.duration * MOTION_HZ) as usize;
    let mut m = Motion::default();
    let mut blink_start = None;
    let mut prev_eye = None;
    let mut sacc: Option<(f64, f64)> = None;
    let mut first_head = None;
    let mut prev_head = None;
    let mut speeds = 0.0;
    let mut still = 0usize;
    for i in 0..=n {
        let t = i as f64 / MOTION_HZ;
        let f = &e.evaluate(t);
        let lid = (weight(f, head, "eyeBlinkLeft") + weight(f, head, "eyeBlinkRight")) / 2.0;
        match (blink_start, lid > 0.5) {
            (None, true) => blink_start = Some(t),
            (Some(s), false) => {
                m.blinks.push((s, t - s));
                blink_start = None;
            }
            _ => {}
        }
        let (ef, hf) = (forward(f, eye), forward(f, skull));
        if let Some(p) = prev_eye {
            let speed = angle(p, ef) * MOTION_HZ;
            if speed > SACCADE_DEG_PER_S {
                let s = sacc.get_or_insert((t, 0.0));
                s.1 += angle(p, ef);
            } else {
                still += 1;
                if let Some(s) = sacc.take() {
                    m.saccades.push(s);
                }
            }
        }
        let h0 = *first_head.get_or_insert(hf);
        m.head_range = m.head_range.max(angle(h0, hf));
        if let Some(p) = prev_head {
            speeds += angle(p, hf) * MOTION_HZ;
        }
        prev_eye = Some(ef);
        prev_head = Some(hf);
    }
    m.head_speed = speeds / n.max(1) as f64;
    m.eye_still_ms = still as f64 / MOTION_HZ * 1000.0 / (m.saccades.len() + 1) as f64;
    m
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
    let phones = phones();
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
        if scene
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
    for (label, path, scene) in runs {
        let base = path.parent().unwrap().to_path_buf();
        let energy = voice_energy(&scene, &base);
        let mut e = Evaluator::new(&scene);
        let head = e.graph().index_of(HEAD).unwrap();
        let jaw: Vec<f64> = (0..energy.len())
            .map(|i| weight(&e.evaluate(i as f64 / FRAMES), head, "jawOpen"))
            .collect();
        let energy: Vec<f64> = energy.iter().map(|&v| v as f64).collect();
        let r0 = pearson(&energy, &jaw);
        let (r, lag) = best_lag(&jaw, &energy);
        let samples = samples(&mut e, head, &phones);
        let motion = motion(&mut e, &scene);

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
            "face eval [{label}]: jawOpen vs RMS energy r = {r0:.3} at lag 0, best r = {r:.3} at {:+.0} ms; visemes {}; {} blinks ({}), {} saccades (mean {sacc_mean:.1} deg, eyes still {:.0} ms between), head within {:.1} deg, mean {:.1} deg/s",
            lag * 1000.0,
            rates.join(", "),
            motion.blinks.len(),
            motion.blinks.iter().map(|b| format!("{:.2}s for {:.0} ms", b.0, b.1 * 1000.0)).collect::<Vec<_>>().join(", "),
            motion.saccades.len(),
            motion.eye_still_ms,
            motion.head_range,
            motion.head_speed,
        );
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
        reports.push(format!(
            "  {}: {{\n    \"scene\": {},\n    \"r_jaw_open_energy\": {r0:.4},\n    \"best_r\": {r:.4},\n    \"best_lag_ms\": {:.0},\n    \"visemes\": {{{}}},\n    \"blinks\": [{}],\n    \"blink_gaps\": [{}],\n    \"saccades\": [{}],\n    \"head_range_deg\": {:.2},\n    \"head_speed_deg_s\": {:.2},\n    \"samples\": [\n{}\n    ]\n  }}",
            json_str(&label),
            json_str(&path.display().to_string()),
            lag * 1000.0,
            classes.join(", "),
            motion.blinks.iter().map(|b| format!("[{:.3}, {:.3}]", b.0, b.1)).collect::<Vec<_>>().join(", "),
            gaps.iter().map(|g| format!("{g:.3}")).collect::<Vec<_>>().join(", "),
            motion.saccades.iter().map(|s| format!("[{:.3}, {:.2}]", s.0, s.1)).collect::<Vec<_>>().join(", "),
            motion.head_range,
            motion.head_speed,
            rows.join(",\n"),
        ));

        if label == "builtin" {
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
    }
    std::fs::write(
        out.join("eval.json"),
        format!("{{\n{}\n}}\n", reports.join(",\n")),
    )
    .unwrap();
}
