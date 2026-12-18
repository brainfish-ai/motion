//! End-to-end runs on the procedural fixture: determinism, caching,
//! coverage, camera fitting, wrinkle placement and output validity.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use motion_sdk_photogrammetry::fixture::{self, Look};
use motion_sdk_photogrammetry::image::{decode_normal, load, srgb_lut, to_srgb8};
use motion_sdk_photogrammetry::mesh::LoadedHead;
use motion_sdk_photogrammetry::pack::Cameras;
use motion_sdk_photogrammetry::raster::uv_surfaces;
use motion_sdk_photogrammetry::regions::FaceFrame;
use motion_sdk_photogrammetry::{
    check, run, HeadPack, Manifest, RunOptions, RunReport, StageStatus,
};

/// One directory per process: nextest runs each test in its own process,
/// in parallel, and they must not rewrite each other's fixture.
fn root() -> PathBuf {
    static ROOT: OnceLock<PathBuf> = OnceLock::new();
    ROOT.get_or_init(|| {
        let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
            .join("photogrammetry")
            .join(std::process::id().to_string());
        let _ = std::fs::remove_dir_all(&dir);
        dir
    })
    .clone()
}

/// The fixture, written once per test binary.
fn fixture_dir() -> &'static Path {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let dir = root().join("fixture");
        fixture::write(&dir, &fixture::Options::default()).expect("fixture");
        dir
    })
}

fn run_into(recipe: &Path, out: &str, force: bool) -> RunReport {
    let opts = RunOptions {
        out_dir: Some(root().join(out)),
        force,
        ..Default::default()
    };
    run(recipe, &opts).unwrap_or_else(|e| panic!("run failed: {e}"))
}

/// The main run, shared by the read-only tests.
fn main_run() -> &'static RunReport {
    static RUN: OnceLock<RunReport> = OnceLock::new();
    RUN.get_or_init(|| run_into(&fixture_dir().join("recipe.json"), "out_main", true))
}

fn stage<'a>(m: &'a Manifest, name: &str) -> &'a motion_sdk_photogrammetry::manifest::Stage {
    m.stage(name).unwrap_or_else(|| panic!("no stage {name}"))
}

#[test]
fn reruns_are_bit_identical_and_cached() {
    let recipe = fixture_dir().join("recipe.json");
    let a = main_run();
    let b = run_into(&recipe, "out_determinism", true);
    assert!(b.stages.iter().all(|(_, s)| *s == StageStatus::Ran));
    assert_eq!(
        a.manifest.outputs, b.manifest.outputs,
        "outputs differ between runs"
    );
    assert_eq!(a.manifest.to_json(), b.manifest.to_json());
    let a_text = std::fs::read(a.out_dir.join("manifest.json")).unwrap();
    let b_text = std::fs::read(b.out_dir.join("manifest.json")).unwrap();
    assert_eq!(a_text, b_text, "manifest bytes differ");
    for o in &a.manifest.outputs {
        let x = std::fs::read(a.out_dir.join(&o.path)).unwrap();
        let y = std::fs::read(b.out_dir.join(&o.path)).unwrap();
        assert!(x == y, "{} differs", o.path);
    }
    // Same directory again: every stage is skipped, same manifest.
    let c = run_into(&recipe, "out_determinism", false);
    assert!(
        c.stages.iter().all(|(_, s)| *s == StageStatus::Cached),
        "{:?}",
        c.stages
    );
    assert_eq!(
        std::fs::read(c.out_dir.join("manifest.json")).unwrap(),
        b_text
    );
    eprintln!(
        "determinism: {} outputs identical across runs, {} stages cached on rerun",
        a.manifest.outputs.len(),
        c.stages.len()
    );
}

#[test]
fn the_fixture_passes_every_quality_check() {
    let r = main_run();
    let failed: Vec<String> = r
        .eval
        .failures()
        .map(|c| format!("{}: {} ({})", c.id, c.value, c.message))
        .collect();
    assert!(r.eval.passed, "{failed:#?}");
    assert!(r.eval.checks.len() > 60, "{}", r.eval.checks.len());
    assert!(r.eval.checks.iter().all(|c| !c.skipped));
    let sheet = load(&r.out_dir.join("eval/contact_sheet.png")).unwrap();
    assert_eq!(
        (sheet.width, sheet.height),
        (r.eval.contact_sheet.width, r.eval.contact_sheet.height)
    );
    // Views, expression images, four maps and a wrinkle map per expression.
    assert_eq!(r.eval.contact_sheet.tiles.len(), 6 + 4 + 4 + 3);
}

