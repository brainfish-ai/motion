//! End-to-end tests for the `motion-sdk` binary: argument parsing, `validate`,
//! `expand` and `render` (stills, MP4, GIF, PNG sequences, presets and
//! overrides, error exit codes). Scenes are tiny (64x36, a couple of frames)
//! so the whole file runs in a few seconds on lavapipe.
//!
//! Render tests skip when no GPU adapter exists, unless
//! `MOTION_SDK_REQUIRE_GPU` is set (CI sets it).

use std::path::{Path, PathBuf};
use std::process::{Command, Output};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::OnceLock;

use serde_json::Value;

const TINY: &str = r##"{
  "version": "0.1",
  "canvas": { "width": 64, "height": 36, "fps": 10 },
  "camera": { "position": [0, 2, 6], "target": [0, 0, 0], "fov": 45 },
  "nodes": { "box": { "mesh": { "geometry": { "box": {} }, "material": "red" } } },
  "materials": { "red": { "color": "#ff3030" } },
  "timeline": {
    "duration": 0.5,
    "tracks": {
      "spin": { "target": "box", "property": "rotation",
                "keyframes": [ { "t": 0, "value": [0, 0, 0] }, { "t": 0.5, "value": [0, 90, 0] } ] }
    }
  },
  "exports": {
    "clip": { "format": "mp4", "fps": 4 },
    "loop": { "format": "gif", "fps": 4 },
    "frames": { "format": "png_sequence", "fps": 4, "width": 32, "height": 18 }
  }
}"##;

/// A spec error: `canvas` has no `background` field.
const BAD_FIELD: &str = r##"{
  "version": "0.1",
  "canvas": { "width": 64, "height": 36, "fps": 10, "background": "#203040" },
  "nodes": {}
}"##;

/// Fine while streaming, an error in a finished document.
const DANGLING: &str = r#"{
  "version": "0.1",
  "canvas": { "width": 64, "height": 36, "fps": 10 },
  "nodes": { "box": { "mesh": { "geometry": { "box": {} }, "material": "missing" } } }
}"#;

const TRUNCATED: &str = r#"{"version": "0.1", "canvas": "#;

const PREFABS: &str = r##"{
  "version": "0.1",
  "canvas": { "width": 64, "height": 36, "fps": 10 },
  "materials": { "red": { "color": "#ff3030" } },
  "prefabs": { "post": { "nodes": { "pole": { "mesh": { "geometry": { "box": {} }, "material": "red" } } } } },
  "nodes": { "row": { "use": "post", "repeat": { "count": 3, "step": [2, 0, 0] } } }
}"##;

/// A white unlit plane turned 90 degrees, so it is edge-on to the camera
/// unless `billboard` turns it back to face it. `{billboard}` is replaced.
const EDGE_ON: &str = r##"{
  "version": "0.1",
  "canvas": { "width": 64, "height": 36, "fps": 10 },
  "environment": { "background": { "solid": "#000000" } },
  "camera": { "position": [0, 0, 4], "target": [0, 0, 0], "fov": 45 },
  "materials": { "white": { "color": "#ffffff", "unlit": true, "double_sided": true } },
  "nodes": { "card": { "transform": { "rotation": [0, 90, 0] },
                       "mesh": { "geometry": { "plane": { "size": [2, 2] } }, "material": "white" {billboard} } } }
}"##;

