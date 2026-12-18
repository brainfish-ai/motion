//! A procedural capture for tests and demos: a head mesh with UVs and
//! ARKit-named morph targets (written as GLB), a ground-truth albedo
//! defined on the surface, neutral views rendered from the standard angles
//! (one with a slightly wrong nominal pose and 2D landmarks to correct it,
//! and per-view exposure differences), expression views with creases and
//! flushing in known regions, and a recipe tying them together. Everything
//! is generated from formulas: no downloads, no randomness.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use glam::DVec3;
use serde_json::json;

use crate::camera::{Cam, Orbit};
use crate::image::{to_srgb8, write_png, Channels};
use crate::mesh::HeadMesh;
use crate::raster::raster_tri;
use crate::recipe::{Angle, ViewSpec};
use crate::regions::{FaceFrame, Region};
use crate::{io_err, smoothstep, Error};

/// Fixture size.
#[derive(Debug, Clone, Copy)]
pub struct Options {
    /// Edge of every view image in pixels.
    pub image_size: u32,
    /// The recipe's map resolution.
    pub resolution: u32,
    /// Include the expression views.
    pub expressions: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            image_size: 384,
            resolution: 256,
            expressions: true,
        }
    }
}

const LAT0: f64 = -1.15;
const LAT1: f64 = 1.45;
const HY: f64 = 0.125;

fn g(x: f64) -> f64 {
    libm::exp(-x * x)
}

/// The head surface at longitude `theta` (0 = front, + toward the
/// subject's left) and latitude `phi`.
fn head_point(theta: f64, phi: f64) -> DVec3 {
    let y = HY * libm::sin(phi);
    let c = libm::pow(libm::cos(phi).max(0.0), 0.75);
    let (s, co) = (libm::sin(theta), libm::cos(theta));
    let (rx, rz) = (0.074, 0.092);
    let base = 1.0 / ((s / rx) * (s / rx) + (co / rz) * (co / rz)).sqrt();
    let jaw = 1.0 - 0.12 * smoothstep(-0.03, -0.11, y);
    let front = smoothstep(1.3, 0.8, theta.abs());
    let feat = front
        * (0.02 * g(theta / 0.11) * g((y + 0.02) / 0.026)
            + 0.005 * g(theta / 0.5) * g((y - 0.032) / 0.01)
            - 0.006 * g((theta.abs() - 0.36) / 0.12) * g((y - 0.018) / 0.014)
            + 0.006 * g(theta / 0.28) * g((y + 0.055) / 0.012)
            + 0.006 * g(theta / 0.25) * g((y + 0.094) / 0.015));
    let r = base * c * jaw + feat * c;
    DVec3::new(r * s, y, r * co)
}

fn phi_of(y: f64) -> f64 {
    libm::asin((y / HY).clamp(-1.0, 1.0))
}

/// Model-space landmarks of the fixture head.
pub fn landmarks() -> BTreeMap<String, [f64; 3]> {
    let at = |t: f64, y: f64| head_point(t, phi_of(y)).to_array();
    let mut m = BTreeMap::new();
    m.insert("eye_left".into(), at(0.36, 0.018));
    m.insert("eye_right".into(), at(-0.36, 0.018));
    m.insert("nose_tip".into(), at(0.0, -0.02));
    m.insert("mouth_left".into(), at(0.3, -0.055));
    m.insert("mouth_right".into(), at(-0.3, -0.055));
    m.insert("chin".into(), at(0.0, -0.1));
    m.insert("ear_left".into(), [EAR_X, EAR_Y, EAR_Z]);
    m.insert("ear_right".into(), [-EAR_X, EAR_Y, EAR_Z]);
    m
}

const EAR_X: f64 = 0.0805;
const EAR_Y: f64 = 0.005;
const EAR_Z: f64 = -0.008;

