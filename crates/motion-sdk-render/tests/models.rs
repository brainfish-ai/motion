//! glTF import (the `models` feature).
#![cfg(feature = "models")]

mod common;

use motion_sdk_render::model::{no_morph, Model, PoseCache};
use motion_sdk_render::RenderOptions;
use motion_sdk_spec::Scene;
use serde_json::json;

/// A unit square in XY (two triangles), positions only.
const QUAD: [[f32; 3]; 4] = [
    [-0.5, -0.5, 0.0],
    [0.5, -0.5, 0.0],
    [0.5, 0.5, 0.0],
    [-0.5, 0.5, 0.0],
];
const QUAD_IDX: [u16; 6] = [0, 1, 2, 0, 2, 3];

/// glTF JSON + one binary buffer for two quads: mesh "Body" on node "body"
/// (scaled 2x), and mesh "Wing" on node "wing", a child of "body" moved
/// +1 along x. No normals: the importer computes them.
fn doc(buffer: serde_json::Value, len: usize) -> serde_json::Value {
    json!({
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [
            {"name": "body", "mesh": 0, "scale": [2, 2, 2], "children": [1]},
            {"name": "wing", "mesh": 1, "translation": [1, 0, 0]}
        ],
        "meshes": [
            {"name": "Body", "primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]},
            {"name": "Wing", "primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}
        ],
        "buffers": [buffer],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": 48},
            {"buffer": 0, "byteOffset": 48, "byteLength": 12}
        ],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 4, "type": "VEC3",
             "min": [-0.5, -0.5, 0], "max": [0.5, 0.5, 0]},
            {"bufferView": 1, "componentType": 5123, "count": 6, "type": "SCALAR"}
        ],
        "len": len
    })
}

fn bin() -> Vec<u8> {
    let mut b: Vec<u8> = QUAD
        .iter()
        .flatten()
        .flat_map(|f| f.to_le_bytes())
        .collect();
    b.extend(QUAD_IDX.iter().flat_map(|i| i.to_le_bytes()));
    b
}

fn glb() -> Vec<u8> {
    let bin = bin();
    glb_of(&doc(json!({"byteLength": bin.len()}), 0), &bin)
}

fn glb_of(doc: &serde_json::Value, bin: &[u8]) -> Vec<u8> {
    let mut json = serde_json::to_vec(doc).unwrap();
    while json.len() % 4 != 0 {
        json.push(b' ');
    }
    let mut bin_chunk = bin.to_vec();
    while bin_chunk.len() % 4 != 0 {
        bin_chunk.push(0);
    }
    let total = 12 + 8 + json.len() + 8 + bin_chunk.len();
    let mut out = Vec::new();
    out.extend(b"glTF");
    out.extend(2u32.to_le_bytes());
    out.extend((total as u32).to_le_bytes());
    out.extend((json.len() as u32).to_le_bytes());
    out.extend(0x4E4F534Au32.to_le_bytes());
    out.extend(json);
    out.extend((bin_chunk.len() as u32).to_le_bytes());
    out.extend(0x004E4942u32.to_le_bytes());
    out.extend(bin_chunk);
    out
}

fn base64(b: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::new();
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16
            | (*c.get(1).unwrap_or(&0) as u32) << 8
            | *c.get(2).unwrap_or(&0) as u32;
        for k in 0..4 {
            if k <= c.len() {
                s.push(A[(n >> (18 - 6 * k) & 63) as usize] as char);
            } else {
                s.push('=');
            }
        }
    }
    s
}

fn no_files(uri: &str) -> Result<Vec<u8>, String> {
    Err(format!("unexpected file {uri}"))
}