/// A fresh scratch directory per test.
fn scratch(name: &str) -> PathBuf {
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = std::env::temp_dir().join(format!(
        "motion-sdk-cli-{}-{}-{name}",
        std::process::id(),
        N.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn write(dir: &Path, file: &str, text: &str) -> PathBuf {
    let p = dir.join(file);
    std::fs::write(&p, text).unwrap();
    p
}

fn cli(dir: &Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_motion-sdk"))
        .args(args)
        .current_dir(dir)
        .output()
        .expect("run motion-sdk")
}

fn stdout(o: &Output) -> String {
    String::from_utf8_lossy(&o.stdout).into_owned()
}

fn stderr(o: &Output) -> String {
    String::from_utf8_lossy(&o.stderr).into_owned()
}

fn code(o: &Output) -> i32 {
    o.status.code().expect("exit code")
}

/// Whether render tests can run here: one probe render, cached.
fn gpu() -> bool {
    static OK: OnceLock<bool> = OnceLock::new();
    *OK.get_or_init(|| {
        let dir = scratch("probe");
        write(&dir, "tiny.json", TINY);
        let o = cli(&dir, &["render", "tiny.json", "-t", "0", "-o", "probe.png"]);
        if o.status.success() {
            return true;
        }
        assert!(
            std::env::var_os("MOTION_SDK_REQUIRE_GPU").is_none(),
            "render failed with MOTION_SDK_REQUIRE_GPU set: {}",
            stderr(&o)
        );
        eprintln!("skipping render tests: {}", stderr(&o));
        false
    })
}

/// Width and height from a PNG's IHDR chunk.
fn png_size(p: &Path) -> (u32, u32) {
    let b = std::fs::read(p).unwrap();
    assert_eq!(
        &b[..8],
        b"\x89PNG\r\n\x1a\n",
        "{} is not a PNG",
        p.display()
    );
    let be = |i: usize| u32::from_be_bytes(b[i..i + 4].try_into().unwrap());
    (be(16), be(20))
}

/// How many pixels of an RGB(A) PNG are brighter than mid grey.
fn bright_pixels(p: &Path) -> usize {
    let bytes = std::fs::read(p).unwrap();
    let mut dec = png::Decoder::new(std::io::Cursor::new(bytes));
    dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = dec.read_info().unwrap();
    let mut buf = vec![0; reader.output_buffer_size().unwrap()];
    let info = reader.next_frame(&mut buf).unwrap();
    let channels = info.color_type.samples();
    buf[..info.buffer_size()]
        .chunks(channels)
        .filter(|px| px[..3].iter().map(|&c| c as u32).sum::<u32>() > 3 * 128)
        .count()
}

/// Width and height from a GIF's logical screen descriptor.
fn gif_size(p: &Path) -> (u16, u16) {
    let b = std::fs::read(p).unwrap();
    assert_eq!(&b[..6], b"GIF89a");
    let le = |i: usize| u16::from_le_bytes([b[i], b[i + 1]]);
    (le(6), le(8))
}

fn is_mp4(p: &Path) -> bool {
    let b = std::fs::read(p).unwrap();
    b.len() > 12 && &b[4..8] == b"ftyp"
}

// ---- argument parsing -------------------------------------------------------

#[test]
fn no_arguments_prints_usage_and_exits_2() {
    let o = cli(&scratch("noargs"), &[]);
    assert_eq!(code(&o), 2);
    let err = stderr(&o);
    assert!(
        err.contains("Usage: motion-sdk [OPTIONS] <COMMAND>"),
        "{err}"
    );
    for sub in ["validate", "expand", "render", "check", "--jobs"] {
        assert!(err.contains(sub), "{sub} missing from usage");
    }
}

#[test]
fn help_and_version() {
    let dir = scratch("help");
    let o = cli(&dir, &["--help"]);
    assert_eq!(code(&o), 0);
    assert!(stdout(&o).contains("Validate and render Motion SDK scenes"));
    let o = cli(&dir, &["--version"]);
    assert_eq!(code(&o), 0);
    assert_eq!(
        stdout(&o).trim(),
        format!("motion-sdk {}", env!("CARGO_PKG_VERSION"))
    );
    let o = cli(&dir, &["render", "--help"]);
    assert_eq!(code(&o), 0);
    for flag in [
        "--export", "--preset", "--t", "--output", "--width", "--height", "--format",
    ] {
        assert!(
            stdout(&o).contains(flag),
            "{flag} missing from render --help"
        );
    }
}

#[test]
fn unknown_subcommand_and_flags_exit_2() {
    let dir = scratch("unknown");
    write(&dir, "tiny.json", TINY);
    assert_eq!(code(&cli(&dir, &["paint", "tiny.json"])), 2);
    assert_eq!(
        code(&cli(&dir, &["render", "tiny.json", "--colour", "red"])),
        2
    );
    assert_eq!(code(&cli(&dir, &["validate"])), 2, "scene path is required");
}

#[test]
fn render_flag_values_are_type_checked() {
    let dir = scratch("types");
    write(&dir, "tiny.json", TINY);
    for args in [
        &["render", "tiny.json", "-t", "abc"][..],
        &["render", "tiny.json", "--width", "1.5"],
        &["render", "tiny.json", "--height", "tall"],
        &["render", "tiny.json", "--fps", "1.5"],
        &["render", "tiny.json", "--encoder", "potato"],
        &["render", "tiny.json", "--dither", "sparkly"],
    ] {
        let o = cli(&dir, args);
        assert_eq!(code(&o), 2, "{args:?}: {}", stderr(&o));
        assert!(stderr(&o).contains("invalid value"), "{args:?}");
    }
}

#[test]
fn conflicting_render_flags_exit_2() {
    let dir = scratch("conflicts");
    write(&dir, "tiny.json", TINY);
    let o = cli(
        &dir,
        &[
            "render",
            "tiny.json",
            "--export",
            "clip",
            "--preset",
            "x_1x1",
        ],
    );
    assert_eq!(code(&o), 2);
    assert!(stderr(&o).contains("cannot be used with"));
    let o = cli(
        &dir,
        &[
            "render",
            "tiny.json",
            "--require-seamless",
            "--no-loop-check",
        ],
    );
    assert_eq!(code(&o), 2);
}

// ---- validate ---------------------------------------------------------------

#[test]
fn validate_ok() {
    let dir = scratch("valid");
    write(&dir, "tiny.json", TINY);
    let o = cli(&dir, &["validate", "tiny.json"]);
    assert_eq!(code(&o), 0, "{}", stdout(&o));
    assert_eq!(stdout(&o).trim(), "tiny.json: ok");
    let o = cli(&dir, &["validate", "tiny.json", "--final"]);
    assert_eq!(code(&o), 0);
}

#[test]
fn verify_passes_fails_and_reports_json() {
    // TINY spins the box 90 degrees about y over 0.5 s and never moves it.
    let dir = scratch("verify");
    write(&dir, "tiny.json", TINY);
    write(
        &dir,
        "ok.json",
        r#"{"checks": [{"rotates": {"node": "box", "axis": "y", "degrees": 90}},
                       {"stays_still": {"node": "box"}}, {"stays_in_frame": {"node": "box"}}]}"#,
    );
    let o = cli(&dir, &["verify", "tiny.json", "ok.json"]);
    assert_eq!(code(&o), 0, "{}", stdout(&o));
    assert_eq!(stdout(&o).trim(), "3 of 3 checks passed");

    write(
        &dir,
        "bad.json",
        r#"{"checks": [{"moves": {"node": "box", "direction": "right"}},
                       {"rotates": {"node": "box", "axis": "y", "degrees": 90}}]}"#,
    );
    let o = cli(&dir, &["verify", "tiny.json", "bad.json"]);
    assert_eq!(code(&o), 1);
    let out = stdout(&o);
    assert!(
        out.starts_with("FAIL [0] moves box (moved_too_little):"),
        "{out}"
    );
    assert!(out.contains("  hint: `box` has no motion"), "{out}");
    assert!(out.ends_with("1 of 2 checks passed\n"), "{out}");

    let o = cli(
        &dir,
        &["verify", "tiny.json", "bad.json", "--json", "--fps", "20"],
    );
    assert_eq!(code(&o), 1);
    let v: Value = serde_json::from_str(&stdout(&o)).expect("verify --json prints JSON");
    assert_eq!(v["ok"], false);
    assert_eq!(v["passed"], 1);
    let f = &v["failures"][0];
    assert_eq!(f["code"], "moved_too_little");
    assert_eq!(f["node"], "box");
    assert_eq!(f["window"], serde_json::json!([0.0, 0.5]));
    assert!(f["hint"].as_str().unwrap().contains("position"));

    // An invalid scene is one failure, not a crash.
    write(&dir, "bad-scene.json", BAD_FIELD);
    let o = cli(&dir, &["verify", "bad-scene.json", "ok.json", "--json"]);
    assert_eq!(code(&o), 1);
    let v: Value = serde_json::from_str(&stdout(&o)).unwrap();
    assert_eq!(v["failures"][0]["code"], "invalid_scene");
    let o = cli(&dir, &["verify", "tiny.json", "missing.json"]);
    assert_eq!(code(&o), 1);
    assert!(stderr(&o).contains("checks file"), "{}", stderr(&o));
}

