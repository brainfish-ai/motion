//! Skin materials (`materials.<id>.skin`): light scattered past the
//! terminator, pores, wet lips, the mouth's depth and wrinkles driven by
//! blend shapes; cavities, oil zones, red back scatter, translucent teeth,
//! wet mucosa and the mouth's aperture.
#![cfg(feature = "face")]

mod common;

use std::path::Path;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const W: u32 = 96;
const H: u32 = 96;

fn data_uri(img: &Image) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let png = img.encode_png();
    let mut s = String::from("data:image/png;base64,");
    for c in png.chunks(3) {
        let n = (c[0] as u32) << 16
            | (*c.get(1).unwrap_or(&0) as u32) << 8
            | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            s.push(if i <= c.len() {
                T[(n >> (18 - 6 * i) & 63) as usize] as char
            } else {
                '='
            });
        }
    }
    s
}

fn solid(rgba: [u8; 4]) -> String {
    data_uri(&Image {
        width: 4,
        height: 4,
        data: (0..16).flat_map(|_| rgba).collect(),
    })
}

/// A 2 cm ball (about a nose's curve) filling the frame, lit along
/// `light`, with `material` merged over a skin-coloured base and `textures`
/// loaded.
fn ball(material: Value, textures: Value, light: [f32; 3]) -> Option<Image> {
    ball_at(material, textures, light, 3.0)
}

fn ball_at(material: Value, textures: Value, light: [f32; 3], intensity: f32) -> Option<Image> {
    let mut m = json!({"color": "#c89078", "roughness": 0.55});
    m.as_object_mut()
        .unwrap()
        .extend(material.as_object().unwrap().clone());
    let scene: Scene = serde_json::from_value(json!({
        "camera": {"position": [0, 0, 0.07], "target": [0, 0, 0], "fov": 40, "near": 0.001},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": null,
            "lights": {"key": {"directional": {"direction": light, "intensity": intensity}}}},
        "textures": textures,
        "materials": {"m": m},
        "nodes": {"ball": {"mesh": {"geometry": {"sphere": {"radius": 0.02, "segments": 64}}, "material": "m"}}}
    }))
    .unwrap();
    let mut r = common::renderer(&scene)?;
    let errors = r.load_textures(&scene, Path::new("."));
    assert!(errors.is_empty(), "{errors:?}");
    Some(r.render(0.0, RenderOptions::new(W, H)).unwrap())
}

/// Summed rgb over columns `x0..x1` of the middle third of rows.
fn band(img: &Image, x0: u32, x1: u32) -> [f64; 3] {
    let mut s = [0.0; 3];
    for y in H / 3..2 * H / 3 {
        for x in x0..x1 {
            let p = img.pixel(x, y);
            for c in 0..3 {
                s[c] += p[c] as f64;
            }
        }
    }
    s
}

fn peak(img: &Image) -> u32 {
    (0..H)
        .flat_map(|y| (0..W).map(move |x| (x, y)))
        .map(|(x, y)| {
            let p = img.pixel(x, y);
            p[0] as u32 + p[1] as u32 + p[2] as u32
        })
        .max()
        .unwrap()
}

/// Light travelling along -x: the ball's right half is lit, and its
/// terminator runs down the middle of the frame.
const SIDE: [f32; 3] = [-1.0, 0.0, 0.0];

fn no_detail() -> Value {
    json!({"pores": {"strength": 0}, "gloss": 0})
}

#[test]
fn scattering_carries_red_past_the_terminator() {
    let Some(plain) = ball(json!({}), json!({}), SIDE) else {
        return;
    };
    let skin = |radius: f32| {
        let s = json!({"radius": radius, "pores": {"strength": 0}, "gloss": 0});
        ball(json!({"skin": s}), json!({}), SIDE).unwrap()
    };
    // Just on the shadow side of the terminator. A 2 cm curve scatters a
    // little; a larger scattering radius (a smaller head) spreads further.
    let shade = |img: &Image| band(img, W / 2 - 8, W / 2);
    let (p, s1, s4) = (shade(&plain), shade(&skin(1.0)), shade(&skin(4.0)));
    assert!(
        s1[0] > p[0] && s4[0] > s1[0] * 1.2,
        "red {p:?} {s1:?} {s4:?}"
    );
    assert!(
        s4[0] - p[0] > 3.0 * (s4[2] - p[2]).max(0.0),
        "the light that spills is red: {p:?} -> {s4:?}"
    );
    // No scattering keeps the lit side as bright as plain diffuse.
    let off = ball(
        json!({"skin": {"scatter": 0, "pores": {"strength": 0}, "gloss": 0}}),
        json!({}),
        SIDE,
    )
    .unwrap();
    let lit = |img: &Image| band(img, W / 2 + 4, W / 2 + 14);
    let (pl, ol) = (lit(&plain), lit(&off));
    assert!((ol[1] / pl[1] - 1.0).abs() < 0.08, "{pl:?} vs {ol:?}");
}

