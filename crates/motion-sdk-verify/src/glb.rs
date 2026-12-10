//! Bounds of an inline glTF binary (a `data:` URI `model`) from its
//! position accessors' min and max and its node transforms, without
//! loading the mesh: enough for framing, void and clearance checks.

use glam::{Mat4, Quat, Vec3};
use serde_json::Value;

/// Local box of a `model` geometry, `fit` applied like the renderer does.
/// `None` for files on disk or URLs, and for anything unreadable.
pub fn model_bounds(m: &motion_sdk_spec::Model) -> Option<[Vec3; 2]> {
    let json = glb_json(&data_uri(&m.src)?)?;
    let nodes = json["nodes"].as_array()?;
    let roots: Vec<usize> = match json["scenes"]
        .get(json["scene"].as_u64().unwrap_or(0) as usize)
        .and_then(|s| s["nodes"].as_array())
    {
        Some(r) => r
            .iter()
            .filter_map(|i| i.as_u64())
            .map(|i| i as usize)
            .collect(),
        None => {
            let kids: Vec<u64> = nodes
                .iter()
                .flat_map(|n| n["children"].as_array().into_iter().flatten())
                .filter_map(Value::as_u64)
                .collect();
            (0..nodes.len())
                .filter(|i| !kids.contains(&(*i as u64)))
                .collect()
        }
    };
    let (mut lo, mut hi) = (Vec3::INFINITY, Vec3::NEG_INFINITY);
    let mut stack: Vec<(usize, Mat4, usize)> =
        roots.into_iter().map(|i| (i, Mat4::IDENTITY, 0)).collect();
    while let Some((i, parent, depth)) = stack.pop() {
        let Some(node) = nodes.get(i) else { continue };
        if depth > 64 {
            continue;
        }
        let world = parent * local(node);
        if let Some(mesh) = node["mesh"]
            .as_u64()
            .and_then(|k| json["meshes"].get(k as usize))
        {
            let picked = m.mesh.as_deref().is_none_or(|want| {
                node["name"].as_str() == Some(want) || mesh["name"].as_str() == Some(want)
            });
            for prim in mesh["primitives"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|_| picked)
            {
                let Some([a, b]) = prim["attributes"]["POSITION"]
                    .as_u64()
                    .and_then(|k| json["accessors"].get(k as usize))
                    .and_then(accessor_box)
                else {
                    continue;
                };
                for c in 0..8 {
                    let p = Vec3::new(
                        if c & 1 == 0 { a.x } else { b.x },
                        if c & 2 == 0 { a.y } else { b.y },
                        if c & 4 == 0 { a.z } else { b.z },
                    );
                    let w = world.transform_point3(p);
                    lo = lo.min(w);
                    hi = hi.max(w);
                }
            }
        }
        for k in node["children"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_u64)
        {
            stack.push((k as usize, world, depth + 1));
        }
    }
    if !lo.x.is_finite() {
        return None;
    }
    if let Some(fit) = m.fit {
        let s = fit / (hi - lo).max_element().max(1e-6);
        let c = Vec3::new((lo.x + hi.x) * 0.5, lo.y, (lo.z + hi.z) * 0.5);
        return Some([(lo - c) * s, (hi - c) * s]);
    }
    Some([lo, hi])
}

fn local(node: &Value) -> Mat4 {
    let f = |v: &Value, n: usize| -> Option<Vec<f32>> {
        let a: Vec<f32> = v
            .as_array()?
            .iter()
            .filter_map(|x| x.as_f64())
            .map(|x| x as f32)
            .collect();
        (a.len() == n).then_some(a)
    };
    if let Some(m) = f(&node["matrix"], 16) {
        return Mat4::from_cols_slice(&m);
    }
    let t = f(&node["translation"], 3).map_or(Vec3::ZERO, |v| Vec3::from_slice(&v));
    let r = f(&node["rotation"], 4).map_or(Quat::IDENTITY, |v| Quat::from_slice(&v).normalize());
    let s = f(&node["scale"], 3).map_or(Vec3::ONE, |v| Vec3::from_slice(&v));
    Mat4::from_scale_rotation_translation(s, r, t)
}

