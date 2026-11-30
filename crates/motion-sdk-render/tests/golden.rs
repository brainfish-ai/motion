//! Golden-image tests for the bundled examples.
//!
//! Each example is rendered at a small size and compared to a committed PNG
//! with tolerances (software and hardware rasterizers differ by a few LSBs
//! on edges). Regenerate after an intentional visual change with
//! `UPDATE_GOLDEN=1 cargo test -p motion-sdk-render --test golden`.
//! Failures write `actual` and `diff` images to `target/render-failures/`.

mod common;

use std::path::{Path, PathBuf};

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;

/// Mean absolute channel difference allowed (0-255 scale).
const MAX_MEAN: f64 = 1.5;
/// Fraction of channels allowed to differ by more than 32.
const MAX_OUTLIERS: f64 = 0.005;

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn failures_dir() -> PathBuf {
    std::env::var_os("CARGO_TARGET_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| root().join("target"))
        .join("render-failures")
}

fn check(example: &str, t: f64, width: u32, height: u32) {
    let json =
        std::fs::read_to_string(root().join("examples").join(format!("{example}.json"))).unwrap();
    let scene: Scene = serde_json::from_str(&json).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let actual = r.render(t, RenderOptions::new(width, height)).unwrap();
    let golden_path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/golden")
        .join(format!("{example}.png"));
    if std::env::var_os("UPDATE_GOLDEN").is_some() || !golden_path.exists() {
        actual.save_png(&golden_path).unwrap();
        eprintln!("wrote {}", golden_path.display());
        return;
    }
    let golden = Image::load_png(&golden_path).unwrap();
    let diff = actual.diff(&golden).expect("same size as golden");
    if diff.mean > MAX_MEAN || diff.outliers > MAX_OUTLIERS {
        let dir = failures_dir();
        std::fs::create_dir_all(&dir).unwrap();
        actual
            .save_png(dir.join(format!("{example}-actual.png")))
            .unwrap();
        let mut d = actual.clone();
        for (o, g) in d.data.chunks_exact_mut(4).zip(golden.data.chunks_exact(4)) {
            for c in 0..3 {
                o[c] = (o[c].abs_diff(g[c]) as u32 * 8).min(255) as u8;
            }
            o[3] = 255;
        }
        d.save_png(dir.join(format!("{example}-diff.png"))).unwrap();
        panic!(
            "{example}: {diff:?} exceeds mean {MAX_MEAN} / outliers {MAX_OUTLIERS}; see {}",
            dir.display()
        );
    }
}

#[test]
fn viral_x_loop() {
    check("viral-x-loop", 2.5, 256, 256);
}

#[test]
fn slide_hero() {
    check("slide-hero", 4.5, 320, 180);
}

#[test]
fn interactive_state_machine() {
    check("interactive-state-machine", 1.5, 300, 200);
}

#[test]
fn rendering_is_deterministic() {
    let json = std::fs::read_to_string(root().join("examples/viral-x-loop.json")).unwrap();
    let scene: Scene = serde_json::from_str(&json).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let opts = RenderOptions::new(128, 128);
    let a = r.render(1.25, opts).unwrap();
    let _ = r.render(4.0, opts).unwrap();
    let b = r.render(1.25, opts).unwrap();
    assert_eq!(
        a.data, b.data,
        "same t renders identical pixels regardless of history"
    );
}
