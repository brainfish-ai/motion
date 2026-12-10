//! `motion-sdk film lint`: editing and staging checks for a film, from the
//! evaluated timeline and, with `--render`, from low-resolution renders.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use clap::Subcommand;
use motion_sdk_export::FrameRenderer;
use motion_sdk_render::{Image, Renderer};
use motion_sdk_spec::film::{shot_starts, transition_span};
use motion_sdk_spec::{
    validate_str, Background, Color, ExportTarget, Material, Mode, PostFx, Scene, ToneMapping,
};
use motion_sdk_verify::film_lint::{dark_background, subjects, Subject};
use motion_sdk_verify::{film_lint, render_issues, FilmLint, ShotRender};

use crate::{read_scene, BoxError};

#[derive(Subcommand)]
pub enum FilmCommand {
    /// Lint a film's edit and staging: screen-direction flips, freeze and
    /// reverse remaps, dissolves between shots of one subject, ramps hidden
    /// by dips, continuity pops, the void past the set, depth of field off
    /// the subject, gliding actors, cropped subjects, static shots and
    /// light limits. Exits 1 on issues with `--deny`.
    Lint(LintArgs),
}

#[derive(clap::Args)]
pub struct LintArgs {
    scene: PathBuf,
    /// Also measure low-resolution renders: void, sparkles (fireflies),
    /// subjects hidden behind geometry, frame motion, mean and contrast.
    #[arg(long)]
    render: bool,
    /// Render width in pixels (height follows the canvas).
    #[arg(long, default_value_t = 320)]
    width: u32,
    /// Rendered samples per second of each shot.
    #[arg(long, default_value_t = 2.0)]
    fps: f64,
    /// With `--render`: write the rendered frames here as
    /// `shot<k>-<i>.png`, for review.
    #[arg(long, value_name = "DIR")]
    frames: Option<PathBuf>,
    /// Print the machine-readable result.
    #[arg(long)]
    json: bool,
    /// Exit 1 when there are any issues (errors always fail).
    #[arg(long)]
    deny: bool,
}

pub fn run(cmd: FilmCommand) -> Result<ExitCode, BoxError> {
    match cmd {
        FilmCommand::Lint(args) => lint(args),
    }
}

fn lint(args: LintArgs) -> Result<ExitCode, BoxError> {
    let text = read_scene(&args.scene)?;
    let v = validate_str(&text, Mode::Final);
    let Some(scene) = v.renderable() else {
        for issue in v.report.errors() {
            eprintln!("{issue}");
        }
        return Ok(ExitCode::FAILURE);
    };
    let mut result = film_lint(scene);
    if args.render {
        if !(16..=4096).contains(&args.width) {
            return Err("--width takes 16 to 4096 pixels".into());
        }
        if !(0.1..=60.0).contains(&args.fps) {
            return Err("--fps takes 0.1 to 60 samples per second".into());
        }
        let base = args.scene.parent().unwrap_or(Path::new("."));
        let (w, h) = size(scene, args.width);
        measure(
            scene,
            base,
            w,
            h,
            args.fps,
            args.frames.as_deref(),
            &mut result,
        )?;
        render_issues(&mut result, w * h);
    }
    if args.json {
        println!("{}", serde_json::to_string_pretty(&result)?);
    } else {
        print_text(&args.scene, &result);
    }
    let errors = result.issues.iter().any(|i| i.severity == "error");
    Ok(if errors || (args.deny && !result.issues.is_empty()) {
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    })
}

fn print_text(path: &Path, r: &FilmLint) {
    for s in &r.shots {
        let name = s.name.as_deref().unwrap_or("");
        let mut line = format!(
            "shot {} {name} [{:.2}s +{:.2}s] subjects: {}",
            s.index,
            s.start,
            s.duration,
            if s.subjects.is_empty() {
                "-".to_string()
            } else {
                s.subjects.join(", ")
            }
        );
        if let Some(v) = s.void {
            line += &format!(" | void {:.0}%", v * 100.0);
        }
        if let Some(m) = &s.render {
            line += &format!(
                " | render: void {:.0}%, sparkles {:.1} (max {}), mean {:.3}, contrast {:.3}, motion {:.4}",
                m.void * 100.0,
                m.sparkles,
                m.sparkles_max,
                m.mean,
                m.contrast,
                m.motion
            );
            for (id, o) in &m.occluded {
                line += &format!(", {id} {:.0}% hidden", o * 100.0);
            }
        }
        println!("{line}");
    }
    if r.issues.is_empty() {
        println!("{}: no issues", path.display());
    }
    for i in &r.issues {
        println!("{i}");
    }
}