#[test]
fn changing_a_map_parameter_reruns_only_what_depends_on_it() {
    let dir = fixture_dir();
    let text = std::fs::read_to_string(dir.join("recipe.json")).unwrap();
    let mut v: serde_json::Value = serde_json::from_str(&text).unwrap();
    let base = dir.join("recipe_cache.json");
    std::fs::write(&base, serde_json::to_string_pretty(&v).unwrap()).unwrap();
    run_into(&base, "out_cache", true);
    v["maps"] = serde_json::json!({ "lip_creases": 0.9 });
    std::fs::write(&base, serde_json::to_string_pretty(&v).unwrap()).unwrap();
    let r = run_into(&base, "out_cache", false);
    let status = |n: &str| r.stages.iter().find(|(s, _)| s == n).map(|(_, s)| *s);
    assert_eq!(status("mesh"), Some(StageStatus::Cached));
    assert_eq!(status("cameras"), Some(StageStatus::Cached));
    assert_eq!(status("albedo"), Some(StageStatus::Cached));
    assert_eq!(status("maps"), Some(StageStatus::Ran));
    assert_eq!(status("pack"), Some(StageStatus::Ran));
}

#[test]
fn a_command_provider_generates_missing_views_once() {
    let dir = fixture_dir();
    let text = std::fs::read_to_string(dir.join("recipe.json")).unwrap();
    let mut v: serde_json::Value = serde_json::from_str(&text).unwrap();
    for view in v["views"].as_array_mut().unwrap() {
        view.as_object_mut().unwrap().remove("image");
    }
    for e in v["expressions"].as_array_mut().unwrap() {
        for ev in e["views"].as_array_mut().unwrap() {
            ev.as_object_mut().unwrap().remove("image");
        }
    }
    // The "generator" copies the fixture's renders, which are named by id.
    let views = dir.join("views");
    v["provider"] = serde_json::json!({ "command": {
        "program": "cp",
        "args": [format!("{}/{{id}}.png", views.display()), "{out}"],
    }});
    let recipe = dir.join("recipe_command.json");
    std::fs::write(&recipe, serde_json::to_string_pretty(&v).unwrap()).unwrap();

    let a = run_into(&recipe, "out_command", true);
    let generated: Vec<_> = a
        .stages
        .iter()
        .filter(|(n, _)| n.starts_with("generate:"))
        .collect();
    assert_eq!(generated.len(), 10, "{:?}", a.stages);
    assert!(generated.iter().all(|(_, s)| *s == StageStatus::Ran));
    assert!(a.out_dir.join("views/front.png").is_file());
    assert!(a
        .out_dir
        .join("views/smile_three_quarter_left.png")
        .is_file());
    let input = a.manifest.inputs.iter().find(|i| i.role == "view:front");
    assert_eq!(input.unwrap().path, "{out}/views/front.png");
    // Same image bytes as the local recipe, so the same maps.
    let main = main_run();
    let sha = |r: &RunReport, p: &str| {
        r.manifest
            .outputs
            .iter()
            .find(|o| o.path == p)
            .map(|o| o.sha256.clone())
    };
    for p in ["maps/albedo.png", "maps/normal_detail.png"] {
        assert_eq!(sha(&a, p), sha(main, p), "{p}");
    }

    let b = run_into(&recipe, "out_command", false);
    assert!(
        b.stages.iter().all(|(_, s)| *s == StageStatus::Cached),
        "{:?}",
        b.stages
    );
}