/// The fixture mesh and its morph target deltas (by ARKit name).
pub fn head() -> (HeadMesh, Vec<(String, Vec<DVec3>)>) {
    let (nt, np) = (128usize, 72usize);
    let mut positions = Vec::new();
    let mut uvs = Vec::new();
    let mut tris = Vec::new();
    for j in 0..=np {
        let phi = LAT1 - (LAT1 - LAT0) * j as f64 / np as f64;
        for i in 0..=nt {
            let theta = -std::f64::consts::PI + std::f64::consts::TAU * i as f64 / nt as f64;
            positions.push(head_point(theta, phi));
            uvs.push([
                0.01 + 0.78 * i as f64 / nt as f64,
                0.02 + 0.96 * j as f64 / np as f64,
            ]);
        }
    }
    let row = nt + 1;
    for j in 0..np {
        for i in 0..nt {
            let a = (j * row + i) as u32;
            let b = a + 1;
            let c = a + row as u32;
            let d = c + 1;
            // Rows run top to bottom and columns toward +theta, so this
            // winding faces outward.
            tris.push([a, c, b]);
            tris.push([b, c, d]);
        }
    }
    // Ears: thin elliptical flaps, an outer and an inner sheet each, with
    // their own UV islands.
    let islands = [[0.02, 0.24], [0.26, 0.48], [0.5, 0.72], [0.74, 0.96]];
    for (k, (sx, offset)) in [(1.0, 0.0), (1.0, -0.0025), (-1.0, 0.0), (-1.0, -0.0025)]
        .into_iter()
        .enumerate()
    {
        let base = positions.len() as u32;
        let x = sx * (EAR_X + offset);
        let (v0, v1) = (islands[k][0], islands[k][1]);
        let (uc, vc) = (0.9, (v0 + v1) * 0.5);
        positions.push(DVec3::new(x, EAR_Y, EAR_Z));
        uvs.push([uc, vc]);
        let seg = 24;
        for s in 0..seg {
            let a = std::f64::consts::TAU * s as f64 / seg as f64;
            let (ca, sa) = (libm::cos(a), libm::sin(a));
            positions.push(DVec3::new(x, EAR_Y + 0.029 * sa, EAR_Z + 0.017 * ca));
            uvs.push([uc + 0.07 * ca, vc - 0.105 * sa]);
        }
        let inner = offset != 0.0;
        for s in 0..seg as u32 {
            let (a, b) = (base + 1 + s, base + 1 + (s + 1) % seg as u32);
            // Outer sheets face away from the head, inner ones toward it.
            if (sx > 0.0) != inner {
                tris.push([base, b, a]);
            } else {
                tris.push([base, a, b]);
            }
        }
    }
    let mut mesh = HeadMesh {
        normals: vec![DVec3::Z; positions.len()],
        positions,
        uvs,
        tris,
    };
    mesh.recompute_normals();
    let lm = landmarks();
    let corner = |k: &str| DVec3::from_array(lm[k]);
    let falloff = |p: DVec3, c: DVec3, r: f64| g((p - c).length() / r);
    let smile = |side: f64| -> Vec<DVec3> {
        let c = corner(if side > 0.0 {
            "mouth_left"
        } else {
            "mouth_right"
        });
        mesh.positions
            .iter()
            .map(|p| DVec3::new(0.002 * side, 0.004, -0.002) * falloff(*p, c, 0.014))
            .collect()
    };
    let brow_c = (corner("eye_left") + corner("eye_right")) * 0.5 + DVec3::new(0.0, 0.02, 0.0);
    let brow: Vec<DVec3> = mesh
        .positions
        .iter()
        .map(|p| DVec3::new(0.0, 0.003, 0.0) * falloff(*p, brow_c, 0.02))
        .collect();
    let morphs = vec![
        ("browInnerUp".to_string(), brow),
        ("mouthSmileLeft".to_string(), smile(1.0)),
        ("mouthSmileRight".to_string(), smile(-1.0)),
    ];
    (mesh, morphs)
}

fn hash3(x: i64, y: i64, z: i64) -> f64 {
    let mut h = (x as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ (y as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F)
        ^ (z as u64).wrapping_mul(0x1656_67B1_9E37_79F9);
    h ^= h >> 31;
    h = h.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h ^= h >> 29;
    (h >> 11) as f64 / (1u64 << 53) as f64 * 2.0 - 1.0
}

/// Smooth value noise in -1..1 with `cell`-sized lattice cells.
fn value_noise(p: DVec3, cell: f64) -> f64 {
    let q = p / cell;
    let (fx, fy, fz) = (q.x.floor(), q.y.floor(), q.z.floor());
    let (ix, iy, iz) = (fx as i64, fy as i64, fz as i64);
    let s = |t: f64| t * t * (3.0 - 2.0 * t);
    let (tx, ty, tz) = (s(q.x - fx), s(q.y - fy), s(q.z - fz));
    let mut acc = 0.0;
    for dz in 0..2 {
        for dy in 0..2 {
            for dx in 0..2 {
                let wx = if dx == 0 { 1.0 - tx } else { tx };
                let wy = if dy == 0 { 1.0 - ty } else { ty };
                let wz = if dz == 0 { 1.0 - tz } else { tz };
                acc += wx * wy * wz * hash3(ix + dx, iy + dy, iz + dz);
            }
        }
    }
    acc
}

fn mix(a: [f64; 3], b: [f64; 3], t: f64) -> [f64; 3] {
    [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
    ]
}

/// Which expression an albedo is for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Look {
    Neutral,
    Smile,
    BrowRaise,
    Frown,
}