fn size(scene: &Scene, width: u32) -> (u32, u32) {
    let (cw, ch) = (scene.canvas.width.max(1), scene.canvas.height.max(1));
    let h = (f64::from(width) * f64::from(ch) / f64::from(cw)).round() as u32;
    (width, h.max(16))
}

/// Times inside each shot, clear of the transitions at either end.
fn sample_times(scene: &Scene, fps: f64) -> Vec<Vec<f64>> {
    let starts = shot_starts(&scene.shots);
    let n = scene.shots.len();
    (0..n)
        .map(|k| {
            let d = scene.shots[k].duration.max(0.0);
            let half = |tr: Option<&motion_sdk_spec::ShotTransition>| {
                tr.map_or(0.0, |t| transition_span(t) * 0.5)
            };
            let a = half(scene.shots[k].transition.as_ref()).min(d * 0.45);
            let b = half(scene.shots.get(k + 1).and_then(|s| s.transition.as_ref())).min(d * 0.45);
            let span = (d - a - b).max(0.0);
            let count = ((span * fps).ceil() as usize).max(2);
            (0..count)
                .map(|i| starts[k] + a + span * (i as f64 + 0.5) / count as f64)
                .collect()
        })
        .collect()
}

struct Pass {
    renderer: Renderer,
    scene: Scene,
}

impl Pass {
    fn new(scene: Scene, base: &Path, warned: &mut BTreeSet<String>) -> Result<Self, BoxError> {
        let mut renderer = Renderer::new(&scene)?;
        let mut errs = renderer.load_textures(&scene, base);
        errs.extend(renderer.load_models(&scene, base));
        errs.extend(renderer.load_splats(&scene, base));
        for err in errs {
            if warned.insert(err.to_string()) {
                eprintln!("warning: {err} (not drawn)");
            }
        }
        Ok(Self { renderer, scene })
    }

    fn frames(&mut self, times: &[Vec<f64>], w: u32, h: u32) -> Result<Vec<Vec<Image>>, BoxError> {
        let target = ExportTarget {
            width: Some(w),
            height: Some(h),
            ..ExportTarget::default()
        };
        let resolved = target.resolve(&self.scene.canvas, self.scene.timeline.duration);
        let mut fr = FrameRenderer::new(&mut self.renderer, resolved);
        let mut out = Vec::new();
        for shot in times {
            let mut imgs = Vec::new();
            for &t in shot {
                imgs.push(fr.at(t)?);
            }
            out.push(imgs);
        }
        Ok(out)
    }
}

fn luma(p: &[u8]) -> f32 {
    (0.2126 * f32::from(p[0]) + 0.7152 * f32::from(p[1]) + 0.0722 * f32::from(p[2])) / 255.0
}

fn lumas(img: &Image) -> Vec<f32> {
    img.data.chunks_exact(4).map(luma).collect()
}

/// Highlight specks: pixels brighter than all but two of their neighbours
/// and well above their median, over geometry, that fade when every
/// surface is made fully rough (so lit details and small lights don't
/// count, only aliased highlights).
fn sparkles(img: &Image, rough: &Image) -> u32 {
    let (w, h) = (img.width as usize, img.height as usize);
    let l = lumas(img);
    let r = lumas(rough);
    let mut n = 0;
    for y in 1..h.saturating_sub(1) {
        for x in 1..w.saturating_sub(1) {
            let i = y * w + x;
            let c = l[i];
            if c <= 0.5 || img.data[i * 4 + 3] < 128 || r[i] > c - 0.2 {
                continue;
            }
            let mut ring = [0.0f32; 8];
            let mut k = 0;
            for dy in [-1isize, 0, 1] {
                for dx in [-1isize, 0, 1] {
                    if dx == 0 && dy == 0 {
                        continue;
                    }
                    let j = (y as isize + dy) as usize * w + (x as isize + dx) as usize;
                    ring[k] = l[j];
                    k += 1;
                }
            }
            let bright = ring.iter().filter(|v| **v > c - 0.1).count();
            ring.sort_by(f32::total_cmp);
            let median = (ring[3] + ring[4]) * 0.5;
            if bright <= 2 && c > median + 0.25 {
                n += 1;
            }
        }
    }
    n
}

fn void_share(img: &Image) -> f32 {
    let px = img.data.chunks_exact(4);
    let total = px.len().max(1);
    img.data.chunks_exact(4).filter(|p| p[3] < 128).count() as f32 / total as f32
}

