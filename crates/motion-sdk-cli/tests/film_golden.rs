//! Film regression: `motion-sdk film lint --render` on every example film
//! (`examples/film-*.json`), compared with the committed result in
//! `tests/films/<name>.json`. Fails when a shot shows more void, more
//! sparkles, more occlusion, a changed mean or contrast, or a lint issue
//! the baseline doesn't have. `UPDATE_GOLDEN=1` rewrites the baselines
//! (look at the frames first: `film lint --render --frames <dir>`).
//!
//! Site-absolute sources (`"/showcase/fox/body.glb"`) are URLs on the
//! website, so they are read from `apps/docs/public` as the demo renders
//! do; a model or texture that still fails to load fails the test.
//!
//! Skips without a GPU adapter unless `MOTION_SDK_REQUIRE_GPU` is set.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::Value;

const WIDTH: &str = "240";
const FPS: &str = "1";

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn films() -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = std::fs::read_dir(root().join("examples"))
        .unwrap()
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            let name = p.file_name().unwrap().to_string_lossy();
            name.starts_with("film-") && name.ends_with(".json") && !name.contains(".hq.")
        })
        .collect();
    out.sort();
    out
}

/// Points every site-absolute `src` at its file in `public`. Returns
/// whether anything changed.
fn resolve_site_paths(v: &mut Value, public: &Path) -> bool {
    match v {
        Value::Object(map) => {
            let mut changed = false;
            for (key, x) in map.iter_mut() {
                match x {
                    Value::String(s)
                        if key == "src" && s.starts_with('/') && !s.starts_with("//") =>
                    {
                        *s = public.join(&s[1..]).to_string_lossy().into_owned();
                        changed = true;
                    }
                    _ => changed |= resolve_site_paths(x, public),
                }
            }
            changed
        }
        Value::Array(items) => items
            .iter_mut()
            .fold(false, |c, x| resolve_site_paths(x, public) | c),
        _ => false,
    }
}

/// The scene file to lint: the film itself, or a copy with its site paths
/// resolved (relative paths would break in the copy, so they must not mix).
fn lintable(film: &Path) -> PathBuf {
    let mut scene: Value = serde_json::from_str(&std::fs::read_to_string(film).unwrap()).unwrap();
    if !resolve_site_paths(&mut scene, &root().join("apps/docs/public")) {
        return film.to_path_buf();
    }
    let copy = Path::new(env!("CARGO_TARGET_TMPDIR")).join(film.file_name().unwrap());
    std::fs::write(&copy, serde_json::to_string(&scene).unwrap()).unwrap();
    copy
}

/// The lint result, and the models and textures it could not draw.
fn lint(scene: &Path) -> Result<(Value, Vec<String>), String> {
    let o = Command::new(env!("CARGO_BIN_EXE_motion-sdk"))
        .args(["film", "lint"])
        .arg(scene)
        .args(["--render", "--json", "--width", WIDTH, "--fps", FPS])
        .output()
        .expect("run motion-sdk");
    let out = String::from_utf8_lossy(&o.stdout);
    let err = String::from_utf8_lossy(&o.stderr);
    let v = serde_json::from_str(&out).map_err(|_| err.clone().into_owned())?;
    let missing = err
        .lines()
        .filter(|l| l.ends_with("(not drawn)"))
        .map(str::to_owned)
        .collect();
    Ok((v, missing))
}

fn f(v: &Value, key: &str) -> f64 {
    v.get(key).and_then(Value::as_f64).unwrap_or(0.0)
}

fn issues(v: &Value) -> BTreeSet<String> {
    v["issues"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|i| {
            let shot = i.get("shot").and_then(Value::as_u64);
            match shot {
                Some(k) => format!("{} (shot {k})", i["code"].as_str().unwrap_or("")),
                None => format!(
                    "{} at {}",
                    i["code"].as_str().unwrap_or(""),
                    i["path"].as_str().unwrap_or("")
                ),
            }
        })
        .collect()
}