/// Ground-truth linear albedo at a rest-pose surface point.
pub fn albedo(frame: &FaceFrame, p: DVec3, n: DVec3, look: Look) -> [f64; 3] {
    let m = frame.masks(p, n);
    let q = frame.local(p);
    let low = 1.0
        + 0.06 * libm::sin(23.0 * p.x + 1.3) * libm::sin(19.0 * p.y)
        + 0.04 * libm::sin(31.0 * p.z + 0.7);
    let fine = 1.0 + 0.07 * value_noise(p, 0.004) + 0.035 * value_noise(p, 0.002);
    let mut c = [0.5 * low * fine, 0.33 * low * fine, 0.26 * low * fine];
    let cheeks = (m.get(Region::CheekLeft) + m.get(Region::CheekRight)) as f64;
    c[0] += 0.04 * cheeks;
    let ears = (m.get(Region::EarLeft) + m.get(Region::EarRight)) as f64;
    c = mix(c, [0.55, 0.3, 0.25], 0.5 * ears.min(1.0));
    c = mix(
        c,
        [0.42 * fine, 0.15 * fine, 0.14 * fine],
        m.get(Region::Lips) as f64,
    );
    let front = smoothstep(-0.3, 0.2, frame.local_dir(n).z);
    for s in [1.0, -1.0] {
        let brow = g((q.x - s * 0.5) / 0.32) * g((q.y - 0.33) / 0.07) * front;
        c = mix(c, [0.1, 0.07, 0.05], 0.85 * brow);
        let (ex, ey) = ((q.x - s * 0.5) / 0.2, q.y / 0.11);
        let eye = 1.0 - smoothstep(0.8, 1.0, (ex * ex + ey * ey).sqrt());
        c = mix(c, [0.72, 0.7, 0.68], eye * front);
        let ix = q.x - s * 0.5;
        let iris = 1.0 - smoothstep(0.07, 0.09, (ix * ix + q.y * q.y).sqrt());
        c = mix(c, [0.1, 0.07, 0.04], iris * front);
    }
    let crease = |amount: f64| (1.0 - amount).clamp(0.0, 1.0);
    match look {
        Look::Neutral => {}
        Look::Smile => {
            for (s, crows, naso, cheek) in [
                (
                    1.0,
                    Region::CrowsFeetLeft,
                    Region::NasolabialLeft,
                    Region::CheekLeft,
                ),
                (
                    -1.0,
                    Region::CrowsFeetRight,
                    Region::NasolabialRight,
                    Region::CheekRight,
                ),
            ] {
                let (dx, dy) = ((q.x - s * 0.66) * s, q.y + 0.02);
                let d = (dx * dx + dy * dy).sqrt();
                let a = libm::atan2(dy, dx);
                let lines = libm::pow(0.5 + 0.5 * libm::cos(a * 14.0), 16.0)
                    * smoothstep(0.08, 0.16, d)
                    * (1.0 - smoothstep(0.3, 0.42, d));
                let nm = m.get(naso) as f64;
                let k = crease(0.45 * lines * m.get(crows) as f64 + 0.35 * nm * nm);
                c = c.map(|v| v * k);
                let flush = m.get(cheek) as f64;
                c = [
                    c[0] + 0.05 * flush,
                    c[1] - 0.01 * flush,
                    c[2] - 0.01 * flush,
                ];
            }
        }
        Look::BrowRaise => {
            let lines = libm::pow(
                0.5 + 0.5 * libm::cos(std::f64::consts::TAU * (q.y - 0.5) / 0.13),
                14.0,
            );
            let k = crease(0.4 * lines * m.get(Region::Forehead) as f64);
            c = c.map(|v| v * k);
        }
        Look::Frown => {
            let lines = g((q.x.abs() - 0.07) / 0.022);
            let k = crease(0.45 * lines * m.get(Region::Glabella) as f64);
            c = c.map(|v| v * k);
        }
    }
    c.map(|v| v.clamp(0.0, 1.0))
}