const PALETTE: [[f32; 3]; 6] = [
    [1.0, 0.0, 0.0],
    [0.0, 1.0, 0.0],
    [0.0, 0.0, 1.0],
    [1.0, 1.0, 0.0],
    [0.0, 1.0, 1.0],
    [1.0, 0.0, 1.0],
];

/// Palette slot of a mask pixel, if it is one of the subject colours.
fn slot(p: &[u8]) -> Option<usize> {
    let c = [p[0], p[1], p[2]].map(|v| f32::from(v) / 255.0);
    let max = c[0].max(c[1]).max(c[2]);
    if max < 0.5 {
        return None;
    }
    PALETTE
        .iter()
        .enumerate()
        .map(|(i, q)| (i, (0..3).map(|k| (c[k] - q[k]).abs()).sum::<f32>()))
        .filter(|(_, d)| *d < 0.6)
        .min_by(|a, b| a.1.total_cmp(&b.1))
        .map(|(i, _)| i)
}

fn counts(img: &Image) -> [u32; 6] {
    let mut out = [0; 6];
    for p in img.data.chunks_exact(4) {
        if let Some(s) = slot(p) {
            out[s] += 1;
        }
    }
    out
}

/// A copy of the expanded scene for analysis renders: no transitions, no
/// per-shot or per-sequence looks, no particles, no grain.
fn analysis_base(scene: &Scene) -> Scene {
    let mut s = scene.expanded().into_owned();
    s.prefabs.clear();
    s.sequences.clear();
    for shot in &mut s.shots {
        shot.transition = None;
        shot.post = None;
        shot.sequence = None;
        shot.motion_blur = None;
    }
    for n in s.nodes.values_mut() {
        n.particles = None;
        n.weather = None;
    }
    s.post.grain = 0.0;
    s.post.chromatic_aberration = 0.0;
    s
}

/// Flat colours: subjects by actor, everything else black.
fn mask_scene(scene: &Scene, subs: &[Subject], solo: Option<bool>) -> (Scene, Vec<String>) {
    let mut s = analysis_base(scene);
    s.environment.background = Background::Solid(Color::BLACK);
    s.environment.fog = None;
    s.post = PostFx {
        bloom: 0.0,
        vignette: 0.0,
        tone_mapping: ToneMapping::None,
        msaa: 1,
        ..PostFx::default()
    };
    for shot in &mut s.shots {
        #[allow(clippy::needless_update)]
        {
            shot.stylise = None;
            shot.rays = None;
        }
    }
    let mut actors: Vec<String> = Vec::new();
    let mut owner: BTreeMap<String, (usize, bool)> = BTreeMap::new();
    for sub in subs
        .iter()
        .filter(|s| s.take)
        .chain(subs.iter().filter(|s| !s.take))
    {
        let slot = match actors.iter().position(|a| *a == sub.actor) {
            Some(i) => i,
            None => {
                actors.push(sub.actor.clone());
                actors.len() - 1
            }
        };
        for p in &sub.parts {
            owner.insert(p.clone(), (slot % PALETTE.len(), sub.take));
        }
    }
    let flat = |c: [f32; 3]| Material {
        color: Some(Color::rgb(c[0], c[1], c[2])),
        unlit: Some(true),
        double_sided: Some(true),
        ..Material::default()
    };
    s.materials.clear();
    s.materials.insert("lint_black".into(), flat([0.0; 3]));
    for (i, c) in PALETTE.iter().enumerate() {
        s.materials.insert(format!("lint_{i}"), flat(*c));
    }
    for (id, n) in &mut s.nodes {
        let mine = owner.get(id).copied();
        let keep = match solo {
            None => true,
            Some(take) => mine.is_some_and(|(_, t)| t == take),
        };
        if !keep || id.ends_with("#contact") {
            n.mesh = None;
            n.text = None;
            continue;
        }
        let name = mine.map_or("lint_black".to_string(), |(i, _)| format!("lint_{i}"));
        if let Some(m) = &mut n.mesh {
            m.material = Some(name.clone());
        }
        if let Some(t) = &mut n.text {
            t.material = Some(name);
        }
    }
    (s, actors)
}