/// One quad with UVs (v down the image, as glTF) and, optionally, its own
/// TANGENT accessor.
fn uv_quad(tangent: Option<[f32; 4]>) -> Vec<u8> {
    let uv: [[f32; 2]; 4] = [[0.0, 1.0], [1.0, 1.0], [1.0, 0.0], [0.0, 0.0]];
    let mut b = bin();
    let uv_at = b.len();
    b.extend(uv.iter().flatten().flat_map(|f| f.to_le_bytes()));
    let t_at = b.len();
    if let Some(t) = tangent {
        b.extend((0..4).flat_map(|_| t).flat_map(|f| f.to_le_bytes()));
    }
    let mut attrs = json!({"POSITION": 0, "TEXCOORD_0": 2});
    let mut views = vec![
        json!({"buffer": 0, "byteOffset": 0, "byteLength": 48}),
        json!({"buffer": 0, "byteOffset": 48, "byteLength": 12}),
        json!({"buffer": 0, "byteOffset": uv_at, "byteLength": 32}),
    ];
    let mut accessors = vec![
        json!({"bufferView": 0, "componentType": 5126, "count": 4, "type": "VEC3",
               "min": [-0.5, -0.5, 0], "max": [0.5, 0.5, 0]}),
        json!({"bufferView": 1, "componentType": 5123, "count": 6, "type": "SCALAR"}),
        json!({"bufferView": 2, "componentType": 5126, "count": 4, "type": "VEC2"}),
    ];
    if tangent.is_some() {
        attrs["TANGENT"] = json!(3);
        views.push(json!({"buffer": 0, "byteOffset": t_at, "byteLength": 64}));
        accessors.push(json!({"bufferView": 3, "componentType": 5126, "count": 4, "type": "VEC4"}));
    }
    let doc = json!({
        "asset": {"version": "2.0"},
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "q", "mesh": 0}],
        "meshes": [{"primitives": [{"attributes": attrs, "indices": 1}]}],
        "buffers": [{"byteLength": b.len()}],
        "bufferViews": views,
        "accessors": accessors
    });
    glb_of(&doc, &b)
}

#[test]
fn generates_mikktspace_tangents_or_keeps_the_files() {
    // No TANGENT: generated, along +u (x) with the bitangent cross(n, t) * w
    // pointing up the image (+y), as glTF expects.
    let m = Model::parse(&uv_quad(None), &mut no_files).unwrap();
    for v in &m.select(None, None).vertices {
        let [x, y, z, w] = v.tangent;
        assert!(
            (x - 1.0).abs() < 1e-4 && y.abs() < 1e-4 && z.abs() < 1e-4,
            "{:?}",
            v.tangent
        );
        assert_eq!(w, 1.0, "cross(+z, +x) = +y is up the image");
    }
    // The file's own tangents win.
    let m = Model::parse(&uv_quad(Some([0.0, 1.0, 0.0, -1.0])), &mut no_files).unwrap();
    for v in &m.select(None, None).vertices {
        assert_eq!(v.tangent, [0.0, 1.0, 0.0, -1.0]);
    }
    // No UVs, no tangents (a normal map has nothing to follow).
    for v in &Model::parse(&glb(), &mut no_files)
        .unwrap()
        .select(None, None)
        .vertices
    {
        assert_eq!(v.tangent, [0.0; 4]);
    }
}

#[test]
fn parses_glb_with_node_transforms_and_computed_normals() {
    let m = Model::parse(&glb(), &mut no_files).unwrap();
    assert_eq!(m.triangle_count(), 4);
    assert_eq!(m.names(), ["Body", "Wing", "body", "wing"]);

    let body = m.select(Some("Body"), None);
    let xs: Vec<f32> = body.vertices.iter().map(|v| v.position[0]).collect();
    assert_eq!(xs, [-1.0, 1.0, 1.0, -1.0], "scaled 2x by its node");
    for v in &body.vertices {
        assert_eq!(v.normal, [0.0, 0.0, 1.0], "counter-clockwise faces +z");
    }
    // The child inherits the 2x scale: moved 1 * 2 along x, 1 wide * 2.
    let wing = m.select(Some("wing"), None);
    let (lo, hi) = wing
        .vertices
        .iter()
        .fold((f32::MAX, f32::MIN), |(lo, hi), v| {
            (lo.min(v.position[0]), hi.max(v.position[0]))
        });
    assert_eq!((lo, hi), (1.0, 3.0));

    let all = m.select(None, None);
    assert_eq!(all.indices.len(), 12);
    assert!(
        all.indices[6..].iter().all(|&i| i >= 4),
        "second part's indices offset"
    );
    assert!(m.select(Some("nope"), None).vertices.is_empty());
}