/// Render `geom` (posed) from `cam`, shading each pixel with the albedo at
/// the matching rest-pose point, 2x2 supersampled, into sRGB8 RGB.
pub fn render(
    geom: &HeadMesh,
    rest: &HeadMesh,
    frame: &FaceFrame,
    cam: &Cam,
    look: Look,
    exposure: f64,
) -> Vec<u8> {
    let (w, h) = (cam.w as usize, cam.h as usize);
    let (sw, sh) = (w * 2, h * 2);
    let mut zbuf = vec![f64::INFINITY; sw * sh];
    let mut hit: Vec<Option<(usize, [f64; 3])>> = vec![None; sw * sh];
    let proj: Vec<Option<[f64; 3]>> = geom.positions.iter().map(|p| cam.project(*p)).collect();
    for (ti, t) in geom.tris.iter().enumerate() {
        let [Some(a), Some(b), Some(c)] = t.map(|i| proj[i as usize]) else {
            continue;
        };
        let iz = [1.0 / a[2], 1.0 / b[2], 1.0 / c[2]];
        raster_tri(
            [a[0] * 2.0, a[1] * 2.0],
            [b[0] * 2.0, b[1] * 2.0],
            [c[0] * 2.0, c[1] * 2.0],
            sw as u32,
            sh as u32,
            |x, y, l| {
                let s = l[0] * iz[0] + l[1] * iz[1] + l[2] * iz[2];
                let z = 1.0 / s;
                let i = y as usize * sw + x as usize;
                if z < zbuf[i] {
                    zbuf[i] = z;
                    let bary = [l[0] * iz[0] / s, l[1] * iz[1] / s, l[2] * iz[2] / s];
                    hit[i] = Some((ti, bary));
                }
            },
        );
    }
    let bg = [0.18, 0.18, 0.18];
    let mut out = vec![0u8; w * h * 3];
    for y in 0..h {
        for x in 0..w {
            let mut acc = [0.0f64; 3];
            for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                let c = match hit[(y * 2 + dy) * sw + x * 2 + dx] {
                    Some((t, b)) => {
                        let (p, n) = rest.surface(t, b);
                        albedo(frame, p, n, look).map(|v| v * exposure)
                    }
                    None => bg,
                };
                for k in 0..3 {
                    acc[k] += c[k] * 0.25;
                }
            }
            for k in 0..3 {
                out[(y * w + x) * 3 + k] = to_srgb8(acc[k] as f32);
            }
        }
    }
    out
}