/// An accessor's min and max. Quantized (normalized integer) positions
/// whose min and max are stored as raw integers are dequantized.
fn accessor_box(acc: &Value) -> Option<[Vec3; 2]> {
    let v = |key: &str| -> Option<Vec3> {
        let a: Vec<f32> = acc[key]
            .as_array()?
            .iter()
            .filter_map(|x| x.as_f64())
            .map(|x| x as f32)
            .collect();
        (a.len() >= 3).then(|| Vec3::new(a[0], a[1], a[2]))
    };
    let (mut lo, mut hi) = (v("min")?, v("max")?);
    if acc["normalized"].as_bool() == Some(true) && lo.abs().max(hi.abs()).max_element() > 1.0 {
        let full = match acc["componentType"].as_u64() {
            Some(5120) => 127.0,
            Some(5121) => 255.0,
            Some(5122) => 32767.0,
            Some(5123) => 65535.0,
            _ => 1.0,
        };
        lo /= full;
        hi /= full;
    }
    Some([lo, hi])
}

/// The JSON chunk of a GLB.
fn glb_json(b: &[u8]) -> Option<Value> {
    let u32_at = |i: usize| Some(u32::from_le_bytes(b.get(i..i + 4)?.try_into().ok()?));
    if b.get(..4)? != b"glTF" || u32_at(16)? != 0x4E4F_534A {
        return None;
    }
    let len = u32_at(12)? as usize;
    serde_json::from_slice(b.get(20..20 + len)?).ok()
}

/// The bytes of a base64 `data:` URI.
fn data_uri(src: &str) -> Option<Vec<u8>> {
    let rest = src.strip_prefix("data:")?;
    let (head, body) = rest.split_once(',')?;
    if !head.ends_with(";base64") {
        return None;
    }
    let val = |c: u8| -> Option<u32> {
        Some(match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return None,
        } as u32)
    };
    let mut out = Vec::with_capacity(body.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0);
    for &c in body.as_bytes() {
        if c == b'=' {
            break;
        }
        let Some(v) = val(c) else {
            if c.is_ascii_whitespace() {
                continue;
            }
            return None;
        };
        acc = (acc << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
            acc &= (1 << bits) - 1;
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A GLB holding only its JSON chunk.
    pub(crate) fn glb(json: &str) -> String {
        let mut j = json.as_bytes().to_vec();
        while j.len() % 4 != 0 {
            j.push(b' ');
        }
        let mut b = b"glTF".to_vec();
        b.extend(2u32.to_le_bytes());
        b.extend((20 + j.len() as u32).to_le_bytes());
        b.extend((j.len() as u32).to_le_bytes());
        b.extend(0x4E4F_534Au32.to_le_bytes());
        b.extend(j);
        const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut s = String::from("data:model/gltf-binary;base64,");
        for c in b.chunks(3) {
            let n = c
                .iter()
                .enumerate()
                .fold(0u32, |n, (i, &x)| n | (x as u32) << (16 - 8 * i));
            for i in 0..4 {
                s.push(if i <= c.len() {
                    A[(n >> (18 - 6 * i) & 63) as usize] as char
                } else {
                    '='
                });
            }
        }
        s
    }

    fn model(src: String, fit: Option<f32>) -> motion_sdk_spec::Model {
        serde_json::from_value(serde_json::json!({"src": src, "fit": fit})).unwrap()
    }

    #[test]
    fn quantized_positions_take_the_node_transform() {
        // How the modelling kit writes a quantized mesh: positions in
        // [-1, 1], the real centre and half size on the node.
        let src = glb(
            r#"{"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],
            "nodes":[{"mesh":0,"translation":[0,0.03,0],"scale":[0.17,0.14,0.1]}],
            "meshes":[{"primitives":[{"attributes":{"POSITION":0}}]}],
            "accessors":[{"componentType":5122,"normalized":true,"count":3,"type":"VEC3",
                "min":[-1,-1,-1],"max":[1,1,1]}]}"#,
        );
        let [lo, hi] = model_bounds(&model(src.clone(), None)).unwrap();
        assert!((lo - Vec3::new(-0.17, -0.11, -0.1)).length() < 1e-5, "{lo}");
        assert!((hi - Vec3::new(0.17, 0.17, 0.1)).length() < 1e-5, "{hi}");
        // `fit` scales the largest side to it, base on y = 0.
        let [lo, hi] = model_bounds(&model(src, Some(0.68))).unwrap();
        assert!(
            (hi.x - lo.x - 0.68).abs() < 1e-5 && lo.y.abs() < 1e-6,
            "{lo} {hi}"
        );
    }

    #[test]
    fn files_and_junk_have_no_bounds() {
        assert!(model_bounds(&model("hero.glb".into(), None)).is_none());
        assert!(model_bounds(&model("data:model/gltf-binary;base64,AAAA".into(), None)).is_none());
    }
}
