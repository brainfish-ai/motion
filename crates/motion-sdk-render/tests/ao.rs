//! `post.ao` (screen-space ambient occlusion and contact shadows) grounds a
//! resting object without touching the rest of the frame, costs nothing when
//! off, and follows live patches. This feature set is what every WebGL2
//! browser bundle carries.
#![cfg(feature = "ao")]

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::{Scene, SceneStream};
use serde_json::{json, Value};

const W: u32 = 320;
const H: u32 = 180;

fn plinth(ao: Option<Value>) -> Value {
    let mut doc = json!({
        "camera": {"position": [0, 1.6, 4.2], "target": [0, 0.35, 0], "fov": 40},
        "environment": {"background": {"solid": "#9aa4b0"}},
        "lighting": {"rig": null, "lights": {
            "amb": {"ambient": {"color": "#ffffff", "intensity": 0.7}},
            "sun": {"directional": {"color": "#fff5e0", "intensity": 1.6, "direction": [-0.5, -1.0, -0.3], "cast_shadows": false}}
        }},
        "materials": {"m": {"color": "#e6e2da", "roughness": 0.9}},
        "nodes": {
            "floor": {"mesh": {"geometry": {"plane": {"size": [12, 12]}}, "material": "m"}, "transform": {"rotation": [-90, 0, 0]}},
            "plinth": {"mesh": {"geometry": {"box": {"size": [1, 1, 1]}}, "material": "m"}, "transform": {"position": [0, 0.5, 0]}}
        },
        "post": {"bloom": 0, "vignette": 0, "tone_mapping": "neutral"}
    });
    if let Some(ao) = ao {
        doc["post"]["ao"] = ao;
    }
    doc
}

fn render(doc: &Value) -> Option<Image> {
    let scene: Scene = serde_json::from_value(doc.clone()).unwrap();
    let mut r = common::renderer(&scene)?;
    Some(r.render(0.0, RenderOptions::new(W, H)).unwrap())
}

/// Per-row mean darkening (summed RGB) of `b` against `a` over the middle
/// third of the frame, where the plinth stands.
fn row_darkening(a: &Image, b: &Image) -> Vec<f64> {
    let lum =
        |img: &Image, x: u32, y: u32| img.pixel(x, y)[..3].iter().map(|&c| c as f64).sum::<f64>();
    (0..H)
        .map(|y| {
            let xs = W / 3..2 * W / 3;
            let n = xs.len() as f64;
            xs.map(|x| lum(a, x, y) - lum(b, x, y)).sum::<f64>() / n
        })
        .collect()
}

#[test]
fn contact_occlusion_darkens_where_the_plinth_meets_the_floor() {
    let Some(flat) = render(&plinth(None)) else {
        return;
    };
    let grounded = render(&plinth(Some(json!({})))).unwrap();
    let rows = row_darkening(&flat, &grounded);
    let (peak_row, peak) = rows
        .iter()
        .copied()
        .enumerate()
        .fold((0, f64::MIN), |m, (y, d)| if d > m.1 { (y, d) } else { m });
    assert!(peak > 25.0, "contact line should darken clearly: {peak:.1}");
    // The base of the plinth sits just below the middle of the frame.
    let base = H as usize * 64 / 100;
    assert!(
        peak_row.abs_diff(base) <= H as usize / 20,
        "darkest row {peak_row} should be the contact line near {base}"
    );
    // Open floor in the foreground and the sky are untouched.
    for y in [4, H as usize - 4] {
        assert!(rows[y].abs() < 0.5, "row {y} changed by {:.2}", rows[y]);
    }
    for (x, y) in [(8, H - 8), (W - 8, H - 8), (8, 8), (W - 8, 8)] {
        assert_eq!(flat.pixel(x, y), grounded.pixel(x, y), "({x}, {y})");
    }
}

#[test]
fn ao_at_zero_strength_matches_no_ao_exactly() {
    let Some(off) = render(&plinth(None)) else {
        return;
    };
    let zero = render(&plinth(Some(json!({"strength": 0, "contact_shadows": 0})))).unwrap();
    assert_eq!(off.data, zero.data);
}

#[test]
fn contact_shadows_alone_still_ground_the_object() {
    let Some(off) = render(&plinth(None)) else {
        return;
    };
    let contact = render(&plinth(Some(
        json!({"strength": 0, "contact_shadows": 1, "contact_length": 0.6}),
    )))
    .unwrap();
    assert!(row_darkening(&off, &contact).iter().any(|&d| d > 2.0));
}

#[test]
fn patching_ao_on_and_off_matches_fresh_renders() {
    let doc = plinth(None);
    let scene: Scene = serde_json::from_value(doc.clone()).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let mut st = SceneStream::from_value(&doc).unwrap();
    let off = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    let mut patch = |ops: Value| {
        let applied = st
            .apply(&serde_json::from_value::<Vec<_>>(ops).unwrap())
            .unwrap();
        r.sync(st.scene(), &applied.changes);
        r.render(0.0, RenderOptions::new(W, H)).unwrap()
    };
    let on = patch(json!([{"op": "add", "path": "/post/ao", "value": {}}]));
    assert_eq!(on.data, render(&plinth(Some(json!({})))).unwrap().data);
    let back = patch(json!([{"op": "remove", "path": "/post/ao"}]));
    assert_eq!(back.data, off.data);
}