/// A minimal GLB: one mesh with positions, normals, UVs, indices and
/// morph targets named in `extras.targetNames`.
pub fn glb(mesh: &HeadMesh, morphs: &[(String, Vec<DVec3>)]) -> Vec<u8> {
    let mut bin: Vec<u8> = Vec::new();
    let mut views = Vec::new();
    let mut accessors = Vec::new();
    let mut push_vec3 = |bin: &mut Vec<u8>, data: &[DVec3], views: &mut Vec<serde_json::Value>| {
        let offset = bin.len();
        let (mut lo, mut hi) = ([f32::MAX; 3], [f32::MIN; 3]);
        for v in data {
            for (k, c) in v.to_array().iter().enumerate() {
                let f = *c as f32;
                lo[k] = lo[k].min(f);
                hi[k] = hi[k].max(f);
                bin.extend_from_slice(&f.to_le_bytes());
            }
        }
        views.push(json!({ "buffer": 0, "byteOffset": offset, "byteLength": data.len() * 12 }));
        accessors.push(json!({
            "bufferView": views.len() - 1, "componentType": 5126, "count": data.len(),
            "type": "VEC3", "min": lo, "max": hi
        }));
        accessors.len() - 1
    };
    let pos = push_vec3(&mut bin, &mesh.positions, &mut views);
    let nrm = push_vec3(&mut bin, &mesh.normals, &mut views);
    let targets: Vec<usize> = morphs
        .iter()
        .map(|(_, d)| push_vec3(&mut bin, d, &mut views))
        .collect();
    let uv_off = bin.len();
    for uv in &mesh.uvs {
        bin.extend_from_slice(&(uv[0] as f32).to_le_bytes());
        bin.extend_from_slice(&(uv[1] as f32).to_le_bytes());
    }
    views.push(json!({ "buffer": 0, "byteOffset": uv_off, "byteLength": mesh.uvs.len() * 8 }));
    accessors.push(json!({
        "bufferView": views.len() - 1, "componentType": 5126, "count": mesh.uvs.len(), "type": "VEC2"
    }));
    let uv = accessors.len() - 1;
    let idx_off = bin.len();
    for t in &mesh.tris {
        for i in t {
            bin.extend_from_slice(&i.to_le_bytes());
        }
    }
    views.push(json!({ "buffer": 0, "byteOffset": idx_off, "byteLength": mesh.tris.len() * 12 }));
    accessors.push(json!({
        "bufferView": views.len() - 1, "componentType": 5125, "count": mesh.tris.len() * 3, "type": "SCALAR"
    }));
    let idx = accessors.len() - 1;
    let names: Vec<&str> = morphs.iter().map(|(n, _)| n.as_str()).collect();
    let gltf = json!({
        "asset": { "version": "2.0", "generator": "motion-sdk-photogrammetry fixture" },
        "scene": 0,
        "scenes": [{ "nodes": [0] }],
        "nodes": [{ "mesh": 0, "name": "head" }],
        "meshes": [{
            "name": "head",
            "primitives": [{
                "attributes": { "POSITION": pos, "NORMAL": nrm, "TEXCOORD_0": uv },
                "indices": idx,
                "targets": targets.iter().map(|t| json!({ "POSITION": t })).collect::<Vec<_>>(),
            }],
            "weights": vec![0.0; morphs.len()],
            "extras": { "targetNames": names },
        }],
        "accessors": accessors,
        "bufferViews": views,
        "buffers": [{ "byteLength": bin.len() }],
    });
    let mut json_bytes = serde_json::to_vec(&gltf).expect("gltf serialises");
    while json_bytes.len() % 4 != 0 {
        json_bytes.push(b' ');
    }
    while bin.len() % 4 != 0 {
        bin.push(0);
    }
    let total = 12 + 8 + json_bytes.len() + 8 + bin.len();
    let mut out = Vec::with_capacity(total);
    out.extend_from_slice(b"glTF");
    out.extend_from_slice(&2u32.to_le_bytes());
    out.extend_from_slice(&(total as u32).to_le_bytes());
    out.extend_from_slice(&(json_bytes.len() as u32).to_le_bytes());
    out.extend_from_slice(b"JSON");
    out.extend_from_slice(&json_bytes);
    out.extend_from_slice(&(bin.len() as u32).to_le_bytes());
    out.extend_from_slice(b"BIN\0");
    out.extend_from_slice(&bin);
    out
}

/// Apply morph deltas.
pub fn posed(
    mesh: &HeadMesh,
    morphs: &[(String, Vec<DVec3>)],
    weights: &BTreeMap<String, f32>,
) -> HeadMesh {
    let mut out = mesh.clone();
    for (name, d) in morphs {
        let w = weights.get(name).copied().unwrap_or(0.0) as f64;
        if w != 0.0 {
            for (p, dp) in out.positions.iter_mut().zip(d) {
                *p += *dp * w;
            }
        }
    }
    out.recompute_normals();
    out
}

struct Shot {
    angle: Angle,
    /// The pose the image is actually rendered from, when it differs from
    /// the angle's nominal one (the recipe then gives 2D landmarks).
    truth: Option<(f64, f64)>,
    exposure: f64,
}

const SHOTS: [Shot; 6] = [
    Shot {
        angle: Angle::Front,
        truth: None,
        exposure: 1.0,
    },
    Shot {
        angle: Angle::ThreeQuarterLeft,
        truth: Some((42.5, 1.5)),
        exposure: 1.06,
    },
    Shot {
        angle: Angle::ThreeQuarterRight,
        truth: None,
        exposure: 0.95,
    },
    Shot {
        angle: Angle::ProfileLeft,
        truth: None,
        exposure: 1.0,
    },
    Shot {
        angle: Angle::ProfileRight,
        truth: None,
        exposure: 1.03,
    },
    Shot {
        angle: Angle::ChinUp,
        truth: None,
        exposure: 0.97,
    },
];

