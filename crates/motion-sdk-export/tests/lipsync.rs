//! Lip sync against the sound: in the `face-singer` example the mouth must
//! open with the voice. Logs the Pearson correlation between the song's RMS
//! energy and the `jawOpen` weight, and between the energy and the open mouth
//! measured in rendered frames, then writes the frames and `sync.json` to
//! `target/lipsync-frames` (or `MOTION_SDK_LIPSYNC_FRAMES`); CI uploads them.

use std::path::{Path, PathBuf};

use motion_sdk_export::audio::decode_wav;
use motion_sdk_export::lipsync::{energy, mono, FRAMES};
use motion_sdk_render::core::Evaluator;
use motion_sdk_render::{Gpu, Image, Output, RenderOptions, Renderer};
use motion_sdk_spec::Scene;

/// Frames rendered per second of song.
const RENDER_FPS: f64 = 10.0;
/// Frame size for the rendered check.
const SIZE: u32 = 360;
/// Lags searched for the best fit, in seconds either way.
const MAX_LAG: f64 = 0.15;

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn scene() -> Scene {
    let json = std::fs::read_to_string(root().join("examples/face-singer.json")).unwrap();
    serde_json::from_str(&json).unwrap()
}

/// RMS energy of the song at [`FRAMES`] per second.
fn song_energy() -> Vec<f32> {
    let bytes = std::fs::read(root().join("examples/face/juno-song.wav")).unwrap();
    let wav = decode_wav(&bytes).unwrap();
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

/// Correlation with `b` shifted by every lag up to [`MAX_LAG`]; returns the
/// best `(r, lag seconds)`. A positive lag means the mouth leads the sound.
fn best_lag(a: &[f64], b: &[f64], rate: f64) -> (f64, f64) {
    let max = (MAX_LAG * rate).round() as isize;
    let mut best = (f64::MIN, 0.0);
    for lag in -max..=max {
        let (x, y): (Vec<f64>, Vec<f64>) = (0..a.len() as isize)
            .filter_map(|i| {
                let j = i - lag;
                (j >= 0 && (j as usize) < b.len()).then(|| (a[i as usize], b[j as usize]))
            })
            .unzip();
        let r = pearson(&x, &y);
        if r > best.0 {
            best = (r, lag as f64 / rate);
        }
    }
    best
}

/// `jawOpen` on the head model at time `t`, for each time.
fn jaw_weights(scene: &Scene, times: impl Iterator<Item = f64>) -> Vec<f64> {
    let mut e = Evaluator::new(scene);
    let head = e.graph().index_of("head").unwrap();
    times
        .map(|t| e.evaluate(t).morph(head, "jawOpen").unwrap_or(0.0) as f64)
        .collect()
}

/// The song's energy averaged over each render frame's interval.
fn frame_energy(energy: &[f32], frames: usize) -> Vec<f64> {
    let per = FRAMES / RENDER_FPS;
    (0..frames)
        .map(|k| {
            let c = k as f64 * per;
            let (a, b) = ((c - per / 2.0).max(0.0) as usize, (c + per / 2.0) as usize);
            let w = &energy[a.min(energy.len())..b.min(energy.len())];
            w.iter().map(|&v| v as f64).sum::<f64>() / w.len().max(1) as f64
        })
        .collect()
}

/// Pixels of open mouth (the dark red interior) in the face's middle.
fn mouth_pixels(img: &Image) -> u32 {
    let (w, h) = (img.width, img.height);
    let mut n = 0;
    for y in h * 38 / 100..h * 62 / 100 {
        for x in w * 30 / 100..w * 70 / 100 {
            let [r, g, b, _] = img.pixel(x, y).map(f64::from);
            if b > g && r > b && 0.2126 * r + 0.7152 * g + 0.0722 * b < 60.0 {
                n += 1;
            }
        }
    }
    n
}

#[test]
fn mouth_weights_follow_the_voice() {
    let s = scene();
    let energy = song_energy();
    let jaw = jaw_weights(&s, (0..energy.len()).map(|i| i as f64 / FRAMES));
    let energy: Vec<f64> = energy.iter().map(|&v| v as f64).collect();
    let r0 = pearson(&energy, &jaw);
    let (r, lag) = best_lag(&jaw, &energy, FRAMES);
    println!(
        "lipsync sync: jawOpen vs RMS energy at {FRAMES} Hz over {} samples: r = {r0:.3} at lag 0, best r = {r:.3} at {:+.0} ms",
        energy.len(),
        lag * 1000.0
    );
    assert!(r0 > 0.6, "jawOpen barely follows the voice: r = {r0:.3}");
    assert!(
        lag.abs() <= 0.1,
        "mouth is {:+.0} ms off the voice",
        lag * 1000.0
    );
}

#[test]
fn rendered_mouth_follows_the_voice() {
    let s = scene();
    let r = match Gpu::shared() {
        Ok(gpu) => Some(Renderer::with_gpu(gpu, &s, Output::Headless)),
        Err(e) if std::env::var_os("MOTION_SDK_REQUIRE_GPU").is_none() => {
            eprintln!("skipping GPU test: {e}");
            None
        }
        Err(e) => panic!("{e}"),
    };
    let Some(mut r) = r else { return };
    let errors = r.load_models(&s, &root().join("examples"));
    assert!(errors.is_empty(), "{errors:?}");

    let out = std::env::var_os("MOTION_SDK_LIPSYNC_FRAMES")
        .map(PathBuf::from)
        .unwrap_or_else(|| root().join("target/lipsync-frames"));
    let _ = std::fs::remove_dir_all(&out);
    std::fs::create_dir_all(&out).unwrap();

    let energy = song_energy();
    let frames = (energy.len() as f64 / FRAMES * RENDER_FPS) as usize;
    let opts = RenderOptions::new(SIZE, SIZE);
    let times: Vec<f64> = (0..frames).map(|k| k as f64 / RENDER_FPS).collect();
    let mut mouth = Vec::with_capacity(frames);
    for (k, &t) in times.iter().enumerate() {
        let img = r.render(t, opts).unwrap();
        mouth.push(mouth_pixels(&img) as f64);
        img.save_png(out.join(format!("frame_{k:03}.png"))).unwrap();
    }
    let jaw = jaw_weights(&s, times.iter().copied());
    let energy = frame_energy(&energy, frames);
    let r_jaw = pearson(&energy, &jaw);
    let r_px = pearson(&energy, &mouth);
    let r_px_jaw = pearson(&jaw, &mouth);
    println!(
        "lipsync sync: {frames} frames at {RENDER_FPS} fps: rendered mouth area vs RMS energy r = {r_px:.3}, jawOpen vs RMS energy r = {r_jaw:.3}, mouth area vs jawOpen r = {r_px_jaw:.3}; frames in {}",
        out.display()
    );

    let rows: Vec<String> = (0..frames)
        .map(|k| {
            format!(
                "    {{\"frame\": {k}, \"t\": {:.2}, \"energy\": {:.5}, \"jaw_open\": {:.4}, \"mouth_px\": {}}}",
                times[k], energy[k], jaw[k], mouth[k]
            )
        })
        .collect();
    let json = format!(
        "{{\n  \"fps\": {RENDER_FPS},\n  \"size\": {SIZE},\n  \"r_mouth_px_energy\": {r_px:.4},\n  \"r_jaw_open_energy\": {r_jaw:.4},\n  \"r_mouth_px_jaw_open\": {r_px_jaw:.4},\n  \"frames\": [\n{}\n  ]\n}}\n",
        rows.join(",\n")
    );
    std::fs::write(out.join("sync.json"), json).unwrap();

    assert!(
        r_px > 0.5,
        "rendered mouth barely follows the voice: r = {r_px:.3}"
    );
    assert!(
        r_px_jaw > 0.8,
        "rendered mouth ignores jawOpen: r = {r_px_jaw:.3}"
    );
}
