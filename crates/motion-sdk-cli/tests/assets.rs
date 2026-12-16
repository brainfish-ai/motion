//! `motion-sdk assets ...` and scenes that place library assets.

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("motion-sdk-assets-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Outside the repo the CLI fetches library textures into its cache; seed a
/// scratch cache from the repo's files (named by sha256, as a download
/// would be) so the tests need no network.
fn texture_cache(dir: &Path) -> PathBuf {
    let cache = dir.join("cache");
    std::fs::create_dir_all(&cache).unwrap();
    let materials = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../assets/library/materials");
    for e in std::fs::read_dir(&materials).unwrap().flatten() {
        let path = e.path();
        if !path.to_string_lossy().ends_with(".asset.json") {
            continue;
        }
        let m: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        for f in m["source"]["textures"]["files"]
            .as_object()
            .into_iter()
            .flatten()
            .map(|(_, f)| f)
        {
            let file = f["file"].as_str().unwrap();
            let ext = file.rsplit_once('.').unwrap().1;
            let sha = f["sha256"].as_str().unwrap();
            std::fs::copy(materials.join(file), cache.join(format!("{sha}.{ext}"))).unwrap();
        }
    }
    cache
}

fn cli(dir: &Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_motion-sdk"))
        .args(args)
        .current_dir(dir)
        .env_remove("MOTION_SDK_LIBRARY")
        .env("MOTION_SDK_CACHE", texture_cache(dir))
        .output()
        .expect("run motion-sdk")
}

fn out(o: &Output) -> String {
    String::from_utf8_lossy(&o.stdout).into_owned() + &String::from_utf8_lossy(&o.stderr)
}

#[test]
fn search_list_and_info_work_outside_the_repo() {
    let dir = scratch("search");
    let o = cli(&dir, &["assets", "search", "street", "lamp"]);
    assert!(o.status.success(), "{}", out(&o));
    assert!(out(&o).starts_with("street/lamp-post"), "{}", out(&o));

    let o = cli(&dir, &["assets", "list", "--category", "characters"]);
    assert!(o.status.success(), "{}", out(&o));
    for id in ["characters/adult-man", "characters/child-girl"] {
        assert!(out(&o).contains(id), "{}", out(&o));
    }

    let o = cli(&dir, &["assets", "info", "street/bench-park"]);
    let text = out(&o);
    assert!(o.status.success(), "{text}");
    for want in [
        "licence MIT OR Apache-2.0",
        "lod 0:",
        "bytes",
        "slots:",
        "pivot",
    ] {
        assert!(text.contains(want), "missing `{want}`:\n{text}");
    }

    let o = cli(&dir, &["assets", "info", "nature/no-such-tree"]);
    assert!(!o.status.success());
}

#[test]
fn validate_resolves_assets_and_suggests_ids() {
    let dir = scratch("validate");
    std::fs::write(
        dir.join("ok.json"),
        r#"{"nodes": {"lamp": {"asset": "street/lamp-post-iron"}, "tree": {"asset": {"id": "nature/tree-oak", "seed": 3}}}}"#,
    )
    .unwrap();
    let o = cli(&dir, &["validate", "ok.json"]);
    assert!(o.status.success(), "{}", out(&o));
    assert!(out(&o).contains("5 from the library"), "{}", out(&o));

    std::fs::write(
        dir.join("typo.json"),
        r#"{"nodes": {"lamp": {"asset": "street/lamp-post-irn"}}}"#,
    )
    .unwrap();
    let o = cli(&dir, &["validate", "typo.json"]);
    assert_eq!(o.status.code(), Some(1));
    let text = out(&o);
    assert!(text.contains("unknown_asset"), "{text}");
    assert!(
        text.contains("\"value\":\"street/lamp-post-iron\""),
        "{text}"
    );
}

#[test]
fn resolve_writes_plain_scene_json_with_exact_bytes() {
    let dir = scratch("resolve");
    std::fs::write(
        dir.join("s.json"),
        r#"{"nodes": {"bench": {"asset": "street/bench-park"}}}"#,
    )
    .unwrap();
    let o = cli(&dir, &["assets", "resolve", "s.json", "-o", "r.json"]);
    let text = out(&o);
    assert!(o.status.success(), "{text}");
    assert!(text.contains("32208 bytes"), "{text}");
    assert!(text.contains("materials/wood-oak"), "{text}");
    assert!(!text.contains("keeps its plain material"), "{text}");
    let r: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(dir.join("r.json")).unwrap()).unwrap();
    assert_eq!(r["nodes"]["bench"]["use"], "asset-street-bench-park");
    assert!(r["nodes"]["bench"].get("asset").is_none());
    assert!(r["materials"]["materials-wood-oak"]["map"].is_object());
}