/// Write the fixture into `dir` (`head.glb`, `views/*.png`,
/// `recipe.json`) and return the recipe's path.
pub fn write(dir: &Path, opts: &Options) -> Result<PathBuf, Error> {
    std::fs::create_dir_all(dir.join("views")).map_err(|e| io_err(dir, e))?;
    let (mesh, morphs) = head();
    std::fs::write(dir.join("head.glb"), glb(&mesh, &morphs))
        .map_err(|e| io_err(&dir.join("head.glb"), e))?;
    let lm = landmarks();
    let frame = FaceFrame::new(&lm).expect("fixture landmarks form a frame");
    let (lo, hi) = mesh.bounds();
    let height = hi.y - lo.y;
    let p = |k: &str| DVec3::from_array(lm[k]);
    let target =
        ((p("eye_left") + p("eye_right")) * 0.5 + (p("mouth_left") + p("mouth_right")) * 0.5) * 0.5;
    let size = opts.image_size;
    let mut cams = BTreeMap::new();
    let mut views_json = Vec::new();
    for shot in &SHOTS {
        let spec = ViewSpec {
            angle: Some(shot.angle),
            ..Default::default()
        };
        let mut orbit: Orbit = spec.orbit(target, height);
        if let Some((yaw, pitch)) = shot.truth {
            orbit.yaw = yaw;
            orbit.pitch = pitch;
        }
        let cam = Cam::new(&orbit.pose(spec.fov(), None, size, size));
        let img = render(&mesh, &mesh, &frame, &cam, Look::Neutral, shot.exposure);
        let file = format!("views/{}.png", shot.angle.name());
        write_png(&dir.join(&file), size, size, Channels::Rgb, &img)?;
        let mut v = json!({ "angle": shot.angle.name(), "image": file });
        if shot.truth.is_some() {
            let pts: BTreeMap<&String, [f64; 2]> = lm
                .iter()
                .filter(|(k, _)| k.as_str() != "ear_right")
                .filter_map(|(k, pt)| {
                    let q = cam.project(DVec3::from_array(*pt))?;
                    Some((
                        k,
                        [
                            (q[0] * 100.0).round() / 100.0,
                            (q[1] * 100.0).round() / 100.0,
                        ],
                    ))
                })
                .collect();
            v["landmarks"] = json!(pts);
        }
        views_json.push(v);
        cams.insert(shot.angle.name(), (cam, shot.exposure));
    }
    let mut expressions = Vec::new();
    if opts.expressions {
        type Shoot<'a> = (&'a str, Look, &'a [(&'a str, f32)], &'a [&'a str]);
        let list: [Shoot; 3] = [
            (
                "smile",
                Look::Smile,
                &[("mouthSmileLeft", 1.0), ("mouthSmileRight", 1.0)],
                &["front", "three_quarter_left"],
            ),
            (
                "brow_raise",
                Look::BrowRaise,
                &[
                    ("browInnerUp", 1.0),
                    ("browOuterUpLeft", 1.0),
                    ("browOuterUpRight", 1.0),
                ],
                &["front"],
            ),
            (
                "frown",
                Look::Frown,
                &[("browDownLeft", 1.0), ("browDownRight", 1.0)],
                &["front"],
            ),
        ];
        for (name, look, weights, shots) in list {
            let weights: BTreeMap<String, f32> =
                weights.iter().map(|(k, v)| (k.to_string(), *v)).collect();
            let geom = posed(&mesh, &morphs, &weights);
            let mut views = Vec::new();
            for view in shots {
                let (cam, exposure) = &cams[view];
                let img = render(&geom, &mesh, &frame, cam, look, *exposure);
                let file = format!("views/{name}_{view}.png");
                write_png(&dir.join(&file), size, size, Channels::Rgb, &img)?;
                views.push(json!({ "view": view, "image": file }));
            }
            expressions.push(json!({ "name": name, "weights": weights, "views": views }));
        }
    }
    let mut recipe = json!({
        "name": "fixture",
        "seed": 7,
        "resolution": opts.resolution,
        "mesh": { "src": "head.glb", "landmarks": lm },
        "views": views_json,
        "output": { "dir": "out" },
    });
    if !expressions.is_empty() {
        recipe["expressions"] = json!(expressions);
    }
    let path = dir.join("recipe.json");
    let mut text = serde_json::to_string_pretty(&recipe).expect("recipe serialises");
    text.push('\n');
    std::fs::write(&path, text).map_err(|e| io_err(&path, e))?;
    Ok(path)
}