#[test]
fn fit_scales_centres_and_grounds() {
    let m = Model::parse(&glb(), &mut no_files).unwrap();
    // All of it spans x -1..3 and y -1..1: 4 wide.
    let fit = m.select(None, Some(2.0));
    let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
    for v in &fit.vertices {
        for k in 0..3 {
            lo[k] = lo[k].min(v.position[k]);
            hi[k] = hi[k].max(v.position[k]);
        }
    }
    assert_eq!((lo[0], hi[0]), (-1.0, 1.0), "2 wide, centred on x");
    assert_eq!((lo[1], hi[1]), (0.0, 1.0), "base at y = 0");
    assert!((fit.radius - 2f32.sqrt()).abs() < 1e-5, "{}", fit.radius);
}

#[test]
fn gltf_with_data_uri_or_file_buffers() {
    let bin = bin();
    let uri = format!("data:application/octet-stream;base64,{}", base64(&bin));
    let text = serde_json::to_vec(&doc(json!({"byteLength": bin.len(), "uri": uri}), 0)).unwrap();
    assert_eq!(
        Model::parse(&text, &mut no_files).unwrap().triangle_count(),
        4
    );

    let text =
        serde_json::to_vec(&doc(json!({"byteLength": bin.len(), "uri": "quad.bin"}), 0)).unwrap();
    let mut files = |uri: &str| {
        assert_eq!(uri, "quad.bin");
        Ok(bin.clone())
    };
    assert_eq!(Model::parse(&text, &mut files).unwrap().triangle_count(), 4);
    let e = Model::parse(&text, &mut no_files).unwrap_err();
    assert!(e.contains("quad.bin"), "{e}");
}

#[test]
fn rejects_broken_files() {
    assert!(Model::parse(b"glTF\x02\0\0\0", &mut no_files).is_err());
    assert!(Model::parse(b"{not json", &mut no_files).is_err());
    let mut d = doc(json!({"byteLength": 60}), 0);
    d["accessors"][1]["count"] = 600.into();
    let mut glb_bad = glb();
    // Same file, but indices that read past the buffer.
    let text = serde_json::to_vec(&d).unwrap();
    let e = Model::parse(&text, &mut no_files).unwrap_err();
    assert!(e.contains("buffer"), "{e}");
    glb_bad.truncate(30);
    assert!(Model::parse(&glb_bad, &mut no_files).is_err());
}

fn scene(src: &str, model: serde_json::Value) -> Scene {
    let mut model = model;
    model["src"] = src.into();
    serde_json::from_value(json!({
        "camera": {"position": [0, 0, 6], "fov": 40},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "post": {"vignette": 0, "grain": 0, "bloom": 0, "msaa": 1},
        "materials": {"ink": {"unlit": true, "color": "#ffffff"}},
        "nodes": {"plane": {"mesh": {"geometry": {"model": model}, "material": "ink"}}}
    }))
    .unwrap()
}

fn lit(img: &motion_sdk_render::Image) -> usize {
    (0..img.height)
        .flat_map(|y| (0..img.width).map(move |x| (x, y)))
        .filter(|&(x, y)| img.pixel(x, y)[0] > 128)
        .count()
}

#[test]
fn renders_once_loaded() {
    let src = "plane.glb";
    let s = scene(src, json!({"mesh": "Body"}));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let opts = RenderOptions::new(96, 96);
    assert_eq!(r.missing_models(), [src]);
    assert_eq!(
        lit(&r.render(0.0, opts).unwrap()),
        0,
        "nothing before it loads"
    );

    r.load_model(&s, src, &glb()).unwrap();
    assert!(r.missing_models().is_empty());
    let body = lit(&r.render(0.0, opts).unwrap());
    // A 2x2 square at 6 m, fov 40 contained 16:9 in a square frame: the
    // view is 7.8 m wide, so about 24 px.
    assert!((450..750).contains(&body), "body drawn: {body} px");

    let all = scene(src, json!({}));
    let mut r = common::renderer(&all).unwrap();
    r.load_model(&all, src, &glb()).unwrap();
    let both = lit(&r.render(0.0, opts).unwrap());
    assert!(both > body + 400, "body and wing: {both} px");

    let err = r.load_model(&all, src, b"nope").unwrap_err().to_string();
    assert!(err.starts_with("model:"), "{err}");
}

