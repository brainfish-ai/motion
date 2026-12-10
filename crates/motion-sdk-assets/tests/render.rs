//! Library assets drawn by the renderer: real-world size, standing on the
//! ground, casting shadows.

mod common;

use std::path::PathBuf;

use motion_sdk_assets::{resolve, Library, ResolveOptions};
use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::{validate_value, Mode, Scene};
use serde_json::{json, Value};

const PX: u32 = 256;

fn library() -> Library {
    Library::from_dir(&PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../assets/library"))
        .unwrap()
}

fn render(mut scene: Value) -> Option<Image> {
    let r = resolve(&mut scene, &library(), &ResolveOptions::default());
    assert!(r.issues.is_empty(), "{:?}", r.issues);
    let v = validate_value(&scene, Mode::Final);
    assert!(v.report.errors().next().is_none(), "{}", v.report);
    let scene: Scene = v.scene.unwrap();
    let mut r = common::renderer(&scene)?;
    let base = std::path::Path::new(".");
    let mut errors = r.load_textures(&scene, base);
    errors.extend(r.load_models(&scene, base));
    assert!(errors.is_empty(), "{errors:?}");
    Some(r.render(0.0, RenderOptions::new(PX, PX)).unwrap())
}

/// Rows (top first) holding a pixel that differs from the white backdrop.
fn drawn_rows(img: &Image) -> (u32, u32) {
    let rows: Vec<u32> = (0..img.height)
        .filter(|&y| (0..img.width).any(|x| img.pixel(x, y)[..3].iter().any(|c| *c < 200)))
        .collect();
    (rows[0], *rows.last().unwrap())
}

#[test]
fn assets_stand_on_the_ground_at_their_size() {
    // Orthographic side view, 8 m tall: 32 px per metre, y = 0 at row 224.
    let side = |id: &str| {
        json!({
            "camera": { "projection": "orthographic", "ortho_height": 8, "position": [0, 3, 20], "target": [0, 3, 0] },
            "environment": { "background": { "solid": "#ffffff" } },
            "post": { "bloom": 0 },
            "nodes": { "a": { "asset": { "id": id, "lights": false } } }
        })
    };
    let lib = library();
    for id in ["street/lamp-post-iron", "street/bench-park"] {
        let Some(img) = render(side(id)) else {
            return;
        };
        let (top, bottom) = drawn_rows(&img);
        let want = lib.get(id).unwrap().build.as_ref().unwrap().size.unwrap()[1];
        let ppm = PX as f64 / 8.0;
        let ground = PX as f64 / 2.0 + 3.0 * ppm;
        let height = (bottom + 1 - top) as f64 / ppm;
        assert!(
            (height - want).abs() < 2.0 / ppm,
            "{id}: drawn {height} m tall, manifest {want} m"
        );
        assert!(
            (bottom as f64 + 1.0 - ground).abs() <= 1.5,
            "{id}: lowest row {bottom}, ground at {ground}"
        );
    }
}

#[test]
fn assets_cast_shadows_on_the_ground() {
    // Top view of lit ground, 8 m across, sun low from +x: every pixel that
    // changes outside the asset's own footprint is its shadow.
    let top = |with: bool| {
        let mut nodes = json!({
            "ground": { "transform": { "rotation": [-90, 0, 0] }, "mesh": { "geometry": { "plane": { "size": [20, 20] } }, "material": "ground" } }
        });
        if with {
            nodes["a"] = json!({ "asset": { "id": "street/lamp-post-iron", "lights": false } });
        }
        json!({
            "camera": { "projection": "orthographic", "ortho_height": 8, "position": [0, 20, 0.001], "target": [0, 0, 0] },
            "environment": { "background": { "solid": "#ffffff" } },
            "post": { "bloom": 0 },
            "materials": { "ground": { "color": "#d0d0d0", "roughness": 1 } },
            "lighting": { "lights": { "sun": { "directional": { "direction": [-1, -1, 0], "intensity": 3, "cast_shadows": true } } } },
            "nodes": nodes
        })
    };
    let (Some(bare), Some(lit)) = (render(top(false)), render(top(true))) else {
        return;
    };
    let ppm = PX as f64 / 8.0;
    let centre = PX as f64 / 2.0;
    let footprint = |x: u32, y: u32| {
        let (wx, wz) = (
            (x as f64 + 0.5 - centre) / ppm,
            (y as f64 + 0.5 - centre) / ppm,
        );
        wx.abs() < 0.4 && wz.abs() < 0.35
    };
    let (mut shadow, mut lighter) = (0, 0);
    for y in 0..PX {
        for x in 0..PX {
            if footprint(x, y) {
                continue;
            }
            let (a, b) = (bare.pixel(x, y)[1] as i32, lit.pixel(x, y)[1] as i32);
            if b < a - 20 {
                shadow += 1;
            } else if b > a + 20 {
                lighter += 1;
            }
        }
    }
    // The post is about 3.8 m tall and a few centimetres thick: a sun at
    // 45 degrees throws a shadow about as long, a few px wide.
    assert!(shadow > 150, "shadow pixels: {shadow}");
    assert!(
        lighter < 20,
        "nothing outside the footprint gets brighter: {lighter}"
    );
}