#[test]
fn albedo_covers_the_head_without_holes_and_matches_the_ground_truth() {
    let r = main_run();
    let stats = &stage(&r.manifest, "albedo").stats;
    let coverage = stats["coverage"].as_f64().unwrap();
    assert_eq!(stats["holes"].as_u64(), Some(0), "{stats}");
    // The crown, the inside of the neck and the ears' inner sheets face no
    // camera.
    assert!(coverage > 0.7, "coverage {coverage}");

    let albedo = load(&r.out_dir.join("maps/albedo.png")).unwrap();
    let cov = load(&r.out_dir.join("maps/coverage.png")).unwrap();
    let res = albedo.width;
    // No black texels anywhere a view saw.
    for i in 0..(res * res) as usize {
        if cov.data[i * 4 + 1] > 0 {
            let c = &albedo.data[i * 4..i * 4 + 3];
            assert!(c.iter().any(|v| *v > 2), "black texel {i}");
        }
    }
    // Compare with the ground truth where views see the face well.
    let head = LoadedHead::load(&fixture_dir().join("head.glb"), None).unwrap();
    let lm = fixture::landmarks();
    let frame = FaceFrame::new(&lm).unwrap();
    let lut = srgb_lut();
    let (mut err, mut n, mut seam_err, mut seam_n) = (0.0f64, 0u64, 0.0f64, 0u64);
    let label = |i: usize| cov.data[i * 4 + 2];
    let (mut face, mut face_seen) = (0u64, 0u64);
    uv_surfaces(&head.neutral, res, |i, p, nrm| {
        if frame.local_dir(nrm).z > 0.3 && frame.local(p).z > -0.5 {
            face += 1;
            face_seen += u64::from(cov.data[i * 4 + 1] > 0);
        }
        if cov.data[i * 4 + 1] < 128 || frame.local_dir(nrm).z < 0.3 {
            return;
        }
        let gt = fixture::albedo(&frame, p, nrm, Look::Neutral);
        let mut e = 0.0;
        for k in 0..3 {
            let got = lut[albedo.data[i * 4 + k] as usize] as f64;
            e += (to_srgb8(got as f32) as f64 - to_srgb8(gt[k] as f32) as f64).abs();
        }
        e /= 3.0;
        err += e;
        n += 1;
        let x = i % res as usize;
        if x + 1 < res as usize && label(i) != label(i + 1) {
            seam_err += e;
            seam_n += 1;
        }
    });
    let mean = err / n as f64;
    let seam = seam_err / seam_n.max(1) as f64;
    eprintln!("albedo vs ground truth: mean {mean:.2}/255 over {n} texels, {seam:.2}/255 on {seam_n} view seams; coverage {coverage:.3}");
    assert_eq!(face_seen, face, "every face texel is seen");
    assert!(n > 2000, "{n}");
    assert!(mean < 10.0, "mean error {mean}");
    assert!(seam < mean * 1.5 + 2.0, "seams stand out: {seam} vs {mean}");
}

#[test]
fn landmark_fit_corrects_a_wrong_nominal_pose() {
    let r = main_run();
    let cams: Cameras =
        serde_json::from_str(&std::fs::read_to_string(r.out_dir.join("cameras.json")).unwrap())
            .unwrap();
    let v = cams.view("three_quarter_left").unwrap();
    let fit = v.fit.as_ref().expect("fitted");
    eprintln!(
        "three_quarter_left: yaw {:.2} pitch {:.2}, rms {:.2} -> {:.3} px",
        v.yaw, v.pitch, fit.rms_before_px, fit.rms_after_px
    );
    // The orbit pivots on the face, so a 2.5 degree yaw error mostly moves
    // the ear: about a pixel before the fit.
    assert!(fit.rms_before_px > 0.5, "{fit:?}");
    assert!(fit.rms_after_px < 0.5, "{fit:?}");
    assert!(
        (v.yaw - 42.5).abs() < 0.5 && (v.pitch - 1.5).abs() < 0.5,
        "{} {}",
        v.yaw,
        v.pitch
    );
}

fn energy(m: &Manifest, expr: &str, region: &str) -> f64 {
    stage(m, &format!("wrinkle:{expr}")).stats["region_relief_delta"][region]
        .as_f64()
        .unwrap_or(0.0)
}

#[test]
fn wrinkles_land_in_their_regions() {
    let r = main_run();
    let m = &r.manifest;
    for (expr, inside, outside) in [
        (
            "smile",
            ["crows_feet_left", "crows_feet_right"],
            ["forehead", "glabella"],
        ),
        (
            "brow_raise",
            ["forehead", "forehead"],
            ["crows_feet_left", "nasolabial_left"],
        ),
        (
            "frown",
            ["glabella", "glabella"],
            ["forehead", "crows_feet_right"],
        ),
    ] {
        for i in inside {
            let e = energy(m, expr, i);
            eprintln!("{expr}: {i} relief delta {e:.5}");
            assert!(e > 0.003, "{expr} has no wrinkles in {i}: {e}");
            for o in outside {
                let x = energy(m, expr, o);
                assert!(x < e * 0.25, "{expr}: {o} ({x}) vs {i} ({e})");
            }
        }
    }
    // The smile also flushes the cheeks.
    let st = &stage(m, "wrinkle:smile").stats;
    assert!(st["albedo_delta_sum"].as_f64().unwrap() > 0.0, "{st}");
    // Outside the kept regions the maps are exactly neutral.
    let nrm = load(&r.out_dir.join("maps/wrinkle_brow_raise_normal.png")).unwrap();
    let flat = nrm
        .data
        .chunks_exact(4)
        .filter(|p| p[..3] == [128, 128, 255])
        .count();
    assert!(
        flat * 2 > nrm.data.len() / 4,
        "most texels should be flat: {flat}"
    );
}