#[test]
fn verify_trace_prints_the_sampled_timeline() {
    let dir = scratch("trace");
    write(&dir, "tiny.json", TINY);
    let o = cli(
        &dir,
        &[
            "verify",
            "tiny.json",
            "--trace",
            "--fps",
            "10",
            "--nodes",
            "box",
        ],
    );
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    let v: Value = serde_json::from_str(&stdout(&o)).expect("verify --trace prints JSON");
    assert_eq!(v["fps"], 10);
    let n = v["times"].as_array().unwrap().len();
    let rot = v["nodes"]["box"]["rotation"].as_array().unwrap();
    assert_eq!(rot.len(), n);
    assert_eq!(rot[n - 1][1], 90.0);
    assert_eq!(v["nodes"].as_object().unwrap().len(), 1);

    let o = cli(&dir, &["verify", "tiny.json", "--trace", "--nodes", "bx"]);
    assert_eq!(code(&o), 1);
    assert!(stderr(&o).contains("did you mean `box`"), "{}", stderr(&o));
    let o = cli(&dir, &["verify", "tiny.json"]);
    assert_eq!(code(&o), 2, "clap usage error: no checks and no --trace");
    write(&dir, "ok.json", r#"{"checks": []}"#);
    let o = cli(&dir, &["verify", "tiny.json", "ok.json", "--nodes", "box"]);
    assert_eq!(code(&o), 1);
    assert!(
        stderr(&o).contains("--nodes only applies with --trace"),
        "{}",
        stderr(&o)
    );
}

#[test]
fn validate_bad_spec_prints_issue_and_exits_1() {
    let dir = scratch("badspec");
    write(&dir, "bad.json", BAD_FIELD);
    let o = cli(&dir, &["validate", "bad.json"]);
    assert_eq!(code(&o), 1);
    let out = stdout(&o);
    assert!(
        out.starts_with("error[unknown_field] /canvas/background:"),
        "{out}"
    );
    assert!(out.contains("(fix: remove `background`"), "{out}");
}

#[test]
fn validate_json_report_on_a_bad_spec() {
    let dir = scratch("badjson");
    write(&dir, "bad.json", BAD_FIELD);
    let o = cli(&dir, &["validate", "bad.json", "--json"]);
    assert_eq!(code(&o), 1);
    let v: Value = serde_json::from_str(&stdout(&o)).expect("validate --json prints JSON");
    let issues = v["issues"].as_array().unwrap();
    assert_eq!(issues.len(), 1);
    let i = &issues[0];
    assert_eq!(i["severity"], "error");
    assert_eq!(i["code"], "unknown_field");
    assert_eq!(i["path"], "/canvas/background");
    assert!(i["message"]
        .as_str()
        .unwrap()
        .contains("unknown field `background`"));
    assert!(i["suggested_fix"]
        .as_str()
        .unwrap()
        .contains("remove `background`"));
}

#[test]
fn validate_json_report_when_ok() {
    let dir = scratch("okjson");
    write(&dir, "tiny.json", TINY);
    let o = cli(&dir, &["validate", "tiny.json", "--json"]);
    assert_eq!(code(&o), 0);
    let v: Value = serde_json::from_str(&stdout(&o)).unwrap();
    assert_eq!(v["issues"], Value::Array(vec![]));
}

#[test]
fn validate_invalid_json() {
    let dir = scratch("truncated");
    write(&dir, "cut.json", TRUNCATED);
    let o = cli(&dir, &["validate", "cut.json", "--json"]);
    assert_eq!(code(&o), 1);
    let v: Value = serde_json::from_str(&stdout(&o)).unwrap();
    assert_eq!(v["issues"][0]["code"], "invalid_json");
    assert_eq!(v["issues"][0]["path"], "");
}

#[test]
fn final_mode_turns_dangling_references_into_errors() {
    let dir = scratch("dangling");
    write(&dir, "d.json", DANGLING);
    let streaming = cli(&dir, &["validate", "d.json", "--json"]);
    assert_eq!(
        code(&streaming),
        0,
        "a dangling ref is only a warning while streaming"
    );
    let v: Value = serde_json::from_str(&stdout(&streaming)).unwrap();
    assert_eq!(v["issues"][0]["severity"], "warning");
    assert_eq!(v["issues"][0]["code"], "dangling_ref");
    assert_eq!(v["issues"][0]["path"], "/nodes/box/mesh/material");
    let fin = cli(&dir, &["validate", "d.json", "--final", "--json"]);
    assert_eq!(code(&fin), 1);
    let v: Value = serde_json::from_str(&stdout(&fin)).unwrap();
    assert_eq!(v["issues"][0]["severity"], "error");
}

#[test]
fn missing_scene_file_is_an_error() {
    let dir = scratch("missing");
    for sub in ["validate", "expand", "render"] {
        let o = cli(&dir, &[sub, "nope.json"]);
        assert_eq!(code(&o), 1, "{sub}");
        assert!(stderr(&o).starts_with("error: "), "{sub}: {}", stderr(&o));
    }
}

// ---- expand -----------------------------------------------------------------

#[test]
fn expand_flattens_prefabs_and_repeats() {
    let dir = scratch("expand");
    write(&dir, "p.json", PREFABS);
    let o = cli(&dir, &["expand", "p.json"]);
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    let v: Value = serde_json::from_str(&stdout(&o)).unwrap();
    assert!(v.get("prefabs").is_none(), "no template keys left");
    let mut ids: Vec<_> = v["nodes"].as_object().unwrap().keys().cloned().collect();
    ids.sort();
    assert_eq!(
        ids,
        [
            "row.0",
            "row.0.pole",
            "row.1",
            "row.1.pole",
            "row.2",
            "row.2.pole"
        ]
    );
    let o = cli(&dir, &["expand", "p.json", "-o", "p.player.json"]);
    assert_eq!(code(&o), 0);
    assert!(stdout(&o).is_empty());
    let text = std::fs::read_to_string(dir.join("p.player.json")).unwrap();
    assert!(text.ends_with('\n'));
    assert_eq!(serde_json::from_str::<Value>(&text).unwrap(), v);
}

#[test]
fn expanded_scenes_validate() {
    let dir = scratch("expandvalid");
    write(&dir, "p.json", PREFABS);
    let o = cli(&dir, &["expand", "p.json", "-o", "p.player.json"]);
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    let o = cli(&dir, &["validate", "p.player.json"]);
    assert_eq!(code(&o), 0, "{}{}", stdout(&o), stderr(&o));
    // An SVG drawing's parts (`painter#arm-right.rest`, ...) too.
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let painter = std::fs::read_to_string(root.join("examples/svg-painter.json")).unwrap();
    write(&dir, "svg.json", &painter);
    let o = cli(&dir, &["expand", "svg.json", "-o", "svg.player.json"]);
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    let o = cli(&dir, &["validate", "svg.player.json"]);
    assert_eq!(code(&o), 0, "{}{}", stdout(&o), stderr(&o));
    // The browser e2e test plays this exact file.
    let fixture = root.join("apps/playground/e2e/fixtures/svg-painter.player.json");
    let text = std::fs::read_to_string(dir.join("svg.player.json")).unwrap();
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        std::fs::write(&fixture, &text).unwrap();
    }
    let committed = std::fs::read_to_string(&fixture).unwrap_or_default();
    assert!(
        committed == text,
        "{} is stale; run UPDATE_FIXTURES=1 cargo test -p motion-sdk-cli --test cli expanded",
        fixture.display()
    );
}

