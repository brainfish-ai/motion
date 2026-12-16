//! Material layers: sheen, specular strength/tint and clearcoat roughness
//! (glTF KHR_materials_sheen, KHR_materials_specular, clearcoat roughness).

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const W: u32 = 96;
const H: u32 = 96;

fn render(material: Value, light: [f32; 3]) -> Option<Image> {
    let scene: Scene = serde_json::from_value(json!({
        "camera": {"position": [0, 0, 5], "target": [0, 0, 0], "fov": 40},
        "post": {"bloom": 0, "vignette": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": null, "lights": {"key": {"directional": {"direction": light, "intensity": 3}}}},
        "materials": {"m": material},
        "nodes": {"ball": {"mesh": {"geometry": {"sphere": {"radius": 1.4, "segments": 48}}, "material": "m"}}}
    }))
    .unwrap();
    let mut r = common::renderer(&scene)?;
    Some(r.render(0.0, RenderOptions::new(W, H)).unwrap())
}

/// Summed rgb over the image.
fn sum(img: &Image) -> [u64; 3] {
    let mut s = [0u64; 3];
    for y in 0..H {
        for x in 0..W {
            let p = img.pixel(x, y);
            for c in 0..3 {
                s[c] += p[c] as u64;
            }
        }
    }
    s
}

/// The brightest pixel (by channel sum).
fn peak(img: &Image) -> [u8; 4] {
    let mut best = [0u8; 4];
    for y in 0..H {
        for x in 0..W {
            let p = img.pixel(x, y);
            if p[0] as u32 + p[1] as u32 + p[2] as u32
                > best[0] as u32 + best[1] as u32 + best[2] as u32
            {
                best = p;
            }
        }
    }
    best
}

/// Brightness summed over the outer ring of the sphere's silhouette.
fn rim(img: &Image) -> u64 {
    let (cx, cy) = (W as f32 / 2.0, H as f32 / 2.0);
    let mut s = 0;
    for y in 0..H {
        for x in 0..W {
            let d = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
            // The sphere's radius is about 21 px at this framing.
            if (14.0..21.0).contains(&d) {
                let p = img.pixel(x, y);
                s += p[0] as u64 + p[1] as u64 + p[2] as u64;
            }
        }
    }
    s
}

#[test]
fn sheen_adds_a_tinted_rim() {
    // A dark, fully rough ball lit from the side: velvet territory.
    let light = [-1.0, -0.2, -0.4];
    let base = json!({"color": "#202020", "roughness": 1});
    let Some(plain) = render(base.clone(), light) else {
        return;
    };
    let mut m = base.clone();
    m["sheen"] = json!(1);
    m["sheen_color"] = json!("#ff2040");
    let sheen = render(m, light).unwrap();
    assert!(
        rim(&sheen) > rim(&plain) * 3 / 2,
        "{} vs {}",
        rim(&sheen),
        rim(&plain)
    );
    let (p, s) = (sum(&plain), sum(&sheen));
    // The extra light is mostly red.
    assert!(
        s[0] - p[0] > 2 * (s[1].saturating_sub(p[1])),
        "{p:?} -> {s:?}"
    );
    // Zero strength is the same as no sheen.
    let mut off = base;
    off["sheen"] = json!(0);
    off["sheen_color"] = json!("#ff2040");
    assert_eq!(sum(&render(off, light).unwrap()), p);
}

/// Brightness summed over the disc inside the rim.
fn inner(img: &Image) -> u64 {
    let (cx, cy) = (W as f32 / 2.0, H as f32 / 2.0);
    let mut s = 0;
    for y in 0..H {
        for x in 0..W {
            let d = ((x as f32 + 0.5 - cx).powi(2) + (y as f32 + 0.5 - cy).powi(2)).sqrt();
            if d < 14.0 {
                let p = img.pixel(x, y);
                s += p[0] as u64 + p[1] as u64 + p[2] as u64;
            }
        }
    }
    s
}

#[test]
fn sheen_roughness_spreads_cloth_sheen_inward() {
    // Cotton (broad) against satin (tight): the broad sheen carries more
    // of its light in from the silhouette.
    let light = [-1.0, -0.2, -0.4];
    let base = json!({"color": "#202020", "roughness": 1});
    let Some(plain) = render(base.clone(), light) else {
        return;
    };
    let with = |r: f32| {
        let mut m = base.clone();
        m["sheen"] = json!(1);
        m["sheen_roughness"] = json!(r);
        let img = render(m, light).unwrap();
        let rim_add = rim(&img).saturating_sub(rim(&plain)) as f64;
        let inner_add = inner(&img).saturating_sub(inner(&plain)) as f64;
        (rim_add, inner_add)
    };
    let (tight_rim, tight_in) = with(0.2);
    let (broad_rim, broad_in) = with(0.9);
    assert!(tight_rim > 0.0 && broad_rim > 0.0);
    assert!(
        broad_in / broad_rim > tight_in / tight_rim * 1.3,
        "broad {broad_in}/{broad_rim}, tight {tight_in}/{tight_rim}"
    );
}

#[test]
fn specular_scales_and_tints_dielectric_highlights() {
    let light = [-0.3, -0.3, -1.0];
    let base = json!({"color": "#101010", "roughness": 0.25});
    let Some(full) = render(base.clone(), light) else {
        return;
    };
    let mut none = base.clone();
    none["specular"] = json!(0);
    let none = render(none, light).unwrap();
    let (pf, pn) = (peak(&full), peak(&none));
    assert!(pf[0] > 120, "highlight {pf:?}");
    assert!(
        (pn[0] as u32) * 3 < pf[0] as u32,
        "specular 0 keeps {pn:?} vs {pf:?}"
    );
    let mut tint = base;
    tint["specular_color"] = json!("#ff0000");
    let tinted = peak(&render(tint, light).unwrap());
    assert!(
        tinted[0] as u32 > tinted[2] as u32 + 40,
        "tinted {tinted:?}"
    );
    // Metals ignore it: their reflections are their base colour.
    let gold = json!({"color": "#ffc857", "metalness": 1, "roughness": 0.25});
    let mut gold0 = gold.clone();
    gold0["specular"] = json!(0);
    assert_eq!(
        sum(&render(gold, light).unwrap()),
        sum(&render(gold0, light).unwrap())
    );
}

#[test]
fn clearcoat_roughness_spreads_the_lacquer_highlight() {
    let light = [-0.3, -0.3, -1.0];
    let base = json!({"color": "#101010", "roughness": 1, "clearcoat": 1});
    let Some(sharp) = render(base.clone(), light) else {
        return;
    };
    let mut soft = base;
    soft["clearcoat_roughness"] = json!(0.5);
    let soft = render(soft, light).unwrap();
    let (ps, pr) = (peak(&sharp), peak(&soft));
    assert!(ps[0] > pr[0] + 30, "sharp {ps:?} vs soft {pr:?}");
}