#[test]
fn load_models_reads_files_next_to_the_scene() {
    let dir = std::env::temp_dir().join(format!("motion-models-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("plane.glb"), glb()).unwrap();
    let s = scene("plane.glb", json!({"fit": 1}));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    assert!(r.load_models(&s, &dir).is_empty());
    assert!(r.missing_models().is_empty());
    // Fit to 1 m wide (0.5 m tall): about 8 x 4 px.
    let px = lit(&r.render(0.0, RenderOptions::new(64, 64)).unwrap());
    assert!((15..60).contains(&px), "{px} px");

    let s = scene("missing.glb", json!({}));
    let mut r = common::renderer(&s).unwrap();
    let errors = r.load_models(&s, &dir);
    assert_eq!(errors.len(), 1);
    assert!(
        errors[0].to_string().contains("missing.glb"),
        "{}",
        errors[0]
    );
    std::fs::remove_dir_all(&dir).ok();
}

/// A skinned two-bone strip (`.gltf` text, buffer embedded): a 0.2 m wide
/// strip from y = 0 to 2, skinned to "shoulder" (at the origin) and "elbow"
/// (at y = 1; the middle row is shared half and half, the top row follows
/// the elbow). Clip "wave" turns the elbow 90 degrees about z over 1 s.
fn skinned_arm() -> String {
    let f = |v: &[f32]| v.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<u8>>();
    let mut b = f(&[
        -0.1, 0.0, 0.0, 0.1, 0.0, 0.0, -0.1, 1.0, 0.0, 0.1, 1.0, 0.0, -0.1, 2.0, 0.0, 0.1, 2.0, 0.0,
    ]);
    for i in [0u16, 1, 3, 0, 3, 2, 2, 3, 5, 2, 5, 4] {
        b.extend(i.to_le_bytes());
    }
    b.extend([0u8, 1, 0, 0].repeat(6));
    for row in [0, 0, 1, 1, 2, 2] {
        b.extend(f(match row {
            0 => &[1.0, 0.0, 0.0, 0.0],
            1 => &[0.5, 0.5, 0.0, 0.0],
            _ => &[0.0, 1.0, 0.0, 0.0],
        }));
    }
    let ident = glam::Mat4::IDENTITY.to_cols_array();
    let elbow = glam::Mat4::from_translation(glam::Vec3::new(0.0, -1.0, 0.0)).to_cols_array();
    b.extend(f(&ident));
    b.extend(f(&elbow));
    b.extend(f(&[0.0, 1.0]));
    let h = std::f32::consts::FRAC_1_SQRT_2;
    b.extend(f(&[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, h, h]));
    assert_eq!(b.len(), 384);
    let view = |o: usize, l: usize| json!({"buffer": 0, "byteOffset": o, "byteLength": l});
    json!({
        "asset": {"version": "2.0"},
        "scenes": [{"nodes": [0, 1]}],
        "nodes": [
            {"name": "arm", "mesh": 0, "skin": 0},
            {"name": "shoulder", "children": [2]},
            {"name": "elbow", "translation": [0, 1, 0]}
        ],
        "meshes": [{"name": "Arm", "primitives": [{"attributes":
            {"POSITION": 0, "JOINTS_0": 2, "WEIGHTS_0": 3}, "indices": 1}]}],
        "skins": [{"joints": [1, 2], "inverseBindMatrices": 4}],
        "animations": [{"name": "wave",
            "samplers": [{"input": 5, "output": 6}],
            "channels": [{"sampler": 0, "target": {"node": 2, "path": "rotation"}}]}],
        "buffers": [{"byteLength": 384,
            "uri": format!("data:application/octet-stream;base64,{}", base64(&b))}],
        "bufferViews": [view(0, 72), view(72, 24), view(96, 24), view(120, 96),
            view(216, 128), view(344, 8), view(352, 32)],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 6, "type": "VEC3"},
            {"bufferView": 1, "componentType": 5123, "count": 12, "type": "SCALAR"},
            {"bufferView": 2, "componentType": 5121, "count": 6, "type": "VEC4"},
            {"bufferView": 3, "componentType": 5126, "count": 6, "type": "VEC4"},
            {"bufferView": 4, "componentType": 5126, "count": 2, "type": "MAT4"},
            {"bufferView": 5, "componentType": 5126, "count": 2, "type": "SCALAR"},
            {"bufferView": 6, "componentType": 5126, "count": 2, "type": "VEC4"}
        ]
    })
    .to_string()
}