#[test]
fn expand_refuses_a_broken_scene() {
    let dir = scratch("expandbad");
    write(&dir, "cut.json", TRUNCATED);
    let o = cli(&dir, &["expand", "cut.json", "-o", "out.json"]);
    assert_eq!(code(&o), 1);
    assert!(stderr(&o).contains("error[invalid_json]"));
    assert!(!dir.join("out.json").exists());
}

// ---- render -----------------------------------------------------------------

#[test]
fn render_one_frame_with_t_and_o() {
    if !gpu() {
        return;
    }
    let dir = scratch("still");
    write(&dir, "tiny.json", TINY);
    let o = cli(
        &dir,
        &["render", "tiny.json", "-t", "0.25", "-o", "frame.png"],
    );
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    assert_eq!(png_size(&dir.join("frame.png")), (64, 36));
    assert!(stderr(&o).contains("(64x36, t=0.25s)"), "{}", stderr(&o));
    // Long form.
    let o = cli(
        &dir,
        &["render", "tiny.json", "--t", "0", "--output", "f2.png"],
    );
    assert_eq!(code(&o), 0);
    assert!(dir.join("f2.png").exists());
}

#[test]
fn render_turns_billboards_to_face_the_camera() {
    if !gpu() {
        return;
    }
    // The CLI is built with the renderer's `billboard` feature: without it a
    // billboard plane renders as authored, edge-on, and draws almost nothing.
    let dir = scratch("billboard");
    let plain = EDGE_ON.replace("{billboard}", "");
    let turned = EDGE_ON.replace("{billboard}", r#", "billboard": "cylindrical""#);
    write(&dir, "plain.json", &plain);
    write(&dir, "turned.json", &turned);
    for (scene, png) in [("plain.json", "plain.png"), ("turned.json", "turned.png")] {
        let o = cli(&dir, &["render", scene, "-t", "0", "-o", png]);
        assert_eq!(code(&o), 0, "{}", stderr(&o));
    }
    let plain = bright_pixels(&dir.join("plain.png"));
    let turned = bright_pixels(&dir.join("turned.png"));
    // Facing the camera, the 2 x 2 plane fills about 22 x 22 of the 64 x 36 frame.
    assert!(plain < 60, "edge-on plane drew {plain} bright pixels");
    assert!(
        turned > 300,
        "billboard drew only {turned} bright pixels (edge-on is {plain})"
    );
}

#[test]
fn render_defaults_to_out_png_in_the_working_directory() {
    if !gpu() {
        return;
    }
    let dir = scratch("default");
    write(&dir, "tiny.json", TINY);
    // No --export, --preset or --format: one frame, at the start.
    let o = cli(&dir, &["render", "tiny.json"]);
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    assert_eq!(png_size(&dir.join("out.png")), (64, 36));
    assert!(stderr(&o).contains("t=0s"));
}

#[test]
fn render_width_and_height_override_the_canvas() {
    if !gpu() {
        return;
    }
    let dir = scratch("size");
    write(&dir, "tiny.json", TINY);
    let o = cli(
        &dir,
        &[
            "render",
            "tiny.json",
            "-t",
            "0",
            "--width",
            "40",
            "--height",
            "30",
            "-o",
            "a.png",
        ],
    );
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    assert_eq!(png_size(&dir.join("a.png")), (40, 30));
    let o = cli(
        &dir,
        &[
            "render",
            "tiny.json",
            "-t",
            "0",
            "--width",
            "48",
            "-o",
            "b.png",
        ],
    );
    assert_eq!(code(&o), 0);
    // Only the width: the height keeps the canvas's 16:9.
    assert_eq!(png_size(&dir.join("b.png")), (48, 27));
}

#[test]
fn render_rejects_sizes_out_of_range() {
    let dir = scratch("range");
    write(&dir, "tiny.json", TINY);
    for (w, h) in [("9000", "36"), ("64", "0")] {
        let o = cli(
            &dir,
            &[
                "render",
                "tiny.json",
                "-t",
                "0",
                "--width",
                w,
                "--height",
                h,
            ],
        );
        assert_eq!(code(&o), 1);
        assert!(
            stderr(&o).contains("out of range (1..=8192)"),
            "{}",
            stderr(&o)
        );
    }
    assert!(!dir.join("out.png").exists());
}

#[test]
fn render_presets_set_the_frame_shape() {
    if !gpu() {
        return;
    }
    let dir = scratch("presets");
    write(&dir, "tiny.json", TINY);
    for (preset, size) in [
        ("x_16x9", (1920, 1080)),
        ("x_1x1", (1080, 1080)),
        ("x_9x16", (1080, 1920)),
    ] {
        let out = format!("{preset}.png");
        let o = cli(
            &dir,
            &[
                "render",
                "tiny.json",
                "--preset",
                preset,
                "-t",
                "0",
                "-o",
                &out,
            ],
        );
        assert_eq!(code(&o), 0, "{preset}: {}", stderr(&o));
        assert_eq!(png_size(&dir.join(&out)), size, "{preset}");
    }
    // Both sides given: they replace the preset's.
    let o = cli(
        &dir,
        &[
            "render",
            "tiny.json",
            "--preset",
            "x_1x1",
            "-t",
            "0",
            "--width",
            "90",
            "--height",
            "90",
            "-o",
            "small.png",
        ],
    );
    assert_eq!(code(&o), 0);
    assert_eq!(png_size(&dir.join("small.png")), (90, 90));
    // One side given: the other keeps the preset's shape.
    for (preset, flag, size, want) in [
        ("x_1x1", "--width", "90", (90, 90)),
        ("x_16x9", "--width", "480", (480, 270)),
        ("x_9x16", "--height", "320", (180, 320)),
    ] {
        let out = format!("{preset}-{size}.png");
        let o = cli(
            &dir,
            &[
                "render",
                "tiny.json",
                "--preset",
                preset,
                "-t",
                "0",
                flag,
                size,
                "-o",
                &out,
            ],
        );
        assert_eq!(code(&o), 0, "{preset} {flag} {size}: {}", stderr(&o));
        assert_eq!(png_size(&dir.join(&out)), want, "{preset} {flag} {size}");
    }
}

#[test]
fn render_unknown_preset_lists_the_presets() {
    let dir = scratch("nopreset");
    write(&dir, "tiny.json", TINY);
    let o = cli(&dir, &["render", "tiny.json", "--preset", "myspace"]);
    assert_eq!(code(&o), 1);
    let err = stderr(&o);
    assert!(err.contains(r#"unknown preset "myspace""#), "{err}");
    for p in ["x_16x9", "x_1x1", "x_9x16", "tiktok", "linkedin"] {
        assert!(err.contains(p), "{p} missing: {err}");
    }
}

#[test]
fn render_unknown_export_lists_the_scene_exports() {
    let dir = scratch("noexport");
    write(&dir, "tiny.json", TINY);
    let o = cli(&dir, &["render", "tiny.json", "--export", "trailer"]);
    assert_eq!(code(&o), 1);
    let err = stderr(&o);
    assert!(err.contains(r#"no export named "trailer""#), "{err}");
    for e in ["clip", "loop", "frames"] {
        assert!(err.contains(e), "{e} missing: {err}");
    }
}

#[test]
fn render_unknown_format_and_bad_motion_blur() {
    let dir = scratch("badopts");
    write(&dir, "tiny.json", TINY);
    let o = cli(&dir, &["render", "tiny.json", "--format", "webp"]);
    assert_eq!(code(&o), 1);
    assert!(stderr(&o).contains(r#"unknown format "webp""#));
    for n in ["1", "65"] {
        let o = cli(
            &dir,
            &["render", "tiny.json", "-t", "0", "--motion-blur", n],
        );
        assert_eq!(code(&o), 1, "--motion-blur {n}");
        assert!(stderr(&o).contains("--motion-blur takes 2 to 64 subframes"));
    }
}

#[test]
fn render_refuses_an_invalid_scene() {
    let dir = scratch("renderbad");
    write(&dir, "bad.json", BAD_FIELD);
    let o = cli(&dir, &["render", "bad.json", "-t", "0", "-o", "x.png"]);
    assert_eq!(code(&o), 1);
    assert!(stderr(&o).contains("error[unknown_field] /canvas/background"));
    assert!(!dir.join("x.png").exists());
    // Renders are final documents: dangling references are errors too.
    write(&dir, "d.json", DANGLING);
    let o = cli(&dir, &["render", "d.json", "-t", "0", "-o", "d.png"]);
    assert_eq!(code(&o), 1);
    assert!(stderr(&o).contains("error[dangling_ref]"));
    assert!(!dir.join("d.png").exists());
}

#[test]
fn render_prints_each_issue_of_an_invalid_scene_once() {
    let dir = scratch("renderonce");
    // A warning (wrong spec version) and an error (dangling material).
    write(&dir, "d.json", &DANGLING.replace(r#""0.1""#, r#""0.0""#));
    let o = cli(&dir, &["render", "d.json", "-t", "0", "-o", "d.png"]);
    assert_eq!(code(&o), 1);
    let err = stderr(&o);
    assert_eq!(err.matches("warning[version_mismatch]").count(), 1, "{err}");
    assert_eq!(err.matches("error[dangling_ref]").count(), 1, "{err}");
}

#[test]
fn export_mp4_to_the_default_path() {
    if !gpu() {
        return;
    }
    let dir = scratch("mp4");
    write(&dir, "tiny.json", TINY);
    let o = cli(&dir, &["render", "tiny.json", "--export", "clip"]);
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    // `<scene>-<export>.mp4` next to the scene.
    let out = dir.join("tiny-clip.mp4");
    assert!(is_mp4(&out));
    let err = stderr(&o);
    assert!(err.contains("[clip]"), "{err}");
    assert!(err.contains("Mp4 64x36 @ 4 fps, 2 frames (0.50s)"), "{err}");
}

#[test]
fn export_gif_with_output_and_size_overrides() {
    if !gpu() {
        return;
    }
    let dir = scratch("gif");
    write(&dir, "tiny.json", TINY);
    let o = cli(
        &dir,
        &[
            "render",
            "tiny.json",
            "--export",
            "loop",
            "-o",
            "l.gif",
            "--width",
            "32",
            "--height",
            "18",
        ],
    );
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    assert_eq!(gif_size(&dir.join("l.gif")), (32, 18));
}

#[test]
fn export_png_sequence_writes_one_file_per_frame() {
    if !gpu() {
        return;
    }
    let dir = scratch("seq");
    write(&dir, "tiny.json", TINY);
    let o = cli(&dir, &["render", "tiny.json", "--export", "frames"]);
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    let seq = dir.join("tiny-frames-frames");
    let mut files: Vec<_> = std::fs::read_dir(&seq)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    files.sort();
    assert_eq!(files, ["frame_00000.png", "frame_00001.png"]);
    assert_eq!(png_size(&seq.join(&files[0])), (32, 18));
}

#[test]
fn preset_with_format_fps_and_duration_overrides() {
    if !gpu() {
        return;
    }
    let dir = scratch("overrides");
    write(&dir, "tiny.json", TINY);
    let o = cli(
        &dir,
        &[
            "render",
            "tiny.json",
            "--preset",
            "x_gif",
            "--format",
            "png-sequence",
            "--width",
            "16",
            "--height",
            "16",
            "--fps",
            "8",
            "--duration",
            "0.25",
            "--no-loop-check",
            "-o",
            "seq",
        ],
    );
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    assert_eq!(std::fs::read_dir(dir.join("seq")).unwrap().count(), 2);
    assert!(
        !stderr(&o).contains("loop:"),
        "--no-loop-check skips the check"
    );
    let o = cli(
        &dir,
        &[
            "render",
            "tiny.json",
            "--preset",
            "x_1x1",
            "--width",
            "40",
            "--height",
            "40",
            "--fps",
            "4",
            "--duration",
            "0.25",
            "-o",
            "p.mp4",
        ],
    );
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    assert!(is_mp4(&dir.join("p.mp4")));
    assert!(stderr(&o).contains("[x_1x1]"));
}

/// `motion-sdk hello ...` runs a `motion-sdk-hello` executable from PATH with
/// the same arguments and exit code and `MOTION_SDK_BIN` set; `plugins`
/// lists it; an unknown name is a clear error.
#[cfg(unix)]
#[test]
fn plugins_are_found_on_path_and_dispatched() {
    use std::os::unix::fs::PermissionsExt;

    let dir = scratch("plugins");
    let bin = dir.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    let script = write(
        &bin,
        "motion-sdk-hello",
        "#!/bin/sh\necho \"hello $*\"\necho \"bin=${MOTION_SDK_BIN:+set}\"\nexit 3\n",
    );
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    // Not executable, and not a valid name: both ignored.
    write(&bin, "motion-sdk-quiet", "#!/bin/sh\n");
    let bad = write(&bin, "motion-sdk-Bad", "#!/bin/sh\n");
    std::fs::set_permissions(&bad, std::fs::Permissions::from_mode(0o755)).unwrap();

    let path = std::env::join_paths(std::iter::once(bin.clone()).chain(std::env::split_paths(
        &std::env::var_os("PATH").unwrap_or_default(),
    )))
    .unwrap();
    let with_path = |args: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_motion-sdk"))
            .args(args)
            .current_dir(&dir)
            .env("PATH", &path)
            .output()
            .expect("run motion-sdk")
    };

    let o = with_path(&["hello", "a", "--flag", "b c"]);
    assert_eq!(code(&o), 3, "{}", stderr(&o));
    assert_eq!(stdout(&o), "hello a --flag b c\nbin=set\n");

    let o = with_path(&["plugins", "--json"]);
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    let list: Value = serde_json::from_str(&stdout(&o)).unwrap();
    let names: Vec<&str> = list
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["name"].as_str().unwrap())
        .collect();
    assert!(names.contains(&"hello"), "{names:?}");
    assert!(
        !names.contains(&"quiet") && !names.contains(&"Bad"),
        "{names:?}"
    );
    let hello = list
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["name"] == "hello")
        .unwrap();
    assert_eq!(hello["path"], script.to_str().unwrap());

    let o = with_path(&["plugins"]);
    assert!(stdout(&o).contains("hello\t"), "{}", stdout(&o));

    let o = with_path(&["quiet"]);
    assert_eq!(code(&o), 2);
    assert!(
        stderr(&o).contains("unknown command or plugin \"quiet\""),
        "{}",
        stderr(&o)
    );
    assert!(stderr(&o).contains("hello"), "{}", stderr(&o));
}

const FROZEN_FILM: &str = r##"{
  "version": "0.1",
  "canvas": { "width": 64, "height": 36, "fps": 10 },
  "timeline": { "duration": 4 },
  "nodes": {
    "ground": { "mesh": { "geometry": { "box": { "size": [20, 0.1, 20] } } } },
    "moss__a_1": { "mesh": { "geometry": { "box": {} } } },
    "moss__a_2": { "mesh": { "geometry": { "box": {} } } }
  },
  "shots": [
    { "duration": 2, "camera": { "position": [0, 1, 5], "target": [0, 0.5, 0] },
      "nodes": ["ground", "moss__a_1"], "remap": { "freeze": 0.5 } },
    { "duration": 2, "camera": { "position": [0.5, 1, 4], "target": [0, 0.5, 0] },
      "nodes": ["ground", "moss__a_2"] }
  ]
}"##;

#[test]
fn film_lint_reports_editing_mistakes() {
    let dir = scratch("film-lint");
    write(&dir, "film.json", FROZEN_FILM);
    let o = cli(&dir, &["film", "lint", "film.json"]);
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    assert!(
        stdout(&o).contains("warning[freeze_frame] shot 0"),
        "{}",
        stdout(&o)
    );
    let o = cli(&dir, &["film", "lint", "film.json", "--deny"]);
    assert_eq!(code(&o), 1);
    let o = cli(&dir, &["film", "lint", "film.json", "--json"]);
    let v: Value = serde_json::from_str(&stdout(&o)).unwrap();
    assert_eq!(v["shots"].as_array().unwrap().len(), 2);
    assert!(v["issues"]
        .as_array()
        .unwrap()
        .iter()
        .any(|i| i["code"] == "freeze_frame"));
    if gpu() {
        let o = cli(
            &dir,
            &[
                "film",
                "lint",
                "film.json",
                "--render",
                "--width",
                "64",
                "--json",
            ],
        );
        assert_eq!(code(&o), 0, "{}", stderr(&o));
        let v: Value = serde_json::from_str(&stdout(&o)).unwrap();
        assert!(v["shots"][0]["render"]["frames"].as_u64().unwrap() >= 2);
    }
}

/// A rain close-up on asphalt under a street lamp; `{finish}` and
/// `{surfaces}` are replaced.
const WET_STREET: &str = r##"{
  "canvas": { "width": 1280, "height": 720 },
  "environment": { "background": { "solid": "#0b0e18" }, "reflections": "sky",
                   "sky": { "zenith": "#0b1020", "horizon": "#2a3248", "ground": "#0a0a0c" } },
  "lighting": { "lights": { "moon": { "directional": { "color": "#b8c8ff", "intensity": 1.4,
                "direction": [-0.4, -1, -0.6], "cast_shadows": true } } } },
  "materials": { "road": { "finish": { "asphalt": {finish} } },
                 "pole": { "color": "#2a2a2e", "metalness": 0.6, "roughness": 0.5 } },
  "nodes": {
    "road": { "mesh": { "geometry": { "box": { "size": [20, 0.1, 20] } }, "material": "road" },
              "transform": { "position": [0, -0.05, 0] } },
    "lamp": { "transform": { "position": [1.2, 3, -1] }, "practical": { "lamp": {} },
              "mesh": { "geometry": { "cylinder": { "radius": 0.05, "height": 0.2 } }, "material": "pole" } },
    "rain": { "weather": { "rain": { "wet": 0.8, "wet_surfaces": "{surfaces}" } } }
  },
  "timeline": { "duration": 2 },
  "shots": [{ "duration": 2,
    "camera": { "position": [0, 0.6, 3], "target": [0, 0.05, 0], "focal_length": 35 },
    "to": { "position": [0.3, 0.6, 2.8], "target": [0, 0.05, 0], "focal_length": 35 } }]
}"##;

#[test]
fn wet_asphalt_does_not_sparkle() {
    if !gpu() {
        return;
    }
    let dir = scratch("wet-street");
    for (finish, surfaces) in [(r#"{"puddles": 0.35}"#, "up"), ("{}", "all")] {
        let scene = WET_STREET
            .replace("{finish}", finish)
            .replace("{surfaces}", surfaces);
        write(&dir, "street.json", &scene);
        let o = cli(
            &dir,
            &[
                "film",
                "lint",
                "street.json",
                "--render",
                "--width",
                "640",
                "--json",
            ],
        );
        let v: Value = serde_json::from_str(&stdout(&o)).expect("lint json");
        let specks = v["shots"][0]["render"]["sparkles"].as_f64().unwrap();
        assert!(
            specks < 10.0,
            "{surfaces}: {specks} bright specks per frame on wet asphalt"
        );
    }
}

// ---- studio and glb ---------------------------------------------------------

#[test]
fn studio_writes_a_sheet_on_any_machine() {
    let dir = scratch("studio");
    write(&dir, "tiny.json", TINY);
    // No GPU needed: --cpu, and the default falls back without one.
    let o = cli(
        &dir,
        &[
            "studio",
            "tiny.json",
            "--cpu",
            "--width",
            "96",
            "--height",
            "64",
            "--json",
        ],
    );
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    let s: Value = serde_json::from_str(&stdout(&o)).unwrap();
    assert_eq!(s["strategy"], "cpu");
    assert_eq!(s["triangles"], 12);
    assert_eq!(png_size(&dir.join("tiny-studio.png")), (96, 64));

    if gpu() {
        let o = cli(
            &dir,
            &[
                "studio",
                "tiny.json",
                "-o",
                "sheet.png",
                "--width",
                "128",
                "--height",
                "128",
                "--bench",
                "2",
                "--compare",
                "--json",
            ],
        );
        assert_eq!(code(&o), 0, "{}", stderr(&o));
        let s: Value = serde_json::from_str(&stdout(&o)).unwrap();
        assert_eq!(s["strategy"], "single");
        for k in ["gpu_single_pass", "gpu_four_passes", "cpu_fallback"] {
            assert!(
                s["bench"]["sheet"][k]["median_ms"].as_f64().unwrap() > 0.0,
                "{k}"
            );
        }
        assert_eq!(png_size(&dir.join("sheet.png")), (128, 128));
    }
}

#[test]
fn studio_flags_are_checked() {
    let dir = scratch("studio-flags");
    write(&dir, "tiny.json", TINY);
    assert_eq!(
        code(&cli(&dir, &["studio", "tiny.json", "--compare"])),
        2,
        "--compare needs --bench"
    );
    assert_eq!(
        code(&cli(&dir, &["studio", "tiny.json", "--strategy", "many"])),
        2
    );
    let o = cli(&dir, &["studio", "tiny.json", "--cpu", "--width", "4"]);
    assert_eq!(code(&o), 1);
    assert!(stderr(&o).contains("16 to 8192"), "{}", stderr(&o));
}

#[test]
fn glb_writes_the_scene_at_a_time() {
    let dir = scratch("glb");
    write(&dir, "tiny.json", TINY);
    let o = cli(
        &dir,
        &["glb", "tiny.json", "-t", "0.25", "--bench", "3", "--json"],
    );
    assert_eq!(code(&o), 0, "{}", stderr(&o));
    let s: Value = serde_json::from_str(&stdout(&o)).unwrap();
    assert_eq!(s["nodes"], 1);
    assert_eq!(s["triangles_written"], 12);
    assert!(s["bench"]["mb_per_s"].as_f64().unwrap() > 0.0);
    let b = std::fs::read(dir.join("tiny.glb")).unwrap();
    assert_eq!(&b[..4], b"glTF");
    assert_eq!(
        u32::from_le_bytes(b[8..12].try_into().unwrap()) as usize,
        b.len()
    );

    let o = cli(&dir, &["glb", "missing.json"]);
    assert_eq!(code(&o), 1);
}
