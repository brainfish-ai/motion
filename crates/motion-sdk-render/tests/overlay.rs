//! Overlay nodes, top 2D layers and orthographic depth of field.
mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;

/// A grey card on black with a small white tag on layer 1000, under an
/// orthographic camera only 1 unit away (so the tag sits behind it), with
/// `post` merged in.
fn scene(post: serde_json::Value, tag: serde_json::Value) -> Scene {
    let mut v = serde_json::json!({
        "camera": {"projection": "orthographic", "ortho_height": 4, "position": [0, 0, 1], "target": [0, 0, 0]},
        "environment": {"background": {"solid": "#000000"}},
        "post": {"vignette": 0, "grain": 0, "bloom": 0, "msaa": 1, "tone_mapping": "none"},
        "materials": {"grey": {"unlit": true, "color": "#606060"}, "white": {"unlit": true, "color": "#ffffff"}},
        "nodes": {
            "card": {"mesh": {"geometry": {"shape": {"rect": [3, 3]}}, "material": "grey"}},
            "tag": {"layer": 1000, "mesh": {"geometry": {"shape": {"rect": [1, 1]}}, "material": "white"}}
        }
    });
    for (k, x) in post.as_object().unwrap() {
        v["post"][k] = x.clone();
    }
    for (k, x) in tag.as_object().unwrap() {
        v["nodes"]["tag"][k] = x.clone();
    }
    serde_json::from_value(v).unwrap()
}

fn render(s: &Scene) -> Option<Image> {
    let mut r = common::renderer(s)?;
    Some(r.render(0.0, RenderOptions::new(120, 120)).unwrap())
}

#[test]
fn the_top_layer_is_not_clipped_behind_a_close_orthographic_camera() {
    let Some(img) = render(&scene(serde_json::json!({}), serde_json::json!({}))) else {
        return;
    };
    assert_eq!(img.pixel(60, 60)[..3], [255, 255, 255]);
    assert!(img.pixel(20, 60)[0] > 60 && img.pixel(20, 60)[0] < 140);
}

#[cfg(feature = "stylise")]
#[test]
fn overlays_stay_crisp_over_the_stylised_frame() {
    let look = serde_json::json!({"stylise": {"hatch": 1, "hatch_threshold": 0.9, "paper": 1, "ink": 1, "boil": 2}});
    let Some(plain) = render(&scene(look.clone(), serde_json::json!({}))) else {
        return;
    };
    let over = render(&scene(look, serde_json::json!({"overlay": true}))).unwrap();
    // Not an overlay: stylised like the rest (paper tints it, ink edges).
    let stylised = (47..73)
        .flat_map(|y| (47..73).map(move |x| (x, y)))
        .filter(|&(x, y)| plain.pixel(x, y)[..3] != [255, 255, 255])
        .count();
    assert!(stylised > 60, "{stylised}");
    // An overlay: exactly white across the tag (30 px, 45..75).
    for y in 47..73 {
        for x in 47..73 {
            assert_eq!(over.pixel(x, y)[..3], [255, 255, 255], "({x}, {y})");
        }
    }
}

#[test]
fn orthographic_depth_of_field_blurs_what_is_pushed_back() {
    let dof = |z: f32| {
        render(&scene(
            serde_json::json!({"dof": {"distance": 1, "range": 0.5, "aperture": 1, "max_blur": 0.05}}),
            serde_json::json!({"layer": 0, "transform": {"position": [0, 0, z]}}),
        ))
    };
    let Some(near) = dof(0.01) else { return };
    let far = dof(-6.0).unwrap();
    // The tag's edge (x = 45) stays hard in focus and softens far back.
    let step = |img: &Image| img.pixel(47, 60)[0] as i32 - img.pixel(43, 60)[0] as i32;
    assert!(step(&near) > 120, "near {}", step(&near));
    assert!(
        step(&far) < step(&near) - 40,
        "far {} near {}",
        step(&far),
        step(&near)
    );
}