#[test]
fn skinned_clip_bends_the_mesh() {
    let m = Model::parse(skinned_arm().as_bytes(), &mut no_files).unwrap();
    assert_eq!(m.clip_names(), ["wave"]);
    assert_eq!(m.clip(None), Some(0));
    assert_eq!(m.clip(Some("nope")), None);
    assert!((m.clip_duration(0) - 1.0).abs() < 1e-6);
    // The rest pose is the bind pose.
    let rest = m.select(None, None);
    assert_eq!(rest.vertices[5].position, [0.1, 2.0, 0.0]);
    let mut out = Vec::new();
    let top = |out: &Vec<motion_sdk_render::geometry::Vertex>| glam::Vec3::from(out[5].position);
    m.posed(None, None, 0, 0.0, true, &mut out);
    assert!(top(&out).distance(glam::Vec3::new(0.1, 2.0, 0.0)) < 1e-4);
    // At the end of the clip the elbow has turned 90 degrees: the top row
    // swings over to x = -1. Held (not looped) it stays there.
    m.posed(None, None, 0, 1.0, false, &mut out);
    assert!(
        top(&out).distance(glam::Vec3::new(-1.0, 1.1, 0.0)) < 1e-4,
        "{:?}",
        top(&out)
    );
    m.posed(None, None, 0, 5.0, false, &mut out);
    assert!(top(&out).distance(glam::Vec3::new(-1.0, 1.1, 0.0)) < 1e-4);
    // Looped, 1.5 s is half way: 45 degrees. The shoulder row never moves.
    m.posed(None, None, 0, 1.5, true, &mut out);
    let a = std::f32::consts::FRAC_PI_4;
    let want = glam::Vec3::new(0.1 * a.cos() - a.sin(), 1.0 + 0.1 * a.sin() + a.cos(), 0.0);
    assert!(top(&out).distance(want) < 1e-4, "{:?}", top(&out));
    assert_eq!(out[0].position, [-0.1, 0.0, 0.0]);
}

#[test]
fn reposing_rewrites_only_what_moved() {
    let m = Model::parse(skinned_arm().as_bytes(), &mut no_files).unwrap();
    let (mut prev, mut out, mut ranges) = (PoseCache::default(), Vec::new(), Vec::new());
    let mut full = Vec::new();
    // First call writes everything.
    m.posed_changed(
        None,
        None,
        (0, 0.25, true).into(),
        &no_morph,
        &mut prev,
        &mut out,
        Some(&mut ranges),
    );
    assert_eq!(ranges, [(0, out.len())]);
    // Same time again: nothing moved, nothing to upload.
    ranges.clear();
    m.posed_changed(
        None,
        None,
        (0, 0.25, true).into(),
        &no_morph,
        &mut prev,
        &mut out,
        Some(&mut ranges),
    );
    assert!(ranges.is_empty());
    // A new time re-poses the skinned part and matches a full pose.
    ranges.clear();
    m.posed_changed(
        None,
        None,
        (0, 0.75, true).into(),
        &no_morph,
        &mut prev,
        &mut out,
        Some(&mut ranges),
    );
    assert_eq!(ranges, [(0, out.len())]);
    m.posed(None, None, 0, 0.75, true, &mut full);
    assert_eq!(out, full);
}

#[test]
fn playing_clip_bends_the_rendered_model() {
    let src = "arm.gltf";
    let anim = json!({"animation": {"clip": "wave", "loop": false}});
    let s = scene(src, anim);
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    r.load_model(&s, src, skinned_arm().as_bytes()).unwrap();
    let opts = RenderOptions::new(96, 96);
    let left = |img: &motion_sdk_render::Image| {
        (0..img.height)
            .flat_map(|y| (0..44).map(move |x| (x, y)))
            .filter(|&(x, y)| img.pixel(x, y)[0] > 128)
            .count()
    };
    let rest = r.render(0.0, opts).unwrap();
    let bent = r.render(1.0, opts).unwrap();
    assert!(lit(&rest) > 40, "the arm draws: {} px", lit(&rest));
    assert_eq!(left(&rest), 0, "upright at the start");
    // At 1 s the forearm points along -x, into the left of the frame.
    assert!(left(&bent) > 8, "forearm swung left: {} px", left(&bent));
    // Held after the clip ends; scrubbing back restores the rest pose.
    assert_eq!(left(&r.render(3.0, opts).unwrap()), left(&bent));
    assert_eq!(left(&r.render(0.0, opts).unwrap()), 0);
}