#[test]
fn an_expression_identical_to_neutral_gives_zero_delta() {
    let dir = fixture_dir();
    let text = std::fs::read_to_string(dir.join("recipe.json")).unwrap();
    let mut v: serde_json::Value = serde_json::from_str(&text).unwrap();
    v["expressions"] = serde_json::json!([{
        "name": "same",
        "weights": { "eyeSquintLeft": 1, "eyeSquintRight": 1 },
        "image": "views/front.png",
        "view": "front"
    }]);
    let path = dir.join("recipe_identity.json");
    std::fs::write(&path, serde_json::to_string_pretty(&v).unwrap()).unwrap();
    let r = run_into(&path, "out_identity", true);
    let nrm = load(&r.out_dir.join("maps/wrinkle_same_normal.png")).unwrap();
    let alb = load(&r.out_dir.join("maps/wrinkle_same_albedo.png")).unwrap();
    assert!(nrm.data.chunks_exact(4).all(|p| p[..3] == [128, 128, 255]));
    assert!(alb.data.chunks_exact(4).all(|p| p[..3] == [128, 128, 128]));
    let st = &stage(&r.manifest, "wrinkle:same").stats;
    assert_eq!(st["max_relief_delta"].as_f64(), Some(0.0), "{st}");
    assert_eq!(st["albedo_delta_sum"].as_f64(), Some(0.0), "{st}");
}

#[test]
fn outputs_check_and_scenes_validate() {
    let r = main_run();
    let report = check(&r.out_dir).unwrap();
    assert!(report.ok(), "{report:?}");
    let pack: HeadPack = serde_json::from_str(
        &std::fs::read_to_string(r.out_dir.join("fixture.pack.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(pack.format, motion_sdk_photogrammetry::PACK_FORMAT);
    assert_eq!(pack.wrinkles.len(), 3);
    let smile = pack.wrinkles.iter().find(|w| w.name == "smile").unwrap();
    assert!(smile
        .drivers
        .iter()
        .any(|d| d.blendshape == "mouthSmileLeft"));
    assert!(pack.morph_targets.contains(&"mouthSmileLeft".to_string()));
    for f in [&pack.scene, pack.preview.as_ref().unwrap()] {
        let text = std::fs::read_to_string(r.out_dir.join(f)).unwrap();
        let v = motion_sdk_spec::validate_str(&text, motion_sdk_spec::Mode::Final);
        assert!(v.report.is_clean(), "{f}: {}", v.report);
    }
    let text = std::fs::read_to_string(r.out_dir.join(&pack.material)).unwrap();
    let v = motion_sdk_spec::validate_str(&text, motion_sdk_spec::Mode::Final);
    assert!(v.report.is_ok(), "{}", v.report);
    assert!(
        v.report.issues.iter().all(|i| i.code == "unused"),
        "{}",
        v.report
    );
    // Lips are glossier than cheeks, ears thinner than cheeks.
    let st = &stage(&r.manifest, "maps").stats["regions"];
    let get = |r: &str, k: &str| st[r][k].as_f64().unwrap();
    assert!(
        get("lips", "roughness") < get("cheek_left", "roughness") - 0.1,
        "{st}"
    );
    assert!(
        get("ear_left", "thickness") > get("cheek_left", "thickness") + 0.2,
        "{st}"
    );
    // The detail normal map is a valid unit normal everywhere.
    let n = load(&r.out_dir.join("maps/normal_detail.png")).unwrap();
    assert!(n
        .data
        .chunks_exact(4)
        .all(|p| decode_normal([p[0], p[1], p[2]])[2] > 0.0));
}

#[test]
fn a_tampered_output_fails_the_check() {
    fn copy(from: &Path, to: &Path) {
        std::fs::create_dir_all(to).unwrap();
        for e in std::fs::read_dir(from).unwrap() {
            let e = e.unwrap();
            if e.file_type().unwrap().is_dir() {
                copy(&e.path(), &to.join(e.file_name()));
            } else {
                std::fs::copy(e.path(), to.join(e.file_name())).unwrap();
            }
        }
    }
    let dir = root().join("out_tamper");
    let _ = std::fs::remove_dir_all(&dir);
    copy(&main_run().out_dir, &dir);
    std::fs::write(dir.join("maps/roughness.png"), b"not a png").unwrap();
    let report = check(&dir).unwrap();
    assert_eq!(report.changed, vec!["maps/roughness.png".to_string()]);
}
