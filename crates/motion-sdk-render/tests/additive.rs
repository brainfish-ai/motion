//! `blend: "add"` light over the background (composited after the scene).

mod common;

use motion_sdk_render::RenderOptions;
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

/// The centre pixel of a 3 m plane with material `mat` filling the view.
fn centre(mat: Value, bg: &str, msaa: u32) -> Option<[u8; 4]> {
    let s: Scene = serde_json::from_value(json!({
        "camera": {"position": [0, 0, 4], "fov": 40},
        "environment": {"background": {"solid": bg}, "reflections": "none"},
        "post": {"vignette": 0, "grain": 0, "bloom": 0, "msaa": msaa},
        "materials": {"m": mat},
        "nodes": {"q": {"mesh": {"geometry": {"plane": {"size": [3, 3]}}, "material": "m"}}}
    }))
    .unwrap();
    let mut r = common::renderer(&s)?;
    Some(
        r.render(0.0, RenderOptions::new(64, 64))
            .unwrap()
            .pixel(32, 32),
    )
}

#[test]
fn additive_light_shows_at_full_strength_over_the_background() {
    let Some(_) = centre(json!({}), "#000000", 1) else {
        return;
    };
    for msaa in [1, 4] {
        for c in ["#ffffff", "#808080", "#ff8020"] {
            // Over black, adding light looks like drawing it opaque (it used
            // to vanish: the composite weighted it by zero coverage).
            let opaque = centre(json!({"unlit": true, "color": c}), "#000000", msaa).unwrap();
            let add = centre(
                json!({"unlit": true, "color": c, "blend": "add"}),
                "#000000",
                msaa,
            )
            .unwrap();
            for k in 0..3 {
                assert!(
                    (opaque[k] as i32 - add[k] as i32).abs() <= 2,
                    "{c} msaa {msaa}: {add:?} vs {opaque:?}"
                );
            }
            // Over grey it brightens every channel and never darkens one.
            let bg = centre(json!({"opacity": 0}), "#404040", msaa).unwrap();
            let over = centre(
                json!({"unlit": true, "color": c, "blend": "add"}),
                "#404040",
                msaa,
            )
            .unwrap();
            for k in 0..3 {
                assert!(over[k] >= bg[k], "{c} msaa {msaa}: {over:?} over {bg:?}");
                assert!(over[k] >= add[k], "{c} msaa {msaa}: {over:?} vs {add:?}");
            }
            assert!(over[..3] != bg[..3], "{c}: no light added");
        }
    }
}