#[test]
fn thin_flesh_glows_when_lit_from_behind() {
    let back = [0.0, 0.0, 1.0];
    let thin = |mm: f32| {
        let skin = json!({"thickness": mm, "translucency": 1, "pores": {"strength": 0}});
        ball(json!({"skin": skin}), json!({}), back)
    };
    let Some(ear) = thin(2.0) else {
        return;
    };
    let cheek = thin(60.0).unwrap();
    let (e, c) = (band(&ear, W / 3, 2 * W / 3), band(&cheek, W / 3, 2 * W / 3));
    assert!(e[0] > c[0] * 2.0 + 100.0, "{c:?} -> {e:?}");
    assert!(e[0] > e[2] * 2.0, "red through flesh: {e:?}");
}

/// Pixel-scale detail on the ball: summed second differences of green.
fn speckle(img: &Image) -> u64 {
    let mut d = 0u64;
    for y in 2 * H / 5..3 * H / 5 {
        for x in 2 * W / 5..3 * W / 5 {
            let g = |x: u32| img.pixel(x, y)[1] as i32;
            d += (2 * g(x) - g(x - 1) - g(x + 1)).unsigned_abs() as u64;
        }
    }
    d
}

#[test]
fn pores_show_up_close_and_turn_to_roughness_far_away() {
    let front = [-0.3, -0.3, -1.0];
    let pores = |scale: f32| {
        let s = json!({"gloss": 0, "pores": {"strength": 1.5, "scale": scale}});
        ball(json!({"skin": s}), json!({}), front)
    };
    let Some(smooth) = ball(json!({"skin": no_detail()}), json!({}), front) else {
        return;
    };
    let near = pores(1.0).unwrap();
    assert!(
        speckle(&near) > speckle(&smooth) * 2 + 50,
        "{} vs {}",
        speckle(&near),
        speckle(&smooth)
    );
    // Far finer than a pixel: no speckle, a broader, dimmer highlight.
    let far = pores(400.0).unwrap();
    assert!(
        speckle(&far) < speckle(&near) / 2,
        "{} vs {}",
        speckle(&far),
        speckle(&near)
    );
    assert!(
        peak(&far) < peak(&smooth),
        "{} vs {}",
        peak(&far),
        peak(&smooth)
    );
}

fn regions(rgba: [u8; 4]) -> Value {
    json!({"regions": {"src": solid(rgba)}})
}

#[test]
fn wet_lips_shine_and_the_mouth_darkens_with_depth() {
    let front = [-0.3, -0.3, -1.0];
    let skin = |rgba: [u8; 4]| {
        json!({"skin": {"regions": {"texture": "regions"}, "pores": {"strength": 0}, "gloss": 0}})
            .as_object()
            .cloned()
            .map(|m| (Value::Object(m), regions(rgba)))
            .unwrap()
    };
    let (m, t) = skin([0, 128, 0, 0]);
    let Some(cheek) = ball(m, t, front) else {
        return;
    };
    let (m, t) = skin([255, 128, 0, 0]);
    let lips = ball(m, t, front).unwrap();
    assert!(
        peak(&lips) > peak(&cheek) + 60,
        "{} vs {}",
        peak(&lips),
        peak(&cheek)
    );
    let lit = |img: &Image| band(img, 0, W).iter().sum::<f64>();
    let (m, t) = skin([0, 128, 0, 128]);
    let half = ball(m, t, front).unwrap();
    let (m, t) = skin([0, 128, 0, 255]);
    let deep = ball(m, t, front).unwrap();
    assert!(
        lit(&cheek) > lit(&half) && lit(&half) > lit(&deep) * 1.5,
        "{} {} {}",
        lit(&cheek),
        lit(&half),
        lit(&deep)
    );
    assert!(lit(&deep) > 0.0, "not a flat black");
}

