use motion_sdk_render::{Gpu, Output, Renderer};
use motion_sdk_spec::Scene;

/// A renderer, or `None` (skip) when no GPU adapter exists. CI sets
/// `MOTION_SDK_REQUIRE_GPU=1` so missing adapters fail loudly there. Every
/// test in a binary shares one device ([`Gpu::shared`]).
#[allow(dead_code)]
pub fn renderer(scene: &Scene) -> Option<Renderer> {
    match Gpu::shared() {
        Ok(gpu) => Some(Renderer::with_gpu(gpu, scene, Output::Headless)),
        Err(e) if std::env::var_os("MOTION_SDK_REQUIRE_GPU").is_none() => {
            eprintln!("skipping GPU test: {e}");
            None
        }
        Err(e) => panic!("{e}"),
    }
}

/// The shared device, or `None` (skip) like [`renderer`].
#[allow(dead_code)]
pub fn gpu() -> Option<Gpu> {
    match Gpu::shared() {
        Ok(gpu) => Some(gpu),
        Err(e) if std::env::var_os("MOTION_SDK_REQUIRE_GPU").is_none() => {
            eprintln!("skipping GPU test: {e}");
            None
        }
        Err(e) => panic!("{e}"),
    }
}

/// A glTF unit quad facing +z with UVs and one morph target, `lift`, that
/// raises its top edge by 1.
#[allow(dead_code)]
pub fn morph_quad() -> String {
    let f32s = |v: &[f32]| v.iter().flat_map(|f| f.to_le_bytes()).collect::<Vec<u8>>();
    let mut b = f32s(&[
        -0.5, -0.5, 0.0, 0.5, -0.5, 0.0, 0.5, 0.5, 0.0, -0.5, 0.5, 0.0,
    ]);
    b.extend(f32s(&[
        0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0,
    ])); // 48
    b.extend(f32s(&[0.0, 1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0])); // 96
    b.extend(f32s(&[
        0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0,
    ])); // 128
    b.extend([0u16, 1, 2, 0, 2, 3].iter().flat_map(|i| i.to_le_bytes())); // 176
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut uri = String::from("data:application/octet-stream;base64,");
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16
            | (*c.get(1).unwrap_or(&0) as u32) << 8
            | *c.get(2).unwrap_or(&0) as u32;
        for k in 0..4 {
            uri.push(if k <= c.len() {
                A[(n >> (18 - 6 * k) & 63) as usize] as char
            } else {
                '='
            });
        }
    }
    let view =
        |o: usize, l: usize| serde_json::json!({"buffer": 0, "byteOffset": o, "byteLength": l});
    let acc = |v: usize, t: &str, c: u32| serde_json::json!({"bufferView": v, "componentType": c, "count": if t == "SCALAR" { 6 } else { 4 }, "type": t});
    let mut pos = acc(0, "VEC3", 5126);
    pos["min"] = serde_json::json!([-0.5, -0.5, 0.0]);
    pos["max"] = serde_json::json!([0.5, 0.5, 0.0]);
    serde_json::json!({
        "asset": {"version": "2.0"},
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "face", "mesh": 0}],
        "meshes": [{
            "name": "Face",
            "extras": {"targetNames": ["lift"]},
            "primitives": [{
                "attributes": {"POSITION": 0, "TEXCOORD_0": 2, "NORMAL": 3},
                "indices": 4,
                "targets": [{"POSITION": 1}]
            }]
        }],
        "buffers": [{"byteLength": b.len(), "uri": uri}],
        "bufferViews": [view(0, 48), view(48, 48), view(96, 32), view(128, 48), view(176, 12)],
        "accessors": [pos, acc(1, "VEC3", 5126), acc(2, "VEC2", 5126), acc(3, "VEC3", 5126), acc(4, "SCALAR", 5123)]
    })
    .to_string()
}
