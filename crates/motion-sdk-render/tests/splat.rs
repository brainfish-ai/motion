//! Gaussian splats (`splats` on nodes): procedural shapes, loaded files,
//! solid and soft draws, depth and ordering.
#![cfg(feature = "splat")]

mod common;

use std::path::Path;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const W: u32 = 96;
const H: u32 = 64;

fn scene(v: Value) -> Scene {
    serde_json::from_value(v).unwrap()
}

fn render(v: Value) -> Option<Image> {
    let scene = scene(v);
    let mut r = common::renderer(&scene)?;
    Some(r.render(0.0, RenderOptions::new(W, H)).unwrap())
}

fn base(nodes: Value) -> Value {
    json!({
        "camera": {"position": [0, 0, 6], "target": [0, 0, 0], "fov": 40},
        "post": {"bloom": 0, "vignette": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": null},
        "nodes": nodes
    })
}

fn ball(falloff: f32, color: &str) -> Value {
    json!({"splats": {
        "falloff": falloff, "spacing": 0.08,
        "shapes": [{"shape": {"sphere": {"radius": 1.5}}, "color": color}]
    }})
}

fn centre(img: &Image) -> [u8; 4] {
    img.pixel(W / 2, H / 2)
}

#[test]
fn a_splat_ball_draws_in_its_colour_and_leaves_the_corners() {
    for falloff in [0.0, 1.0] {
        let Some(img) = render(base(json!({"b": ball(falloff, "#ff2010")}))) else {
            return;
        };
        let c = centre(&img);
        assert!(
            c[0] > 150 && c[1] < 60 && c[2] < 60,
            "falloff {falloff}: {c:?}"
        );
        let corner = img.pixel(1, 1);
        assert!(
            corner[0] < 4 && corner[1] < 4,
            "falloff {falloff}: {corner:?}"
        );
    }
}

#[test]
fn baked_light_shades_the_ball() {
    let mut b = ball(0.0, "#ffffff");
    b["splats"]["light"] = json!({
        "sun_direction": [-1, 0, 0.3], "sun_intensity": 1.0,
        "sky": "#202020", "ground": "#202020", "shadows": false
    });
    let Some(img) = render(base(json!({"b": b}))) else {
        return;
    };
    // The sun is on the left: the left of the ball is lit, the right is not.
    let l = img.pixel(W / 2 - 14, H / 2)[0];
    let r = img.pixel(W / 2 + 14, H / 2)[0];
    assert!(l > r + 40, "{l} vs {r}");
}

fn wall(z: f32, color: &str) -> Value {
    json!({"shape": {"box": {"size": [4, 4, 0.1]}}, "position": [0, 0, z], "color": color})
}

#[test]
fn nearer_soft_splats_cover_farther_ones_from_either_side() {
    for (cam_z, want_red) in [(6.0, true), (-6.0, false)] {
        let mut v = base(json!({"s": {"splats": {"falloff": 1.0, "spacing": 0.05,
            "shapes": [wall(1.0, "#ff0000"), wall(-1.0, "#0000ff")]}}}));
        v["camera"]["position"] = json!([0, 0, cam_z]);
        let Some(img) = render(v) else {
            return;
        };
        let c = centre(&img);
        let (near, far) = if want_red { (c[0], c[2]) } else { (c[2], c[0]) };
        assert!(near > 150 && far < 50, "{c:?} (camera at {cam_z})");
    }
}

#[test]
fn separate_soft_clouds_are_ordered_by_depth_too() {
    for (red_z, want_red) in [(1.0, true), (-1.0, false)] {
        let cloud = |z: f32, color: &str| json!({"splats": {"falloff": 1.0, "spacing": 0.05, "shapes": [wall(z, color)]}});
        let Some(img) = render(base(json!({
            "red": cloud(red_z, "#ff0000"),
            "blue": cloud(-red_z, "#0000ff"),
        }))) else {
            return;
        };
        let c = centre(&img);
        let (near, far) = if want_red { (c[0], c[2]) } else { (c[2], c[0]) };
        assert!(near > 150 && far < 50, "{c:?} (red at {red_z})");
    }
}

#[test]
fn solid_splats_write_depth_so_meshes_in_front_hide_them() {
    let Some(img) = render(
        base(json!({
            "b": ball(0.0, "#ff0000"),
            "front": {"transform": {"position": [0, 0, 2]},
                "mesh": {"geometry": {"sphere": {"radius": 0.8}}, "material": "g"}}
        }))
        .tap(|v| {
            v["materials"] = json!({"g": {"color": "#00ff00", "emissive": "#00ff00"}});
        }),
    ) else {
        return;
    };
    let c = centre(&img);
    assert!(c[1] > c[0] + 80, "mesh should be in front: {c:?}");
}

trait Tap: Sized {
    fn tap(self, f: impl FnOnce(&mut Self)) -> Self;
}
impl Tap for Value {
    fn tap(mut self, f: impl FnOnce(&mut Self)) -> Self {
        f(&mut self);
        self
    }
}

/// One `.splat` record: position, scale, rgba, rotation (identity).
fn record(pos: [f32; 3], scale: f32, rgba: [u8; 4]) -> Vec<u8> {
    let mut b = Vec::new();
    for v in pos.iter().copied().chain([scale; 3]) {
        b.extend(v.to_le_bytes());
    }
    b.extend(rgba);
    b.extend([255u8, 128, 128, 128]);
    b
}

#[test]
fn splat_files_load_after_the_scene_asks_for_them() {
    let sc = scene(base(
        json!({"cloud": {"splats": {"src": "cloud.splat", "falloff": 0.0}}}),
    ));
    let Some(mut r) = common::renderer(&sc) else {
        return;
    };
    assert_eq!(r.missing_splats(), ["cloud.splat".to_string()]);
    let before = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    assert!(centre(&before)[1] < 4);
    let bytes = record([0.0, 0.0, 0.0], 0.8, [0, 255, 0, 255]);
    r.load_splat(&sc, "cloud.splat", &bytes).unwrap();
    assert!(r.missing_splats().is_empty());
    let after = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    let c = centre(&after);
    assert!(c[1] > 150 && c[0] < 60, "{c:?}");
    assert!(r.load_splat(&sc, "bad.txt", &[0; 32]).is_err());
}

#[test]
fn opacity_and_visibility_apply_to_the_cloud() {
    let sheet = |extra: Value| {
        let mut n = json!({"splats": {"falloff": 1.0, "spacing": 0.05,
            "shapes": [wall(0.0, "#ffffff")]}});
        for (k, v) in extra.as_object().unwrap() {
            n["splats"][k] = v.clone();
        }
        n
    };
    let (Some(full), Some(half)) = (
        render(base(json!({"b": sheet(json!({}))}))),
        render(base(json!({"b": sheet(json!({"opacity": 0.03}))}))),
    ) else {
        return;
    };
    let (f, h) = (centre(&full)[0] as i32, centre(&half)[0] as i32);
    assert!(f > 200 && h < f - 60 && h > 10, "{h} vs {f}");
    let mut hidden = sheet(json!({}));
    hidden["visible"] = json!(false);
    let Some(img) = render(base(json!({"b": hidden}))) else {
        return;
    };
    assert!(centre(&img)[0] < 4);
}

#[test]
fn docs_example_matches_its_golden() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let json = std::fs::read_to_string(root.join("apps/docs/examples/splats.json")).unwrap();
    let scene: Scene = serde_json::from_str(&json).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let actual = r.render(0.0, RenderOptions::new(320, 200)).unwrap();
    let golden_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/golden/splats.png");
    if std::env::var_os("UPDATE_GOLDEN").is_some() || !golden_path.exists() {
        actual.save_png(&golden_path).unwrap();
        eprintln!("wrote {}", golden_path.display());
        return;
    }
    let golden = Image::load_png(&golden_path).unwrap();
    let diff = actual.diff(&golden).expect("same size as golden");
    assert!(
        diff.mean <= 3.0 && diff.outliers <= 0.03,
        "splats golden: {diff:?}"
    );
}