#[cfg(feature = "models")]
#[test]
fn wrinkles_deepen_with_their_blend_shapes() {
    // A tilted normal map as the wrinkles, driven by `smile` alone.
    let tilt = solid([230, 128, 150, 255]);
    let scene = |smile: f32| -> Scene {
        serde_json::from_value(json!({
            "camera": {"position": [0, 0, 1.6], "target": [0, 0, 0], "fov": 40},
            "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
            "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
            "lighting": {"rig": null, "lights": {"key": {"directional": {"direction": [-1, 0, -1], "intensity": 3}}}},
            "textures": {"w": {"src": tilt}},
            "materials": {"m": {"color": "#c89078", "roughness": 0.6, "skin": {
                "pores": {"strength": 0}, "gloss": 0,
                "wrinkles": {"map": {"texture": "w"}, "brow": {}, "squint": {}, "smile": {"mouthSmileLeft": 1}}
            }}},
            "nodes": {"face": {"mesh": {"geometry": {"model": {"src": "quad.gltf", "morph": {"mouthSmileLeft": smile}}}, "material": "m"}}}
        }))
        .unwrap()
    };
    let render = |smile: f32, live: Option<f32>| {
        let s = scene(smile);
        let mut r = common::renderer(&s)?;
        r.load_model(&s, "quad.gltf", common::morph_quad().as_bytes())
            .unwrap();
        let errors = r.load_textures(&s, Path::new("."));
        assert!(errors.is_empty(), "{errors:?}");
        if let Some(w) = live {
            let node = r.evaluator().graph().index_of("face").unwrap();
            r.set_morph_weight(node, "mouthSmileLeft", Some(w));
        }
        Some(r.render(0.0, RenderOptions::new(W, H)).unwrap())
    };
    let lit = |img: &Image| band(img, W / 3, 2 * W / 3).iter().sum::<f64>();
    let Some(rest) = render(0.0, None) else {
        return;
    };
    let smiling = render(1.0, None).unwrap();
    // Tipped toward the light as the wrinkle deepens.
    assert!(
        lit(&smiling) > lit(&rest) * 1.05,
        "{} vs {}",
        lit(&smiling),
        lit(&rest)
    );
    // Host-set weights drive it too.
    let live = render(0.0, Some(1.0)).unwrap();
    assert!((lit(&live) / lit(&smiling) - 1.0).abs() < 0.02);
}

#[test]
fn other_materials_shade_the_same_beside_skin() {
    let render = |with_skin: bool| {
        let mut nodes = json!({"ball": {"mesh": {"geometry": {"sphere": {"radius": 0.02, "segments": 64}}, "material": "plain"}}});
        if with_skin {
            // Behind the camera: only its material joins the scene.
            nodes["other"] = json!({"transform": {"position": [0, 0, 0.5]},
                "mesh": {"geometry": {"sphere": {"radius": 0.02}}, "material": "skin"}});
        }
        let scene: Scene = serde_json::from_value(json!({
            "camera": {"position": [0, 0, 0.07], "target": [0, 0, 0], "fov": 40, "near": 0.001},
            "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
            "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
            "lighting": {"rig": null, "lights": {"key": {"directional": {"direction": [-0.5, -0.3, -1], "intensity": 3}}}},
            "textures": {"tilt": {"src": solid([220, 128, 200, 255])}},
            "materials": {
                "plain": {"color": "#8090a0", "roughness": 0.4, "normal_map": {"texture": "tilt"}, "double_sided": true},
                "skin": {"color": "#c89078", "skin": {}}
            },
            "nodes": nodes
        }))
        .unwrap();
        let mut r = common::renderer(&scene)?;
        assert!(r.load_textures(&scene, Path::new(".")).is_empty());
        Some(r.render(0.0, RenderOptions::new(W, H)).unwrap())
    };
    let Some(alone) = render(false) else {
        return;
    };
    let beside = render(true).unwrap();
    let diff = alone
        .data
        .iter()
        .zip(&beside.data)
        .map(|(a, b)| a.abs_diff(*b) as u32)
        .max()
        .unwrap();
    assert!(
        diff <= 1,
        "a plain normal-mapped material changed by {diff}"
    );
}

#[test]
fn the_oil_lobe_tightens_the_highlight() {
    let light = [-0.2, -0.2, -1.0];
    let skin = |gloss_roughness: f32| {
        let s =
            json!({"gloss": 0.25, "gloss_roughness": gloss_roughness, "pores": {"strength": 0}});
        ball(json!({"skin": s}), json!({}), light)
    };
    let Some(oily) = skin(0.12) else {
        return;
    };
    let broad = skin(0.45).unwrap();
    let (o, b) = (peak(&oily), peak(&broad));
    assert!(o > b + 60, "oil {o} vs broad {b}");
    // The oil lobe moves light into the highlight; the lit flank keeps
    // its diffuse look.
    let flank = |img: &Image| band(img, W / 4 + 2, W / 3 + 2);
    let (fo, fb) = (flank(&oily), flank(&broad));
    assert!((fo[0] / fb[0] - 1.0).abs() < 0.15, "{fo:?} vs {fb:?}");
}

