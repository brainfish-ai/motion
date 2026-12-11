//! Skin on the realistic face (`examples/face-realistic.json`): the numbers
//! behind `examples/face/SKIN.md`.
//!
//! Renders the head as it was before skin shading (the scan's maps plus a
//! warm sheen) and with it, the same with a held expression (smile, raised
//! brows, squint), and with each part of the skin turned off in turn, and
//! measures what each part changes: warmth past the terminator for
//! scattering, fine detail for pores and wrinkles, the brightest highlight
//! for wet lips, and how dark the open mouth gets. Wrinkles must not show
//! at all on a neutral face. Frame times with and without skin are logged.
//! With `MOTION_SDK_SKIN_EVAL=<dir>` it renders at 1080p and writes the
//! frames and `eval.json` there (default `target/skin-eval`, 960x540).
#![cfg(all(feature = "face", feature = "models"))]

mod common;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Instant;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// The committed scene, with skin.
fn after() -> Value {
    let path = root().join("examples/face-realistic.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// The scene before skin shading: the scan's colour map at the default size
/// and a warm sheen standing in for scattering.
fn before() -> Value {
    let mut v = after();
    let skin = v["materials"]["skin"].as_object_mut().unwrap();
    skin.remove("skin");
    skin.insert("sheen".into(), json!(0.25));
    skin.insert("sheen_color".into(), json!("#ff9a86"));
    skin.insert("sheen_roughness".into(), json!(0.6));
    let textures = v["textures"].as_object_mut().unwrap();
    textures.retain(|k, _| !k.starts_with("skin_"));
    for t in textures.values_mut() {
        t.as_object_mut().unwrap().remove("size");
    }
    v["textures"]["head_color"]["src"] = json!("face/rocketbox/head_color.jpg");
    v
}

/// Smiling with raised brows and a squint, held: no lip sync, speech or blinks.
fn expression(mut v: Value, weights: Value) -> Value {
    v["timeline"].as_object_mut().unwrap().remove("lipsync");
    let face = v["nodes"]["ava"]["face"].as_object_mut().unwrap();
    face.remove("speech");
    face.remove("blink");
    v["nodes"]["ava_head"]["mesh"]["geometry"]["model"]["morph"] = weights;
    v
}

fn smile() -> Value {
    json!({"mouthSmileLeft": 0.9, "mouthSmileRight": 0.9, "browInnerUp": 0.9, "browOuterUpLeft": 0.8,
        "browOuterUpRight": 0.8, "eyeSquintLeft": 0.6, "eyeSquintRight": 0.6, "cheekSquintLeft": 0.6,
        "cheekSquintRight": 0.6, "jawOpen": 0.12})
}

/// `v` with `patch` merged into the skin material's `skin`.
fn skin_with(mut v: Value, patch: Value) -> Value {
    let s = v["materials"]["skin"]["skin"].as_object_mut().unwrap();
    for (k, x) in patch.as_object().unwrap() {
        if x.is_null() {
            s.remove(k);
        } else {
            s.insert(k.clone(), x.clone());
        }
    }
    v
}

struct Shot {
    w: u32,
    h: u32,
}

impl Shot {
    fn render(&self, v: &Value, times: &[f64]) -> Option<(Vec<Image>, f64)> {
        let scene: Scene = serde_json::from_value(v.clone()).unwrap();
        let mut r = common::renderer(&scene)?;
        let base = root().join("examples");
        let mut errors = r.load_textures(&scene, &base);
        errors.extend(r.load_models(&scene, &base));
        assert!(errors.is_empty(), "{errors:?}");
        let opts = RenderOptions::new(self.w, self.h);
        r.render(times[0], opts).unwrap();
        let start = Instant::now();
        let images: Vec<Image> = times.iter().map(|&t| r.render(t, opts).unwrap()).collect();
        Some((
            images,
            start.elapsed().as_secs_f64() * 1000.0 / times.len() as f64,
        ))
    }
}

fn luma(p: [u8; 4]) -> f64 {
    0.2126 * p[0] as f64 + 0.7152 * p[1] as f64 + 0.0722 * p[2] as f64
}

/// Pixels whose luma moved by more than 2 levels.
fn changed(a: &Image, b: &Image) -> Vec<(u32, u32)> {
    (0..a.height)
        .flat_map(|y| (0..a.width).map(move |x| (x, y)))
        .filter(|&(x, y)| (luma(a.pixel(x, y)) - luma(b.pixel(x, y))).abs() > 2.0)
        .collect()
}

fn mean(img: &Image, px: &[(u32, u32)], f: impl Fn([u8; 4]) -> f64) -> f64 {
    px.iter().map(|&(x, y)| f(img.pixel(x, y))).sum::<f64>() / px.len().max(1) as f64
}

/// The skin in frame: bright pixels in the middle of the picture.
fn face(img: &Image) -> Vec<(u32, u32)> {
    let (w, h) = (img.width, img.height);
    (h / 10..h * 9 / 10)
        .flat_map(|y| (w * 3 / 10..w * 7 / 10).map(move |x| (x, y)))
        .filter(|&(x, y)| luma(img.pixel(x, y)) > 60.0)
        .collect()
}

/// Fine detail: mean absolute Laplacian of luma over `px`.
fn detail(img: &Image, px: &[(u32, u32)]) -> f64 {
    let l = |x: u32, y: u32| luma(img.pixel(x, y));
    let inner: Vec<_> = px
        .iter()
        .filter(|&&(x, y)| x > 0 && y > 0 && x + 1 < img.width && y + 1 < img.height)
        .collect();
    inner
        .iter()
        .map(|&&(x, y)| {
            (4.0 * l(x, y) - l(x - 1, y) - l(x + 1, y) - l(x, y - 1) - l(x, y + 1)).abs()
        })
        .sum::<f64>()
        / inner.len().max(1) as f64
}

#[test]
fn skin_makes_the_face_read_as_skin() {
    let dir = std::env::var_os("MOTION_SDK_SKIN_EVAL").map(PathBuf::from);
    let shot = if dir.is_some() {
        Shot { w: 1920, h: 1080 }
    } else {
        Shot { w: 960, h: 540 }
    };
    let out = dir.unwrap_or_else(|| root().join("target/skin-eval"));
    let out = if out.is_absolute() {
        out
    } else {
        root().join(out)
    };
    std::fs::create_dir_all(&out).unwrap();
    // Mid-word with the mouth open, between words, and a closed mouth.
    let times = [0.8, 2.0, 2.8];
    let Some((plain, plain_ms)) = shot.render(&before(), &times) else {
        return;
    };
    let (skin, skin_ms) = shot.render(&after(), &times).unwrap();
    let mut report = BTreeMap::<String, Value>::new();
    for (k, t) in times.iter().enumerate() {
        plain[k]
            .save_png(out.join(format!("before_{t}.png")))
            .unwrap();
        skin[k]
            .save_png(out.join(format!("after_{t}.png")))
            .unwrap();
    }
    report.insert(
        "frame_ms".into(),
        json!({"before": plain_ms.round(), "after": skin_ms.round(), "size": [shot.w, shot.h]}),
    );

    let one = |v: Value, t: f64| shot.render(&v, &[t]).unwrap().0.remove(0);
    let at = 0;
    let open = &skin[at];
    let off = |patch: Value| one(skin_with(after(), patch), times[at]);
    let mut part = |name: &str, img: &Image, other: &Image, extra: Value| {
        let px = changed(img, other);
        let mut row = json!({"changed_px": px.len(), "mean_luma_change": (mean(img, &px, luma) - mean(other, &px, luma))});
        row.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        img.save_png(out.join(format!("{name}_on.png"))).unwrap();
        other.save_png(out.join(format!("{name}_off.png"))).unwrap();
        report.insert(name.into(), row);
        px
    };

    // Scattering warms the skin where light turns to shadow.
    let no_scatter = off(json!({"scatter": 0}));
    let px: Vec<_> = changed(open, &no_scatter)
        .into_iter()
        .filter(|&(x, y)| (30.0..110.0).contains(&luma(no_scatter.pixel(x, y))))
        .collect();
    let warm = |img: &Image| mean(img, &px, |p| p[0] as f64 - p[2] as f64);
    let (w_on, w_off) = (warm(open), warm(&no_scatter));
    part(
        "scatter",
        open,
        &no_scatter,
        json!({"red_minus_blue": [w_on, w_off]}),
    );
    assert!(
        w_on > w_off,
        "scattering should warm the skin: {w_on} vs {w_off}"
    );

    // Pores add fine detail across the face.
    let no_pores = off(json!({"pores": {"strength": 0, "scale": 26}}));
    let skin_px = face(open);
    let (d_on, d_off) = (detail(open, &skin_px), detail(&no_pores, &skin_px));
    part("pores", open, &no_pores, json!({"detail": [d_on, d_off]}));
    assert!(
        d_on > d_off * 1.02,
        "pores should add detail: {d_on} vs {d_off}"
    );

    // Wet lips: a brighter, sharper highlight.
    let dry = off(
        json!({"lips": {"wet": 0, "creases": 0, "edge": 0, "angle": 0.4, "crease_scale": 472}}),
    );
    let px = changed(open, &dry);
    let peak = |img: &Image| {
        px.iter()
            .map(|&(x, y)| luma(img.pixel(x, y)))
            .fold(0.0, f64::max)
    };
    let (p_on, p_off) = (peak(open), peak(&dry));
    part("lips", open, &dry, json!({"peak_luma": [p_on, p_off]}));
    assert!(p_on > p_off, "wet lips should shine: {p_on} vs {p_off}");

    // The open mouth darkens with depth.
    let flat = off(json!({"mouth": {"depth": 0, "enamel": 0}}));
    let px = part("mouth", open, &flat, json!({}));
    let (m_on, m_off) = (mean(open, &px, luma), mean(&flat, &px, luma));
    assert!(
        m_on < m_off,
        "the mouth should darken inside: {m_on} vs {m_off}"
    );

    // Wrinkles: creases with the expression, nothing on a neutral face.
    let smiling = one(expression(after(), smile()), 1.0);
    let smooth = one(
        expression(skin_with(after(), json!({"wrinkles": null})), smile()),
        1.0,
    );
    let px = changed(&smiling, &smooth);
    let (k_on, k_off) = (detail(&smiling, &px), detail(&smooth, &px));
    part(
        "wrinkles",
        &smiling,
        &smooth,
        json!({"detail": [k_on, k_off]}),
    );
    assert!(
        k_on > k_off * 1.01,
        "wrinkles should add creases: {k_on} vs {k_off}"
    );
    let rest = one(expression(after(), json!({})), 1.0);
    let rest_smooth = one(
        expression(skin_with(after(), json!({"wrinkles": null})), json!({})),
        1.0,
    );
    let neutral = changed(&rest, &rest_smooth).len();
    report.insert("wrinkles_at_rest_changed_px".into(), json!(neutral));
    assert_eq!(neutral, 0, "wrinkles showed on a neutral face");

    one(expression(before(), smile()), 1.0)
        .save_png(out.join("before_expression.png"))
        .unwrap();
    smiling.save_png(out.join("after_expression.png")).unwrap();
    let whole = changed(&plain[1], &skin[1]).len();
    report.insert(
        "before_vs_after_changed_px".into(),
        json!([whole, shot.w * shot.h]),
    );
    let text = serde_json::to_string_pretty(&report).unwrap();
    println!("{text}");
    std::fs::write(out.join("eval.json"), text + "\n").unwrap();
}
