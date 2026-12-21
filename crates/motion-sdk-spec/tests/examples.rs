//! The bundled examples must be valid, warning-free, and streamable as small
//! patches where every intermediate scene is renderable. They need the full
//! validator and prefab expansion (the default `authoring` feature).
#![cfg(feature = "authoring")]

use std::path::PathBuf;

use motion_sdk_spec::{validate_str, Mode, PatchOp, Scene, SceneStream};
use serde_json::{json, Map, Value};

const EXAMPLES: [&str; 20] = [
    "viral-x-loop.json",
    "interactive-state-machine.json",
    "slide-hero.json",
    "rig-octopus.json",
    "physics-demolition.json",
    "physics-flood.json",
    "svg-painter.json",
    "rig-walk.json",
    "film-little-star.json",
    "face-singer.json",
    "face-realistic.json",
    "face-realistic-before.json",
    "face-ict.json",
    "film-lantern-heart.json",
    "film-staging.json",
    "night-street.json",
    "day-street.json",
    "bharatanatyam-controlnet-demo.json",
    "kalaripayattu-controlnet-demo.json",
    "studio-product.json",
];

/// Larger scenes (many draws), validated and streamed but not held to the small draw budget.
const LARGE: [&str; 1] = ["city-block.json"];

fn load(name: &str) -> String {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../examples")
        .join(name);
    std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn esc(s: &str) -> String {
    s.replace('~', "~0").replace('/', "~1")
}

#[test]
fn examples_validate_without_issues() {
    for name in EXAMPLES.into_iter().chain(LARGE) {
        let v = validate_str(&load(name), Mode::Final);
        assert!(v.scene.is_some(), "{name} failed to parse:\n{}", v.report);
        assert!(v.report.is_clean(), "{name} has issues:\n{}", v.report);
    }
}

/// Decompose a document into the kind of small patches an agent would
/// stream: id-keyed entries one at a time, big objects field by field, and
/// nodes before the materials they reference (worst case for references).
fn agent_style_patches(doc: &Map<String, Value>) -> Vec<PatchOp> {
    let mut out = Vec::new();
    let mut add = |path: String, value: Value| out.push(PatchOp::Add { path, value });
    let order = [
        "version",
        "meta",
        "seed",
        "canvas",
        "camera",
        "shots",
        "sequences",
        "nodes",
        "prefabs",
        "paths",
        "signals",
        "lighting",
        "environment",
        "post",
        "textures",
        "materials",
        "timeline",
        "audio",
        "clips",
        "state_machines",
        "exports",
    ];
    for key in order {
        let Some(value) = doc.get(key) else { continue };
        match (key, value) {
            ("nodes" | "state_machines", Value::Object(entries)) => {
                for (id, entry) in entries {
                    let base = format!("/{key}/{}", esc(id));
                    let fields = entry.as_object().cloned().unwrap_or_default();
                    // State machines need `initial`; nodes can start empty.
                    let seed = match (key, fields.get("initial")) {
                        ("state_machines", Some(i)) => json!({ "initial": i }),
                        _ => json!({}),
                    };
                    add(base.clone(), seed);
                    for (field, v) in fields {
                        if field != "initial" {
                            add(format!("{base}/{field}"), v);
                        }
                    }
                }
            }
            (
                "materials" | "textures" | "clips" | "exports" | "prefabs" | "paths" | "signals",
                Value::Object(entries),
            ) => {
                for (id, entry) in entries {
                    add(format!("/{key}/{}", esc(id)), entry.clone());
                }
            }
            ("timeline", Value::Object(tl)) => {
                for (field, v) in tl {
                    if field == "tracks" {
                        for (id, track) in v.as_object().into_iter().flatten() {
                            add(format!("/timeline/tracks/{}", esc(id)), track.clone());
                        }
                    } else {
                        add(format!("/timeline/{field}"), v.clone());
                    }
                }
            }
            _ => add(format!("/{key}"), value.clone()),
        }
    }
    out
}

#[test]
fn examples_stream_patch_by_patch_and_stay_renderable() {
    for name in EXAMPLES.into_iter().chain(LARGE) {
        let text = load(name);
        let doc: Value = serde_json::from_str(&text).unwrap();
        let patches = agent_style_patches(doc.as_object().unwrap());
        assert!(
            patches.len() > 15,
            "{name}: expected a realistic number of patches"
        );
        let mut stream = SceneStream::new();
        for (i, op) in patches.iter().enumerate() {
            let applied = stream
                .apply(std::slice::from_ref(op))
                .unwrap_or_else(|r| panic!("{name}: patch {i} {op:?} was rejected:\n{r}"));
            assert_eq!(applied.revision, i as u64 + 1);
            assert!(applied.report.is_ok());
        }
        let expected = Scene::from_json(&text).unwrap();
        assert_eq!(
            stream.scene(),
            &expected,
            "{name}: streamed scene differs from the file"
        );
        assert!(
            stream.finalize().is_clean(),
            "{name}:\n{}",
            stream.finalize()
        );
    }
}

#[test]
fn examples_roundtrip_and_report_stats() {
    for name in EXAMPLES {
        let scene = Scene::from_json(&load(name)).unwrap();
        let again: Scene = serde_json::from_value(serde_json::to_value(&scene).unwrap()).unwrap();
        assert_eq!(scene, again, "{name}");
        // Count what draws: prefabs and SVG drawings expanded.
        let stats = scene.expanded().stats();
        // An SVG drawing is one small draw per filled or stroked part.
        let budget = if name.starts_with("svg-") || name.starts_with("rig-walk") {
            80
        } else if name.starts_with("film-") {
            // A film() document keeps every take of every shot; hidden takes
            // are scaled to zero, so one shot draws a fraction of this.
            200
        } else {
            20
        };
        assert!(
            stats.estimated_draw_calls >= 1 && stats.estimated_draw_calls < budget,
            "{name}: {stats:?}"
        );
    }
}

#[test]
fn city_block_is_written_with_authoring_features() {
    let scene = Scene::from_json(&load("city-block.json")).unwrap();
    // Hand-written: a handful of prefab placements, no keyframes.
    assert!(scene.nodes.len() < 20 && scene.prefabs.len() >= 5);
    assert!(scene.timeline.tracks.is_empty());
    let ex = scene.expanded();
    assert!(ex.nodes.len() > 150, "{} nodes", ex.nodes.len());
    assert!(ex.nodes.values().filter(|n| n.follow.is_some()).count() >= 12);
    assert!(ex.nodes.values().filter(|n| n.show_when.is_some()).count() == 12);
    // Five shots with hard cuts, on frames 65, 129, 216, 269 and 320.
    let fps = f64::from(scene.canvas.fps);
    let mut t = 0.0;
    let cuts: Vec<i64> = scene
        .shots
        .iter()
        .map(|s| {
            t += s.duration;
            (t * fps).round() as i64
        })
        .collect();
    assert_eq!(cuts, [65, 129, 216, 269, 320]);
}

#[test]
fn viral_loop_has_every_x_aspect_ratio() {
    let scene = Scene::from_json(&load("viral-x-loop.json")).unwrap();
    let mut ratios: Vec<(u32, u32)> = scene
        .exports
        .values()
        .map(|e| e.resolve(&scene.canvas, scene.timeline.duration))
        .filter(|r| r.format == motion_sdk_spec::ExportFormat::Mp4)
        .map(|r| (r.width, r.height))
        .collect();
    ratios.sort();
    ratios.dedup();
    assert_eq!(ratios, vec![(1080, 1080), (1080, 1920), (1920, 1080)]);
    for p in ["tiktok", "instagram_reel", "linkedin"] {
        assert!(
            scene
                .exports
                .values()
                .any(|e| e.preset.map(|x| x.name()) == Some(p)),
            "{p} export"
        );
    }
    assert!(scene.stats().mesh_instances >= 25);
}

#[test]
fn interactive_example_reacts_to_events() {
    use motion_sdk_spec::InputEvent;
    let scene = Scene::from_json(&load("interactive-state-machine.json")).unwrap();
    let sm = &scene.state_machines["cta"];
    let mut state = sm.initial.as_str();
    for event in [
        InputEvent::HoverEnter("orb"),
        InputEvent::Click("orb"),
        InputEvent::ClipEnd,
        InputEvent::HoverLeave("orb"),
    ] {
        state = sm
            .next(state, &event)
            .map(|t| t.to.as_str())
            .unwrap_or(state);
    }
    assert_eq!(state, "idle");
}
