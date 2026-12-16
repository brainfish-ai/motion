//! The committed library is valid, deterministic and grounded.
//!
//! `schema/asset.schema.json` and `schema/asset-index.schema.json` are
//! generated from the manifest types. Regenerate with
//! `UPDATE_SCHEMA=1 cargo test -p motion-sdk-assets --test library`.

use std::collections::BTreeMap;
use std::path::PathBuf;

use motion_sdk_assets::build::generate;
use motion_sdk_assets::check::{check, CheckOptions};
use motion_sdk_assets::manifest::{schemas, Pivot};
use motion_sdk_assets::{resolve, Kind, Library, ResolveOptions, Source};
use serde_json::{json, Value};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn library() -> Library {
    Library::from_dir(&root().join("assets/library")).unwrap()
}

#[test]
fn schema_files_are_up_to_date() {
    let dir = root().join("schema");
    let update = std::env::var_os("UPDATE_SCHEMA").is_some();
    for (name, schema) in schemas() {
        let path = dir.join(name);
        let text = serde_json::to_string_pretty(&schema).unwrap() + "\n";
        if update {
            std::fs::write(&path, &text).unwrap();
        } else {
            let committed = std::fs::read_to_string(&path).unwrap_or_default();
            assert!(
                committed == text,
                "{name} is stale; run `UPDATE_SCHEMA=1 cargo test -p motion-sdk-assets --test library`"
            );
        }
    }
}

#[test]
fn library_checks_clean() {
    let problems = check(
        &root().join("assets/library"),
        &CheckOptions {
            fetch: false,
            cache: None,
        },
    );
    let text: Vec<String> = problems.iter().map(|p| p.to_string()).collect();
    assert!(problems.is_empty(), "{}", text.join("\n"));
}

#[test]
fn the_library_covers_every_brief() {
    let lib = library();
    assert!(lib.assets.len() >= 60, "{} assets", lib.assets.len());
    for words in [
        "lamp post",
        "bench",
        "bin",
        "hydrant",
        "sign",
        "bicycle",
        "car",
        "awning",
        "puddle",
        "kerb",
        "facade",
        "door",
        "window",
        "roof",
        "bridge",
        "fence",
        "stairs",
        "tree",
        "bush",
        "grass",
        "rock",
        "flowers",
        "terrain",
        "chair",
        "table",
        "bed",
        "shelves",
        "lamp",
        "cup",
        "book",
        "adult",
        "child",
        "day",
        "dusk",
        "night",
        "overcast",
        "lantern",
        "candle",
        "rain",
        "snow",
    ] {
        assert!(!lib.search(words, None).is_empty(), "nothing for `{words}`");
    }
}

#[test]
fn generators_are_deterministic_and_reseedable() {
    let lib = library();
    let none = BTreeMap::new();
    for id in [
        "nature/tree-oak",
        "street/bench-park",
        "characters/adult-man",
    ] {
        let m = lib.get(id).unwrap();
        let a = generate(m, None, &none, 0).unwrap().glb.unwrap();
        let b = generate(m, None, &none, 0).unwrap().glb.unwrap();
        assert!(a == b, "{id} is not deterministic");
        let built = m.build.as_ref().unwrap();
        assert_eq!(
            motion_sdk_assets::sha256::hex(&a),
            built.sha256,
            "{id}: committed hash"
        );
    }
    let oak = lib.get("nature/tree-oak").unwrap();
    let a = generate(oak, Some(1), &none, 0).unwrap().glb.unwrap();
    let b = generate(oak, Some(2), &none, 0).unwrap().glb.unwrap();
    assert!(a != b, "a new seed gives a new tree");
}

#[test]
fn models_stand_on_the_ground_at_real_size() {
    for m in &library().assets {
        let b = m.build.as_ref().unwrap();
        if b.pivot != Pivot::GroundCenter {
            continue;
        }
        let bounds = b.bounds.as_ref().unwrap();
        assert!(
            bounds.min[1].abs() < 1e-3,
            "{}: lowest point {}",
            m.id,
            bounds.min[1]
        );
        let cx = (bounds.min[0] + bounds.max[0]) * 0.5;
        assert!(cx.abs() < 1e-2, "{}: footprint centre x {cx}", m.id);
        let size = b.size.unwrap();
        assert!(
            size.iter().all(|s| *s > 0.0 && *s < 200.0),
            "{}: size {size:?}",
            m.id
        );
    }
    let lib = library();
    let height = |id: &str| lib.get(id).unwrap().build.as_ref().unwrap().size.unwrap()[1];
    assert!(height("characters/adult-man") > height("characters/child-boy"));
    assert!(height("street/lamp-post-iron") > height("characters/adult-man"));
    assert!(height("interior/teacup") < height("interior/chair-wooden"));
}

#[test]
fn every_procedural_asset_resolves_into_one_clean_scene() {
    let lib = library();
    let mut nodes = serde_json::Map::new();
    for (i, m) in lib.assets.iter().enumerate() {
        // One weather per scene: each preset wets every material again.
        let weather = m.build.as_ref().is_some_and(|b| b.weather.is_some());
        if !matches!(m.source, Source::Procedural { .. }) || m.kind == Kind::Environment || weather
        {
            continue;
        }
        nodes.insert(
            format!("n{i}"),
            json!({
                "asset": { "id": m.id, "lights": false },
                "transform": { "position": [i as f64 * 3.0, 0, 0] }
            }),
        );
    }
    let mut scene = json!({ "nodes": nodes });
    let r = resolve(&mut scene, &lib, &ResolveOptions::default());
    assert!(r.issues.is_empty(), "{:?}", r.issues);
    let v = motion_sdk_spec::validate_value(&scene, motion_sdk_spec::Mode::Final);
    assert!(v.report.is_clean(), "{}", v.report);
    let mut has_asset = false;
    walk(&scene, &mut |v| has_asset |= v.get("asset").is_some());
    assert!(!has_asset, "no `asset` field survives resolution");
}

#[test]
fn skies_set_the_environment_and_lights() {
    let lib = library();
    let mut scene = json!({ "nodes": { "sky": { "asset": "skies/night" } } });
    let r = resolve(&mut scene, &lib, &ResolveOptions::default());
    assert!(r.issues.is_empty(), "{:?}", r.issues);
    assert!(scene["environment"]["background"]["sky"].is_object());
    assert!(!scene["lighting"]["lights"].as_object().unwrap().is_empty());
}

#[test]
fn effects_set_weather_on_their_node() {
    let lib = library();
    let mut scene = json!({
        "nodes": {
            "rain": { "asset": "fx/rain" },
            "bench": { "asset": "street/bench-park" }
        }
    });
    let r = resolve(&mut scene, &lib, &ResolveOptions::default());
    assert!(r.issues.is_empty(), "{:?}", r.issues);
    assert!(
        scene["nodes"]["rain"]["weather"]["rain"].is_object(),
        "{scene}"
    );
    let v = motion_sdk_spec::validate_value(&scene, motion_sdk_spec::Mode::Final);
    assert!(v.report.is_clean(), "{}", v.report);
}

fn walk(v: &Value, f: &mut dyn FnMut(&Value)) {
    f(v);
    match v {
        Value::Object(o) => o.values().for_each(|c| walk(c, f)),
        Value::Array(a) => a.iter().for_each(|c| walk(c, f)),
        _ => {}
    }
}