/// Regressions of `now` against `base`, one line each.
fn compare(base: &Value, now: &Value) -> Vec<String> {
    let mut out = Vec::new();
    let (bs, ns) = (base["shots"].as_array(), now["shots"].as_array());
    let (Some(bs), Some(ns)) = (bs, ns) else {
        return vec!["no shots".into()];
    };
    if bs.len() != ns.len() {
        out.push(format!("{} shots, baseline has {}", ns.len(), bs.len()));
        return out;
    }
    for (k, (b, n)) in bs.iter().zip(ns).enumerate() {
        let (br, nr) = (&b["render"], &n["render"]);
        let mut check = |what: &str, worse: bool, was: f64, is: f64| {
            if worse {
                out.push(format!("shot {k}: {what} {was:.3} -> {is:.3}"));
            }
        };
        let (bv, nv) = (f(b, "void"), f(n, "void"));
        check("static void", nv > bv + 0.02, bv, nv);
        let (bv, nv) = (f(br, "void"), f(nr, "void"));
        check("void", nv > bv + 0.02, bv, nv);
        let (bv, nv) = (f(br, "sparkles"), f(nr, "sparkles"));
        check("sparkles", nv > (bv * 1.5).max(bv + 3.0), bv, nv);
        for key in ["mean", "contrast"] {
            let (bv, nv) = (f(br, key), f(nr, key));
            check(key, (nv - bv).abs() > 0.04, bv, nv);
        }
        if let Some(occ) = nr["occluded"].as_object() {
            for (id, v) in occ {
                let (bv, nv) = (f(&br["occluded"], id), v.as_f64().unwrap_or(0.0));
                check(&format!("{id} hidden"), nv > bv + 0.15, bv, nv);
            }
        }
    }
    let known = issues(base);
    for i in issues(now).difference(&known) {
        out.push(format!("new issue: {i}"));
    }
    out
}

#[test]
fn example_films_hold_their_baselines() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/films");
    let update = std::env::var_os("UPDATE_GOLDEN").is_some();
    let mut failures = Vec::new();
    for film in films() {
        let name = film.file_stem().unwrap().to_string_lossy().into_owned();
        let now = match lint(&lintable(&film)) {
            Ok((v, missing)) => {
                for m in missing {
                    failures.push(format!("{name}: {m}"));
                }
                v
            }
            Err(e) => {
                assert!(
                    std::env::var_os("MOTION_SDK_REQUIRE_GPU").is_none(),
                    "{name}: film lint --render failed with MOTION_SDK_REQUIRE_GPU set: {e}"
                );
                eprintln!("skipping film regression: {e}");
                return;
            }
        };
        let path = dir.join(format!("{name}.json"));
        if update {
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(&path, serde_json::to_string_pretty(&now).unwrap() + "\n").unwrap();
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else {
            failures.push(format!(
                "{name}: no baseline at {} (UPDATE_GOLDEN=1)",
                path.display()
            ));
            continue;
        };
        let base: Value = serde_json::from_str(&text).unwrap();
        for line in compare(&base, &now) {
            failures.push(format!("{name}: {line}"));
        }
        let gone: Vec<_> = issues(&base).difference(&issues(&now)).cloned().collect();
        if !gone.is_empty() {
            eprintln!("{name}: fixed since the baseline (UPDATE_GOLDEN=1 to record): {gone:?}");
        }
    }
    assert!(
        failures.is_empty(),
        "film regressions (UPDATE_GOLDEN=1 after checking the frames):\n{}",
        failures.join("\n")
    );
}

#[test]
fn site_paths_resolve_into_public() {
    let mut v = serde_json::json!({
        "textures": {"a": {"src": "/tex/a.jpg"}, "b": {"src": "radial-gradient(#000, #fff)"}},
        "nodes": [{"model": {"src": "//cdn.example/m.glb"}}, {"model": {"src": "m.glb"}}]
    });
    assert!(resolve_site_paths(&mut v, Path::new("/pub")));
    assert_eq!(v["textures"]["a"]["src"], "/pub/tex/a.jpg");
    assert_eq!(v["textures"]["b"]["src"], "radial-gradient(#000, #fff)");
    assert_eq!(v["nodes"][0]["model"]["src"], "//cdn.example/m.glb");
    assert_eq!(v["nodes"][1]["model"]["src"], "m.glb");
    assert!(!resolve_site_paths(&mut v["nodes"], Path::new("/pub")));
}

#[test]
fn regressions_are_reported() {
    let base = serde_json::json!({
        "shots": [{"void": 0.0, "render": {"void": 0.0, "sparkles": 2.0, "mean": 0.3, "contrast": 0.1, "occluded": {"a": 0.1}}}],
        "issues": [{"code": "freeze_frame", "shot": 0, "path": "/shots/0/remap/freeze"}]
    });
    assert!(compare(&base, &base).is_empty());
    let worse = serde_json::json!({
        "shots": [{"void": 0.1, "render": {"void": 0.2, "sparkles": 9.0, "mean": 0.4, "contrast": 0.1, "occluded": {"a": 0.6}}}],
        "issues": [{"code": "glide", "shot": 0, "path": "/shots/0"}]
    });
    let got = compare(&base, &worse).join("\n");
    for want in [
        "static void",
        "shot 0: void",
        "sparkles",
        "mean",
        "a hidden",
        "new issue: glide (shot 0)",
    ] {
        assert!(got.contains(want), "{want} in {got}");
    }
}
