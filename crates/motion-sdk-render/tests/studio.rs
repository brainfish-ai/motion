//! Studio 4-view sheet on the GPU: the single pass draws what four
//! separate passes draw, the software fallback agrees with it, and the
//! sheet holds its golden image (`UPDATE_GOLDEN=1` to regenerate).

mod common;

use std::path::Path;

use motion_sdk_render::studio::{self, SceneMeshes, Strategy, StudioOptions, StudioRenderer};
use motion_sdk_render::Image;

const SCENE: &str = r##"{
  "materials": {"red": {"color": "#d83a2e"}, "teal": {"color": "#2a9d8f", "metalness": 0.6}},
  "nodes": {
    "floor": {"mesh": {"geometry": {"plane": {"size": [6, 6]}}}, "transform": {"rotation": [-90, 0, 0]}},
    "box": {"mesh": {"geometry": {"box": {}}, "material": "red"}, "transform": {"position": [-1, 0.5, 0], "rotation": [0, 30, 0]}},
    "ball": {"mesh": {"geometry": {"sphere": {"radius": 0.6}}, "material": "teal"}, "transform": {"position": [1, 0.6, 0.3]}},
    "ring": {"mesh": {"geometry": {"torus": {}}}, "transform": {"position": [0, 1.6, -0.6], "rotation": [90, 0, 0], "scale": [0.6, 0.6, 0.6]}},
    "posts": {"mesh": {"geometry": {"cylinder": {}}, "instances": {"grid": {"count": [3, 1, 1], "spacing": [1.5, 1, 1]}}}, "transform": {"position": [0, 0.5, -1.8], "scale": [0.2, 1, 0.2]}}
  }
}"##;

fn setup(msaa: u32) -> Option<(StudioRenderer, SceneMeshes)> {
    let gpu = common::gpu()?;
    let scene = serde_json::from_str(SCENE).unwrap();
    let meshes = SceneMeshes::collect(&scene, 0.0, None);
    assert!(meshes.warnings.is_empty(), "{:?}", meshes.warnings);
    let mut r = StudioRenderer::new(gpu, msaa);
    r.upload(&meshes);
    Some((r, meshes))
}

fn opts(size: u32) -> StudioOptions {
    StudioOptions {
        width: size,
        height: size,
        ..Default::default()
    }
}

#[test]
fn single_pass_draws_what_separate_passes_draw() {
    let Some((mut r, meshes)) = setup(4) else {
        return;
    };
    let o = opts(256);
    let views = studio::views(&meshes, &o);
    let single = r.render(&views, &o, Strategy::SinglePass).unwrap();
    let separate = r.render(&views, &o, Strategy::SeparatePasses).unwrap();
    let d = single.diff(&separate).unwrap();
    assert!(d.mean < 0.05 && d.max <= 2, "{d:?}");
    // Every quadrant shows the subject, not just backdrop.
    for q in o.quadrants() {
        let [r, g, b, _] = single.pixel(q.x + q.w / 2, q.y + q.h / 2);
        assert!(u32::from(r) + u32::from(g) + u32::from(b) > 120, "{q:?}");
    }
}

#[test]
fn software_fallback_matches_the_gpu() {
    let Some((mut r, meshes)) = setup(1) else {
        return;
    };
    let o = StudioOptions {
        width: 320,
        height: 240,
        ..Default::default()
    };
    let views = studio::views(&meshes, &o);
    let gpu = r.render(&views, &o, Strategy::SinglePass).unwrap();
    let cpu = studio::cpu::render(&meshes, &views, &o);
    let d = gpu.diff(&cpu).unwrap();
    assert!(d.mean < 1.0 && d.outliers < 0.01, "{d:?}");
}

#[test]
fn sheet_matches_golden() {
    let Some((mut r, meshes)) = setup(4) else {
        return;
    };
    let o = opts(256);
    let actual = r
        .render(&studio::views(&meshes, &o), &o, Strategy::SinglePass)
        .unwrap();
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/golden/studio-sheet.png");
    if std::env::var_os("UPDATE_GOLDEN").is_some() || !path.exists() {
        actual.save_png(&path).unwrap();
        eprintln!("wrote {}", path.display());
        return;
    }
    let d = actual.diff(&Image::load_png(&path).unwrap()).unwrap();
    assert!(d.mean < 1.5 && d.outliers < 0.005, "{d:?}");
}
