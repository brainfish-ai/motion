//! End-to-end tests for the `motion-sdk-img2scene` binary: `info`,
//! `metrics` on generated images (no GPU), `compare` of a tiny scene with
//! its own render, and the committed demos (every pass validates; with a GPU,
//! each demo's last pass beats its first by the margin its `metrics.json`
//! records).
//!
//! GPU tests skip when no adapter exists, unless `MOTION_SDK_REQUIRE_GPU` is
//! set (CI sets it).

use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::atomic::{AtomicU32, Ordering};

use motion_sdk_render::Image;
use motion_sdk_spec::{validate_str, Mode};
use serde_json::Value;

const TINY: &str = r##"{
  "version": "0.1",
  "canvas": { "width": 96, "height": 96, "fps": 10 },
  "camera": { "position": [0, 0, 6], "target": [0, 0, 0], "fov": 30 },
  "environment": { "background": { "solid": "#d9d9d9" } },
  "post": { "vignette": 0, "bloom": 0 },
  "lighting": { "rig": "studio_soft" },
  "materials": { "red": { "color": "#c03020" } },
  "nodes": { "box": { "mesh": { "geometry": { "box": {} }, "material": "red" } } }
}"##;

fn scratch(name: &str) -> PathBuf {
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = std::env::temp_dir().join(format!(
        "motion-sdk-img2scene-{}-{}-{name}",
        std::process::id(),
        N.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn run(dir: &Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_motion-sdk-img2scene"))
        .args(args)
        .current_dir(dir)
        .output()
        .expect("run motion-sdk-img2scene")
}

fn json(o: &Output) -> Value {
    assert!(
        o.status.success(),
        "failed: {}",
        String::from_utf8_lossy(&o.stderr)
    );
    serde_json::from_slice(&o.stdout).expect("JSON on stdout")
}

/// A grey image with a filled rectangle `[x0, y0, x1, y1)`.
fn card(path: &Path, w: u32, h: u32, rect: [u32; 4], rgb: [u8; 3]) {
    let mut data = Vec::with_capacity((w * h * 4) as usize);
    for y in 0..h {
        for x in 0..w {
            let inside = x >= rect[0] && x < rect[2] && y >= rect[1] && y < rect[3];
            let c = if inside { rgb } else { [217, 217, 217] };
            data.extend_from_slice(&[c[0], c[1], c[2], 255]);
        }
    }
    Image {
        width: w,
        height: h,
        data,
    }
    .save_png(path)
    .unwrap();
}

/// Whether `compare` can render here; panics under `MOTION_SDK_REQUIRE_GPU`.
fn gpu(o: &Output) -> bool {
    if o.status.success() {
        return true;
    }
    let err = String::from_utf8_lossy(&o.stderr);
    assert!(
        std::env::var_os("MOTION_SDK_REQUIRE_GPU").is_none(),
        "compare failed with MOTION_SDK_REQUIRE_GPU set: {err}"
    );
    eprintln!("skipping GPU test: {err}");
    false
}

#[test]
fn info_prints_the_manifest() {
    let v = json(&run(&scratch("info"), &["info"]));
    assert_eq!(v["name"], "img2scene");
    assert_eq!(v["bin"], "motion-sdk-img2scene");
    let cmds: Vec<&str> = v["commands"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["name"].as_str().unwrap())
        .collect();
    assert_eq!(cmds, ["compare", "metrics", "info"]);
}

#[test]
fn metrics_scores_images_and_writes_a_sheet() {
    let dir = scratch("metrics");
    card(
        &dir.join("ref.png"),
        128,
        128,
        [32, 32, 96, 96],
        [200, 60, 40],
    );
    card(
        &dir.join("same.png"),
        128,
        128,
        [32, 32, 96, 96],
        [200, 60, 40],
    );
    card(
        &dir.join("off.png"),
        128,
        128,
        [48, 32, 112, 96],
        [40, 60, 200],
    );

    let same = json(&run(
        &dir,
        &[
            "metrics",
            "ref.png",
            "same.png",
            "--sheet",
            "same-sheet.png",
        ],
    ));
    assert_eq!(same["silhouette"]["iou"], 1.0);
    assert!(same["palette"]["delta_e"].as_f64().unwrap() < 1.0);
    assert!(same["score"].as_f64().unwrap() > 0.98);
    assert!(dir.join("same-sheet.png").exists());

    let off = json(&run(&dir, &["metrics", "ref.png", "off.png"]));
    let iou = off["silhouette"]["iou"].as_f64().unwrap();
    assert!((0.5..0.7).contains(&iou), "iou {iou}");
    assert!(off["silhouette"]["iou_aligned"].as_f64().unwrap() > 0.95);
    assert!(off["palette"]["delta_e"].as_f64().unwrap() > 30.0);
    let hints = off["hints"].to_string();
    assert!(hints.contains("too far right"), "{hints}");
    assert!(hints.contains("renders as"), "{hints}");

    let o = run(&dir, &["metrics", "ref.png", "missing.png"]);
    assert_eq!(o.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&o.stderr).contains("missing.png"));
}

#[test]
fn compare_matches_a_scene_with_its_own_render() {
    let dir = scratch("compare");
    std::fs::write(dir.join("tiny.json"), TINY).unwrap();
    // A reference with no subject: render the scene once to get one.
    card(&dir.join("blank.png"), 96, 96, [0, 0, 0, 0], [0, 0, 0]);
    let first = run(
        &dir,
        &["compare", "tiny.json", "blank.png", "--render", "own.png"],
    );
    if !gpu(&first) {
        return;
    }
    let v = json(&first);
    assert!(v["warnings"].to_string().contains("empty_reference_mask"));
    let v = json(&run(
        &dir,
        &["compare", "tiny.json", "own.png", "--sheet", "s.png"],
    ));
    assert!(v["silhouette"]["iou"].as_f64().unwrap() > 0.98, "{v}");
    assert!(v["score"].as_f64().unwrap() > 0.95, "{v}");
    assert_eq!(v["render"]["width"], 96);
    assert!(dir.join("s.png").exists());
}

fn demos() -> Vec<PathBuf> {
    let root =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/plugin-img2scene/demos");
    let mut out: Vec<PathBuf> = std::fs::read_dir(root)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.is_dir())
        .collect();
    out.sort();
    out
}

fn passes(demo: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(demo.join("passes"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| p.extension().is_some_and(|e| e == "json"))
        .collect();
    out.sort();
    out
}

#[test]
fn demo_passes_validate_and_converge() {
    let demos = demos();
    assert!(demos.len() >= 2, "expected the mug and desk-lamp demos");
    for demo in demos {
        let passes = passes(&demo);
        assert!(passes.len() >= 2, "{}: needs 2+ passes", demo.display());
        for p in &passes {
            let v = validate_str(&std::fs::read_to_string(p).unwrap(), Mode::Final);
            assert!(v.report.issues.is_empty(), "{}:\n{}", p.display(), v.report);
        }
        let recorded: Value =
            serde_json::from_str(&std::fs::read_to_string(demo.join("metrics.json")).unwrap())
                .unwrap();
        let rows = recorded["passes"].as_array().unwrap();
        let score = |i: usize| rows[i]["score"].as_f64().unwrap();
        assert!(
            score(rows.len() - 1) > score(0) + 0.15,
            "{}",
            demo.display()
        );

        // Re-run the first and last pass: the render path must still converge.
        let reference = demo.join("reference.png");
        let mut live = Vec::new();
        for p in [&passes[0], passes.last().unwrap()] {
            let o = run(
                &demo,
                &[
                    "compare",
                    p.to_str().unwrap(),
                    reference.to_str().unwrap(),
                    "--sheet",
                    scratch("demo").join("s.png").to_str().unwrap(),
                ],
            );
            if !gpu(&o) {
                return;
            }
            live.push(json(&o)["score"].as_f64().unwrap());
        }
        assert!(
            live[1] > live[0] + 0.1,
            "{}: live scores {live:?}",
            demo.display()
        );
    }
}