#[test]
fn the_oil_mask_keeps_the_sheen_to_oily_skin() {
    let light = [-0.2, -0.2, -1.0];
    let dry = json!({"dry": {"src": solid([0, 0, 0, 0])}});
    let skin = |mask: f32| {
        let s = json!({"gloss": 0.3, "gloss_roughness": 0.12, "gloss_mask": mask,
            "regions": {"texture": "dry"}, "pores": {"strength": 0}});
        ball(json!({"skin": s}), dry.clone(), light)
    };
    let Some(free) = skin(0.0) else {
        return;
    };
    let masked = skin(1.0).unwrap();
    assert!(
        peak(&free) > peak(&masked) + 40,
        "{} vs {}",
        peak(&free),
        peak(&masked)
    );
}

#[test]
fn thin_transmission_lights_ears_from_behind() {
    let back = [0.0, 0.0, 1.0];
    let ear = |k: f32| {
        let s = json!({"thickness": 2, "translucency": 0, "thin_transmission": k, "pores": {"strength": 0}});
        ball(json!({"skin": s}), json!({}), back)
    };
    let Some(none) = ear(0.0) else {
        return;
    };
    let thin = ear(0.45).unwrap();
    let (n, t) = (band(&none, W / 3, 2 * W / 3), band(&thin, W / 3, 2 * W / 3));
    assert!(t[0] > n[0] * 1.5 + 100.0, "{n:?} -> {t:?}");
    assert!(t[0] > t[2] * 1.5, "warm through the flesh: {t:?}");
    // A cheek's worth of flesh lets none through.
    let thick = |k: f32| {
        let s = json!({"thickness": 30, "translucency": 0, "thin_transmission": k, "pores": {"strength": 0}});
        ball(json!({"skin": s}), json!({}), back).unwrap()
    };
    let (a, b) = (
        band(&thick(0.0), W / 3, 2 * W / 3),
        band(&thick(0.45), W / 3, 2 * W / 3),
    );
    assert!((b[0] - a[0]).abs() < a[0] * 0.05 + 50.0, "{a:?} vs {b:?}");
}

fn keep(img: &Image, name: &str) {
    if let Some(dir) = std::env::var_os("MOTION_SDK_TEST_OUT") {
        let dir = Path::new(&dir);
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join(format!("{name}.png")), img.encode_png()).unwrap();
    }
}

#[test]
fn cavities_lose_their_highlight_and_grazing_light() {
    let front = [-0.2, -0.2, -1.0];
    let skin = |cavity: Option<Value>, light: [f32; 3]| {
        let mut s = json!({"gloss": 0.3, "gloss_roughness": 0.15, "pores": {"strength": 0}});
        if let Some(c) = cavity {
            s["cavity"] = c;
        }
        ball(
            json!({"skin": s}),
            json!({"cav": {"src": solid([255, 0, 0, 255])}}),
            light,
        )
    };
    let full = json!({"map": {"texture": "cav"}});
    let Some(open) = skin(None, front) else {
        return;
    };
    let cav = skin(Some(full.clone()), front).unwrap();
    keep(&cav, "skin_cavity");
    assert!(
        peak(&open) > peak(&cav) + 60,
        "highlight {} vs {}",
        peak(&open),
        peak(&cav)
    );
    // A grazing side light barely gets in; light from in front still does.
    let graze = |img: &Image| band(img, W / 2 + 1, W / 2 + 8);
    let (o, c) = (
        graze(&skin(None, SIDE).unwrap()),
        graze(&skin(Some(full.clone()), SIDE).unwrap()),
    );
    assert!(c[1] < o[1] * 0.6, "grazing {o:?} vs {c:?}");
    let face_on = |img: &Image| band(img, W / 2 - 6, W / 2 + 6);
    let no_spec = json!({"map": {"texture": "cav"}, "specular": 0});
    let (o, c) = (
        face_on(&skin(None, [0.0, 0.0, -1.0]).unwrap()),
        face_on(&skin(Some(no_spec), [0.0, 0.0, -1.0]).unwrap()),
    );
    assert!(c[0] > o[0] * 0.75, "head-on {o:?} vs {c:?}");
    // No map and no occlusion level: no cavity at all.
    let none = skin(Some(json!({})), front).unwrap();
    assert_eq!(peak(&none), peak(&open));
}