fn measure(
    scene: &Scene,
    base: &Path,
    w: u32,
    h: u32,
    fps: f64,
    dump: Option<&Path>,
    lint: &mut FilmLint,
) -> Result<(), BoxError> {
    let times = sample_times(scene, fps);
    let mut warned = BTreeSet::new();
    let finals = Pass::new(scene.clone(), base, &mut warned)?.frames(&times, w, h)?;
    let mut analysis_scene = analysis_base(scene);
    analysis_scene.environment.background = Background::Transparent;
    let mut rough_scene = analysis_scene.clone();
    let analysis = Pass::new(analysis_scene, base, &mut warned)?.frames(&times, w, h)?;
    for m in rough_scene.materials.values_mut() {
        m.roughness = Some(1.0);
        m.metallic_roughness_map = None;
        m.clearcoat = Some(0.0);
        m.water = None;
        m.wet = None;
    }
    let rough = Pass::new(rough_scene, base, &mut warned)?.frames(&times, w, h)?;
    if let Some(dir) = dump {
        std::fs::create_dir_all(dir)?;
        for (k, imgs) in finals.iter().enumerate() {
            for (i, img) in imgs.iter().enumerate() {
                img.save_png(&dir.join(format!("shot{k}-{i}.png")))?;
                if std::env::var("LINT_DEBUG").is_ok() {
                    analysis[k][i].save_png(&dir.join(format!("analysis{k}-{i}.png")))?;
                }
            }
        }
    }
    let subs = subjects(scene);
    let (ids, actors) = mask_scene(scene, &subs, None);
    let ids = Pass::new(ids, base, &mut warned)?.frames(&times, w, h)?;
    let takes = Pass::new(mask_scene(scene, &subs, Some(true)).0, base, &mut warned)?
        .frames(&times, w, h)?;
    let parts = Pass::new(mask_scene(scene, &subs, Some(false)).0, base, &mut warned)?
        .frames(&times, w, h)?;
    let part_slots: Vec<bool> = actors.iter().map(|a| a.contains('/')).collect();
    let dark = dark_background(scene);
    let min_px = (w * h / 500).max(12);
    for (k, shot) in lint.shots.iter_mut().enumerate() {
        let mut r = ShotRender {
            frames: finals[k].len() as u32,
            ..ShotRender::default()
        };
        let mut sum = 0.0f64;
        let mut sq = 0.0f64;
        let mut n = 0usize;
        for img in &finals[k] {
            let l = lumas(img);
            for v in &l {
                sum += f64::from(*v);
                sq += f64::from(*v) * f64::from(*v);
            }
            n += l.len();
        }
        let mut prev: Option<Vec<f32>> = None;
        let mut diff = 0.0f32;
        for (i, img) in analysis[k].iter().enumerate() {
            let l = lumas(img);
            if let Some(p) = &prev {
                let d = p.iter().zip(&l).map(|(a, b)| (a - b).abs()).sum::<f32>() / l.len() as f32;
                let dt = (times[k][i] - times[k][i - 1]) as f32;
                diff += d / dt.max(1e-3);
            }
            prev = Some(l);
        }
        if n > 0 {
            let mean = sum / n as f64;
            r.mean = round3(mean as f32);
            r.contrast = round3((sq / n as f64 - mean * mean).max(0.0).sqrt() as f32);
        }
        if finals[k].len() > 1 {
            r.motion = round4(diff / (finals[k].len() - 1) as f32);
        }
        let mut total = 0u32;
        for (img, rough) in analysis[k].iter().zip(&rough[k]) {
            if dark {
                r.void = r.void.max(void_share(img));
            }
            let s = sparkles(img, rough);
            total += s;
            r.sparkles_max = r.sparkles_max.max(s);
        }
        r.void = round3(r.void);
        r.sparkles = round3(total as f32 / analysis[k].len().max(1) as f32);
        let mut hidden: BTreeMap<usize, (f32, u32)> = BTreeMap::new();
        for i in 0..ids[k].len() {
            let seen = counts(&ids[k][i]);
            let (t, p) = (counts(&takes[k][i]), counts(&parts[k][i]));
            for slot in 0..actors.len().min(PALETTE.len()) {
                let full = if part_slots[slot] { p[slot] } else { t[slot] };
                if full < min_px {
                    continue;
                }
                let occ = 1.0 - (seen[slot] as f32 / full as f32).min(1.0);
                let e = hidden.entry(slot).or_insert((0.0, 0));
                e.0 += occ;
                e.1 += 1;
            }
        }
        for (slot, (occ, count)) in hidden {
            let actor = actors[slot].clone();
            let id = shot
                .subjects
                .iter()
                .find(|s| subs.iter().any(|x| x.id == **s && x.actor == actor))
                .cloned()
                .unwrap_or(actor);
            r.occluded.insert(id, round3(occ / count as f32));
        }
        shot.render = Some(r);
    }
    Ok(())
}

fn round3(v: f32) -> f32 {
    (v * 1000.0).round() / 1000.0
}

fn round4(v: f32) -> f32 {
    (v * 10000.0).round() / 10000.0
}