#[test]
fn zones_scale_the_oil_highlight() {
    let light = [-0.2, -0.2, -1.0];
    let t_zone = json!({"z": {"src": solid([255, 0, 0, 0])}});
    let skin = |zones: Option<Value>| {
        let mut s = json!({"gloss": 0.3, "gloss_roughness": 0.12, "pores": {"strength": 0}});
        if let Some(z) = zones {
            s["zones"] = z;
        }
        ball_at(json!({"skin": s}), t_zone.clone(), light, 0.2)
    };
    let Some(plain) = skin(None) else {
        return;
    };
    let oily = skin(Some(json!({"map": {"texture": "z"}, "t_zone": 3}))).unwrap();
    let dry = skin(Some(json!({"map": {"texture": "z"}, "t_zone": 0}))).unwrap();
    let same = skin(Some(json!({"map": {"texture": "z"}, "t_zone": 1}))).unwrap();
    let (p, o, d) = (peak(&plain), peak(&oily), peak(&dry));
    assert!(o > p + 30 && p > d + 30, "{o} {p} {d}");
    assert!(peak(&same).abs_diff(p) <= 3, "{} vs {p}", peak(&same));
}

#[test]
fn back_scatter_glows_red_through_thin_flesh() {
    let back = [0.0, 0.0, 1.0];
    let ear = |k: f32, mm: f32| {
        let s = json!({"thickness": mm, "translucency": 0, "back_scatter": k, "pores": {"strength": 0}});
        ball(json!({"skin": s}), json!({}), back).unwrap()
    };
    let Some(none) = ball(
        json!({"skin": {"thickness": 3, "translucency": 0, "pores": {"strength": 0}}}),
        json!({}),
        back,
    ) else {
        return;
    };
    let glow = ear(1.0, 3.0);
    keep(&glow, "skin_back_scatter");
    let mid = |img: &Image| band(img, W / 3, 2 * W / 3);
    let (n, g) = (mid(&none), mid(&glow));
    assert!(g[0] > n[0] * 1.5 + 100.0, "{n:?} -> {g:?}");
    assert!(
        g[0] - n[0] > 2.0 * (g[2] - n[2]),
        "red far more than blue: {n:?} -> {g:?}"
    );
    // Thick flesh lets much less through.
    let thick = mid(&ear(1.0, 30.0));
    assert!(thick[0] - n[0] < (g[0] - n[0]) * 0.3, "{thick:?} vs {g:?}");
}

#[test]
fn teeth_mucosa_and_the_mouth_aperture() {
    let regions = |rgba: [u8; 4]| json!({"r": {"src": solid(rgba)}});
    let skin = |mouth: Value, rgba: [u8; 4], light: [f32; 3]| {
        let s = json!({"regions": {"texture": "r"}, "pores": {"strength": 0}, "gloss": 0, "mouth": mouth});
        ball_at(json!({"skin": s}), regions(rgba), light, 1.0)
    };
    // Enamel everywhere, lit from the side: translucent teeth carry warm
    // light further past the terminator.
    let enamel = [0, 128, 255, 0];
    let Some(plain) = skin(json!({}), enamel, SIDE) else {
        return;
    };
    let lit = skin(json!({"teeth_scatter": 1}), enamel, SIDE).unwrap();
    let shade = |img: &Image| band(img, W / 2 - 8, W / 2);
    let (p, l) = (shade(&plain), shade(&lit));
    assert!(
        l[0] > p[0] * 1.1 && l[0] - p[0] > l[2] - p[2],
        "{p:?} -> {l:?}"
    );
    // Inside the mouth: wet mucosa is glossier than the lips' roughness.
    let front = [-0.3, -0.3, -1.0];
    let inside = [0, 128, 0, 128];
    let dull = skin(json!({}), inside, front).unwrap();
    let wet = skin(json!({"mucosa_roughness": 0.1}), inside, front).unwrap();
    keep(&wet, "skin_mucosa");
    assert!(
        peak(&wet) > peak(&dull) + 20,
        "{} vs {}",
        peak(&wet),
        peak(&dull)
    );
    // A narrow gap darkens the cavity behind it.
    let deep = [0, 128, 0, 255];
    let all = |img: &Image| band(img, 0, W).iter().sum::<f64>();
    let open = skin(json!({}), deep, front).unwrap();
    let narrow = skin(json!({"aperture": 1}), deep, front).unwrap();
    assert!(
        all(&narrow) < all(&open) * 0.6 && all(&narrow) > 0.0,
        "{} vs {}",
        all(&narrow),
        all(&open)
    );
}
