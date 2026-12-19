//! Procedural and inline-GLB triangle mesh extraction for `collider: "convex"`
//! and `collider: "mesh"` bodies. Kept inside `motion-sdk-core` so physics
//! bakes work standalone (tests, CLI, verify, benchmarks, browser) without a
//! dependency on the renderer.

use std::f32::consts::{PI, TAU};

use glam::Vec3;
use motion_sdk_spec::{Geometry, Model};

/// Raw triangle mesh in local space.
#[derive(Debug, Clone)]
pub struct ColliderMesh {
    pub vertices: Vec<Vec3>,
    pub triangles: Vec<[u32; 3]>,
}

/// Externally parsed model meshes keyed by `Model.src` (supplied by the
/// renderer when a file or URL `.glb`/`.gltf` finishes loading).
#[derive(Debug, Clone, Default)]
pub struct ExternalMeshes(Vec<(String, ColliderMesh)>);

impl ExternalMeshes {
    pub fn new() -> Self {
        Self(Vec::new())
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn get(&self, src: &str) -> Option<&ColliderMesh> {
        self.0.iter().find(|(k, _)| k == src).map(|(_, v)| v)
    }

    pub fn insert(&mut self, src: String, mesh: ColliderMesh) {
        if let Some((_, existing)) = self.0.iter_mut().find(|(k, _)| k == &src) {
            *existing = mesh;
        } else {
            self.0.push((src, mesh));
        }
    }
}

/// Extract scaled local-space vertices and triangle indices for `g`.
/// `for_convex` allows coarser procedural sampling when only a convex hull is
/// needed; `for_convex == false` keeps exact visual triangulation (e.g. terrain).
pub(crate) fn extract_geometry(
    g: &Geometry,
    scale: Vec3,
    for_convex: bool,
    external: &ExternalMeshes,
) -> Option<ColliderMesh> {
    let mut mesh = match *g {
        Geometry::Box { size } => box_mesh(Vec3::from(size)),
        Geometry::RoundedBox { size, radius } => {
            rounded_box_mesh(Vec3::from(size), radius, if for_convex { 4 } else { 8 })
        }
        Geometry::Sphere { radius, segments } => {
            let seg = segments.clamp(4, if for_convex { 16 } else { 32 });
            sphere_mesh(radius, seg)
        }
        Geometry::Plane { size } => plane_mesh(size),
        Geometry::Cylinder {
            radius,
            height,
            segments,
        } => {
            let seg = segments.clamp(3, if for_convex { 24 } else { 48 });
            lathe_mesh(radius, radius, height, seg)
        }
        Geometry::Cone {
            radius,
            height,
            segments,
        } => {
            let seg = segments.clamp(3, if for_convex { 24 } else { 48 });
            lathe_mesh(radius, 0.0, height, seg)
        }
        Geometry::Capsule { radius, length } => {
            capsule_mesh(radius, length, if for_convex { 12 } else { 20 })
        }
        Geometry::Torus { radius, tube } => {
            let (u_seg, v_seg) = if for_convex { (24, 10) } else { (48, 16) };
            torus_mesh(radius, tube, u_seg, v_seg)
        }
        Geometry::TorusKnot { radius, tube, p, q } => {
            let (u_seg, v_seg) = if for_convex { (64, 8) } else { (128, 12) };
            torus_knot_mesh(radius, tube, p, q, u_seg, v_seg)
        }
        Geometry::Icosahedron { radius, detail } => {
            let max_d = if for_convex { 3 } else { 4 };
            icosphere_mesh(radius, detail.min(max_d))
        }
        Geometry::Terrain(ref t) => terrain_mesh(t),
        Geometry::Blade {
            width,
            height,
            segments,
        } => blade_mesh(width, height, segments),
        Geometry::Model(ref m) => extract_model(m, external)?,
        Geometry::Shape(ref s) => shape2d_mesh(s)?,
        #[allow(unreachable_patterns)]
        _ => return None,
    };

    if mesh.vertices.is_empty() || mesh.triangles.is_empty() {
        return None;
    }

    // Apply node world scale and keep outward CCW winding on negative reflection.
    let flip = (scale.x * scale.y * scale.z) < 0.0;
    for v in &mut mesh.vertices {
        *v *= scale;
    }
    if flip {
        for tri in &mut mesh.triangles {
            tri.swap(1, 2);
        }
    }
    Some(mesh)
}

#[inline(never)]
fn surface_grid(u_seg: u32, v_seg: u32, f: &dyn Fn(f32, f32) -> Vec3) -> ColliderMesh {
    let mut vertices = Vec::with_capacity(((u_seg + 1) * (v_seg + 1)) as usize);
    let mut triangles = Vec::with_capacity((u_seg * v_seg * 2) as usize);
    for r in 0..=v_seg {
        let v = r as f32 / v_seg as f32;
        for c in 0..=u_seg {
            let u = c as f32 / u_seg as f32;
            vertices.push(f(u, v));
        }
    }
    let stride = u_seg + 1;
    for r in 0..v_seg {
        for c in 0..u_seg {
            let a = r * stride + c;
            let b = a + stride;
            triangles.push([a, b, a + 1]);
            triangles.push([a + 1, b, b + 1]);
        }
    }
    ColliderMesh {
        vertices,
        triangles,
    }
}

fn box_mesh(size: Vec3) -> ColliderMesh {
    let h = size * 0.5;
    let vertices = vec![
        Vec3::new(-h.x, -h.y, -h.z),
        Vec3::new(h.x, -h.y, -h.z),
        Vec3::new(h.x, h.y, -h.z),
        Vec3::new(-h.x, h.y, -h.z),
        Vec3::new(-h.x, -h.y, h.z),
        Vec3::new(h.x, -h.y, h.z),
        Vec3::new(h.x, h.y, h.z),
        Vec3::new(-h.x, h.y, h.z),
    ];
    let triangles = vec![
        [0, 3, 2],
        [0, 2, 1],
        [4, 5, 6],
        [4, 6, 7],
        [0, 4, 7],
        [0, 7, 3],
        [1, 2, 6],
        [1, 6, 5],
        [0, 1, 5],
        [0, 5, 4],
        [3, 7, 6],
        [3, 6, 2],
    ];
    ColliderMesh {
        vertices,
        triangles,
    }
}

fn rounded_box_mesh(size: Vec3, radius: f32, seg: u32) -> ColliderMesh {
    let half = size * 0.5;
    let r = radius.clamp(0.0, half.min_element());
    if r <= 1e-5 {
        return box_mesh(size);
    }
    let inner = half - Vec3::splat(r);
    let faces: [(Vec3, Vec3, Vec3); 6] = [
        (Vec3::X, Vec3::NEG_Z, Vec3::Y),
        (Vec3::NEG_X, Vec3::Z, Vec3::Y),
        (Vec3::Y, Vec3::X, Vec3::NEG_Z),
        (Vec3::NEG_Y, Vec3::X, Vec3::Z),
        (Vec3::Z, Vec3::X, Vec3::Y),
        (Vec3::NEG_Z, Vec3::NEG_X, Vec3::Y),
    ];
    let mut vertices = Vec::new();
    let mut triangles = Vec::new();
    let stride = seg + 1;
    for (n, right, up) in faces {
        let base = vertices.len() as u32;
        for row in 0..=seg {
            let v = row as f32 / seg as f32;
            for col in 0..=seg {
                let u = col as f32 / seg as f32;
                let p = (n + right * (u * 2.0 - 1.0) + up * (1.0 - v * 2.0)) * half;
                let clamped = p.clamp(-inner, inner);
                let dir = (p - clamped).normalize_or(n);
                vertices.push(clamped + dir * r);
            }
        }
        for row in 0..seg {
            for col in 0..seg {
                let a = base + row * stride + col;
                let b = a + stride;
                triangles.push([a, b, a + 1]);
                triangles.push([a + 1, b, b + 1]);
            }
        }
    }
    ColliderMesh {
        vertices,
        triangles,
    }
}

fn sphere_mesh(radius: f32, seg: u32) -> ColliderMesh {
    surface_grid(seg * 2, seg, &|u, v| {
        let (theta, phi) = (u * TAU, v * PI);
        let n = Vec3::new(-theta.cos() * phi.sin(), phi.cos(), theta.sin() * phi.sin());
        n * radius
    })
}

fn plane_mesh(size: [f32; 2]) -> ColliderMesh {
    let (w, h) = (size[0] * 0.5, size[1] * 0.5);
    ColliderMesh {
        vertices: vec![
            Vec3::new(-w, h, 0.0),
            Vec3::new(-w, -h, 0.0),
            Vec3::new(w, h, 0.0),
            Vec3::new(w, -h, 0.0),
        ],
        triangles: vec![[0, 1, 2], [2, 1, 3]],
    }
}

fn lathe_mesh(r_bottom: f32, r_top: f32, height: f32, seg: u32) -> ColliderMesh {
    let half = height * 0.5;
    let mut vertices = Vec::with_capacity((seg as usize + 1) * 2 + 2);
    let mut triangles = Vec::with_capacity(seg as usize * 4);
    for i in 0..seg {
        let theta = i as f32 / seg as f32 * TAU;
        let dir = Vec3::new(-theta.cos(), 0.0, theta.sin());
        vertices.push(dir * r_top + Vec3::Y * half);
        vertices.push(dir * r_bottom - Vec3::Y * half);
    }
    let top_center = vertices.len() as u32;
    vertices.push(Vec3::Y * half);
    let bot_center = vertices.len() as u32;
    vertices.push(-Vec3::Y * half);

    for i in 0..seg {
        let next = (i + 1) % seg;
        let t0 = i * 2;
        let b0 = t0 + 1;
        let t1 = next * 2;
        let b1 = t1 + 1;
        if r_top > 1e-6 {
            triangles.push([t0, b0, t1]);
            triangles.push([t1, b0, b1]);
            triangles.push([top_center, t0, t1]);
        } else {
            triangles.push([top_center, b0, b1]);
        }
        if r_bottom > 1e-6 {
            triangles.push([bot_center, b1, b0]);
        }
    }
    ColliderMesh {
        vertices,
        triangles,
    }
}

fn capsule_mesh(radius: f32, length: f32, seg: u32) -> ColliderMesh {
    let half = length * 0.5;
    let rows = (seg / 2).max(4) * 2;
    let a = 0.375;
    surface_grid(seg, rows, &|u, v| {
        let theta = u * TAU;
        let (y, ring) = if v <= a {
            let phi = v / a * (PI * 0.5);
            let (s, c) = phi.sin_cos();
            (half + c * radius, s * radius)
        } else if v < 1.0 - a {
            (half - (v - a) / (1.0 - 2.0 * a) * length, radius)
        } else {
            let phi = PI * 0.5 + (v - (1.0 - a)) / a * (PI * 0.5);
            let (s, c) = phi.sin_cos();
            (-half + c * radius, s * radius)
        };
        Vec3::new(-theta.cos() * ring, y, theta.sin() * ring)
    })
}

fn torus_mesh(radius: f32, tube: f32, u_seg: u32, v_seg: u32) -> ColliderMesh {
    surface_grid(u_seg, v_seg, &|u, v| {
        let (a, b) = (u * TAU, v * TAU);
        let center = Vec3::new(a.cos() * radius, 0.0, a.sin() * radius);
        let n = Vec3::new(a.cos() * b.cos(), b.sin(), a.sin() * b.cos());
        center + n * tube
    })
}

fn torus_knot_mesh(radius: f32, tube: f32, p: u32, q: u32, u_seg: u32, v_seg: u32) -> ColliderMesh {
    let (pf, qf) = (p.max(1) as f32, q.max(1) as f32);
    let curve = |t: f32| {
        let cu = t * pf;
        let qr = qf / pf * cu;
        let r = radius * (2.0 + qr.cos()) * 0.5;
        Vec3::new(r * cu.cos(), r * cu.sin(), radius * qr.sin() * 0.5)
    };
    surface_grid(u_seg, v_seg, &|u, v| {
        let t = u * TAU;
        let p1 = curve(t);
        let p2 = curve(t + 0.01);
        let tangent = (p2 - p1).normalize_or(Vec3::X);
        let normal0 = (p2 + p1).normalize_or(Vec3::Y);
        let binormal = tangent.cross(normal0).normalize_or(Vec3::Z);
        let normal = binormal.cross(tangent);
        let a = v * TAU;
        let n = normal * -a.cos() - binormal * a.sin();
        p1 + n * tube
    })
}

fn icosphere_mesh(radius: f32, detail: u32) -> ColliderMesh {
    let t = (1.0 + 5.0f32.sqrt()) * 0.5;
    let mut verts: Vec<Vec3> = [
        (-1.0, t, 0.0),
        (1.0, t, 0.0),
        (-1.0, -t, 0.0),
        (1.0, -t, 0.0),
        (0.0, -1.0, t),
        (0.0, 1.0, t),
        (0.0, -1.0, -t),
        (0.0, 1.0, -t),
        (t, 0.0, -1.0),
        (t, 0.0, 1.0),
        (-t, 0.0, -1.0),
        (-t, 0.0, 1.0),
    ]
    .into_iter()
    .map(|(x, y, z)| Vec3::new(x, y, z).normalize())
    .collect();
    let mut faces: Vec<[u32; 3]> = vec![
        [0, 11, 5],
        [0, 5, 1],
        [0, 1, 7],
        [0, 7, 10],
        [0, 10, 11],
        [1, 5, 9],
        [5, 11, 4],
        [11, 10, 2],
        [10, 7, 6],
        [7, 1, 8],
        [3, 9, 4],
        [3, 4, 2],
        [3, 2, 6],
        [3, 6, 8],
        [3, 8, 9],
        [4, 9, 5],
        [2, 4, 11],
        [6, 2, 10],
        [8, 6, 7],
        [9, 8, 1],
    ];
    for _ in 0..detail {
        let mut next = Vec::with_capacity(faces.len() * 4);
        let mut mids: Vec<(u32, u32, u32)> = Vec::new();
        let mut mid = |a: u32, b: u32, verts: &mut Vec<Vec3>| -> u32 {
            let (lo, hi) = if a < b { (a, b) } else { (b, a) };
            if let Some(&(_, _, idx)) = mids.iter().find(|&&(x, y, _)| x == lo && y == hi) {
                return idx;
            }
            let idx = verts.len() as u32;
            verts.push((verts[a as usize] + verts[b as usize]).normalize());
            mids.push((lo, hi, idx));
            idx
        };
        for [a, b, c] in faces {
            let ab = mid(a, b, &mut verts);
            let bc = mid(b, c, &mut verts);
            let ca = mid(c, a, &mut verts);
            next.push([a, ab, ca]);
            next.push([b, bc, ab]);
            next.push([c, ca, bc]);
            next.push([ab, bc, ca]);
        }
        faces = next;
    }
    for v in &mut verts {
        *v *= radius;
    }
    ColliderMesh {
        vertices: verts,
        triangles: faces,
    }
}

fn terrain_mesh(t: &motion_sdk_spec::Terrain) -> ColliderMesh {
    let n = t.resolution.clamp(2, 512);
    let [w, d] = t.size;
    let mut vertices = Vec::with_capacity(((n + 1) * (n + 1)) as usize);
    let mut triangles = Vec::with_capacity((n * n * 2) as usize);
    for r in 0..=n {
        let v = r as f32 / n as f32;
        for c in 0..=n {
            let u = c as f32 / n as f32;
            let (x, z) = ((u - 0.5) * w, (v - 0.5) * d);
            vertices.push(Vec3::new(x, t.height_at(x, z), z));
        }
    }
    let stride = n + 1;
    for r in 0..n {
        for c in 0..n {
            let a = r * stride + c;
            let b = a + stride;
            triangles.push([a, b, a + 1]);
            triangles.push([a + 1, b, b + 1]);
        }
    }
    ColliderMesh {
        vertices,
        triangles,
    }
}

fn blade_mesh(width: f32, height: f32, segments: u32) -> ColliderMesh {
    let rows = segments.clamp(1, 16);
    let mut vertices = Vec::with_capacity(((rows + 1) * 2) as usize);
    let mut triangles = Vec::with_capacity((rows * 2) as usize);
    for r in 0..=rows {
        let v = r as f32 / rows as f32;
        let w = width * 0.5 * (1.0 - v * 0.92);
        let y = v * height;
        vertices.push(Vec3::new(-w, y, 0.0));
        vertices.push(Vec3::new(w, y, 0.0));
    }
    for r in 0..rows {
        let a = r * 2;
        triangles.push([a, a + 1, a + 2]);
        triangles.push([a + 1, a + 3, a + 2]);
    }
    ColliderMesh {
        vertices,
        triangles,
    }
}

fn shape2d_mesh(s: &motion_sdk_spec::Shape) -> Option<ColliderMesh> {
    let mut ring: Vec<[f32; 2]> = Vec::new();
    if let Some([w, h]) = s.rect {
        let (hw, hh) = (w * 0.5, h * 0.5);
        ring.extend_from_slice(&[[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]]);
    } else if let Some(r) = s.circle {
        for i in 0..24 {
            let a = i as f32 / 24.0 * TAU;
            ring.push([a.cos() * r, a.sin() * r]);
        }
    } else if let Some([rx, ry]) = s.ellipse {
        for i in 0..24 {
            let a = i as f32 / 24.0 * TAU;
            ring.push([a.cos() * rx, a.sin() * ry]);
        }
    } else if let Some(ref poly) = s.polygon {
        ring.extend_from_slice(poly);
    } else {
        ring.extend_from_slice(s.line.as_ref()?);
    }
    if ring.len() < 3 {
        return None;
    }
    let depth = 0.02f32;
    let half_z = depth * 0.5;
    let n = ring.len() as u32;
    let mut vertices = Vec::with_capacity(ring.len() * 2);
    let mut triangles = Vec::new();
    for &[x, y] in &ring {
        vertices.push(Vec3::new(x, y, half_z));
    }
    if depth > 1e-5 {
        for &[x, y] in &ring {
            vertices.push(Vec3::new(x, y, -half_z));
        }
        for i in 1..(n - 1) {
            triangles.push([0, i, i + 1]);
            triangles.push([n, n + i + 1, n + i]);
        }
        for i in 0..n {
            let j = (i + 1) % n;
            triangles.push([i, n + i, j]);
            triangles.push([j, n + i, n + j]);
        }
    } else {
        for i in 1..(n - 1) {
            triangles.push([0, i, i + 1]);
        }
    }
    Some(ColliderMesh {
        vertices,
        triangles,
    })
}

fn extract_model(m: &Model, external: &ExternalMeshes) -> Option<ColliderMesh> {
    let raw = match external.get(&m.src) {
        Some(mesh) => mesh.clone(),
        None => extract_inline_glb(m)?,
    };
    Some(apply_model_fit(raw, m.fit))
}

#[cfg(not(target_arch = "wasm32"))]
fn extract_inline_glb(m: &Model) -> Option<ColliderMesh> {
    let rest = m.src.trim().strip_prefix("data:")?;
    let (_, b64) = rest.split_once(";base64,")?;
    let bytes = glb::decode_base64(b64)?;
    glb::parse_glb_mesh(&bytes, m.mesh.as_deref())
}

#[cfg(target_arch = "wasm32")]
fn extract_inline_glb(_m: &Model) -> Option<ColliderMesh> {
    None
}

fn apply_model_fit(mut mesh: ColliderMesh, fit: Option<f32>) -> ColliderMesh {
    let Some(fit) = fit else {
        return mesh;
    };
    let (mut lo, mut hi) = (Vec3::splat(f32::INFINITY), Vec3::splat(f32::NEG_INFINITY));
    for &v in &mesh.vertices {
        lo = lo.min(v);
        hi = hi.max(v);
    }
    if lo.x <= hi.x {
        let s = fit / (hi - lo).max_element().max(1e-6);
        let c = Vec3::new((lo.x + hi.x) * 0.5, lo.y, (lo.z + hi.z) * 0.5);
        for v in &mut mesh.vertices {
            *v = (*v - c) * s;
        }
    }
    mesh
}

#[cfg(not(target_arch = "wasm32"))]
mod glb {
    use super::ColliderMesh;
    use glam::{Mat4, Quat, Vec3};

    pub(super) fn decode_base64(input: &str) -> Option<Vec<u8>> {
        let mut out = Vec::with_capacity(input.len() * 3 / 4);
        let mut buf = 0u32;
        let mut bits = 0u32;
        for b in input.bytes() {
            let v = match b {
                b'A'..=b'Z' => b - b'A',
                b'a'..=b'z' => b - b'a' + 26,
                b'0'..=b'9' => b - b'0' + 52,
                b'+' | b'-' => 62,
                b'/' | b'_' => 63,
                b'=' | b'\n' | b'\r' | b' ' | b'\t' => continue,
                _ => return None,
            };
            buf = (buf << 6) | v as u32;
            bits += 6;
            if bits >= 8 {
                bits -= 8;
                out.push((buf >> bits) as u8);
            }
        }
        Some(out)
    }

    /// Minimal pure-Rust GLB position + index extractor supporting float32 and
    /// quantized integer `POSITION` accessors (including `glbDataUri` from
    /// `@motion-sdk/scene/model`).
    pub(super) fn parse_glb_mesh(bytes: &[u8], filter_name: Option<&str>) -> Option<ColliderMesh> {
        if bytes.len() < 12 || &bytes[0..4] != b"glTF" {
            return None;
        }
        let mut offset = 12usize;
        let mut json_slice: Option<&[u8]> = None;
        let mut bin_slice: Option<&[u8]> = None;
        while offset + 8 <= bytes.len() {
            let len = u32::from_le_bytes(bytes[offset..offset + 4].try_into().ok()?) as usize;
            let kind = u32::from_le_bytes(bytes[offset + 4..offset + 8].try_into().ok()?);
            offset += 8;
            let end = offset.checked_add(len)?;
            if end > bytes.len() {
                break;
            }
            match kind {
                0x4E4F534A => json_slice = Some(&bytes[offset..end]),
                0x004E4942 => bin_slice = Some(&bytes[offset..end]),
                _ => {}
            }
            offset = end;
        }
        let doc: serde_json::Value = serde_json::from_slice(json_slice?).ok()?;
        let bin = bin_slice.unwrap_or(&[]);

        let accessors = doc.get("accessors")?.as_array()?;
        let buffer_views = doc.get("bufferViews")?.as_array()?;
        let meshes = doc.get("meshes")?.as_array()?;
        let nodes = doc.get("nodes").and_then(|v| v.as_array());

        // Compute world matrix per glTF node when nodes are present.
        let mut node_worlds: Vec<Mat4> = Vec::new();
        let mut mesh_instances: Vec<(usize, Option<&str>, Mat4)> = Vec::new();
        if let Some(nodes) = nodes {
            let n = nodes.len();
            let mut locals = Vec::with_capacity(n);
            let mut parent = vec![None; n];
            for (i, node) in nodes.iter().enumerate() {
                locals.push(gltf_node_matrix(node));
                if let Some(children) = node.get("children").and_then(|c| c.as_array()) {
                    for ch in children {
                        if let Some(ci) = ch.as_u64().map(|v| v as usize) {
                            if ci < n {
                                parent[ci] = Some(i);
                            }
                        }
                    }
                }
            }
            node_worlds.resize(n, Mat4::IDENTITY);
            for i in 0..n {
                let mut m = locals[i];
                let mut cur = parent[i];
                let mut guard = 0;
                while let Some(p) = cur {
                    if guard > n {
                        break;
                    }
                    m = locals[p] * m;
                    cur = parent[p];
                    guard += 1;
                }
                node_worlds[i] = m;
                if let Some(mi) = nodes[i].get("mesh").and_then(|v| v.as_u64()) {
                    let nname = nodes[i].get("name").and_then(|v| v.as_str());
                    mesh_instances.push((mi as usize, nname, m));
                }
            }
        }
        if mesh_instances.is_empty() {
            for i in 0..meshes.len() {
                mesh_instances.push((i, None, Mat4::IDENTITY));
            }
        }

        let mut vertices = Vec::new();
        let mut triangles = Vec::new();
        for (mi, node_name, world) in mesh_instances {
            let Some(mesh) = meshes.get(mi) else {
                continue;
            };
            let mesh_name = mesh.get("name").and_then(|v| v.as_str());
            if let Some(want) = filter_name {
                if mesh_name != Some(want) && node_name != Some(want) {
                    continue;
                }
            }
            let Some(prims) = mesh.get("primitives").and_then(|v| v.as_array()) else {
                continue;
            };
            for prim in prims {
                let mode = prim.get("mode").and_then(|v| v.as_u64()).unwrap_or(4);
                if mode != 4 {
                    continue;
                }
                let Some(pos_acc) = prim
                    .get("attributes")
                    .and_then(|a| a.get("POSITION"))
                    .and_then(|v| v.as_u64())
                    .map(|v| v as usize)
                else {
                    continue;
                };
                let Some(pos_verts) = read_vec3_accessor(accessors, buffer_views, bin, pos_acc)
                else {
                    continue;
                };
                let base = vertices.len() as u32;
                let flip = world.determinant() < 0.0;
                for v in pos_verts {
                    vertices.push(world.transform_point3(v));
                }
                let indices: Vec<u32> = if let Some(idx_acc) = prim
                    .get("indices")
                    .and_then(|v| v.as_u64())
                    .map(|v| v as usize)
                {
                    read_index_accessor(accessors, buffer_views, bin, idx_acc).unwrap_or_default()
                } else {
                    (0..(vertices.len() as u32 - base)).collect()
                };
                for tri in indices.chunks_exact(3) {
                    let mut t = [base + tri[0], base + tri[1], base + tri[2]];
                    if flip {
                        t.swap(1, 2);
                    }
                    triangles.push(t);
                }
            }
        }
        (!vertices.is_empty() && !triangles.is_empty()).then_some(ColliderMesh {
            vertices,
            triangles,
        })
    }

    fn gltf_node_matrix(node: &serde_json::Value) -> Mat4 {
        if let Some(arr) = node.get("matrix").and_then(|v| v.as_array()) {
            if arr.len() == 16 {
                let mut cols = [0.0f32; 16];
                for (k, val) in arr.iter().enumerate() {
                    cols[k] = val.as_f64().unwrap_or(0.0) as f32;
                }
                return Mat4::from_cols_array(&cols);
            }
        }
        let t = node
            .get("translation")
            .and_then(|v| v.as_array())
            .filter(|a| a.len() == 3)
            .map(|a| {
                Vec3::new(
                    a[0].as_f64().unwrap_or(0.0) as f32,
                    a[1].as_f64().unwrap_or(0.0) as f32,
                    a[2].as_f64().unwrap_or(0.0) as f32,
                )
            })
            .unwrap_or(Vec3::ZERO);
        let r = node
            .get("rotation")
            .and_then(|v| v.as_array())
            .filter(|a| a.len() == 4)
            .map(|a| {
                Quat::from_xyzw(
                    a[0].as_f64().unwrap_or(0.0) as f32,
                    a[1].as_f64().unwrap_or(0.0) as f32,
                    a[2].as_f64().unwrap_or(0.0) as f32,
                    a[3].as_f64().unwrap_or(1.0) as f32,
                )
                .normalize()
            })
            .unwrap_or(Quat::IDENTITY);
        let s = node
            .get("scale")
            .and_then(|v| v.as_array())
            .filter(|a| a.len() == 3)
            .map(|a| {
                Vec3::new(
                    a[0].as_f64().unwrap_or(1.0) as f32,
                    a[1].as_f64().unwrap_or(1.0) as f32,
                    a[2].as_f64().unwrap_or(1.0) as f32,
                )
            })
            .unwrap_or(Vec3::ONE);
        Mat4::from_scale_rotation_translation(s, r, t)
    }

    fn rd_u16(b: &[u8], o: usize) -> u16 {
        u16::from_le_bytes([b[o], b[o + 1]])
    }

    fn rd_u32(b: &[u8], o: usize) -> u32 {
        u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
    }

    fn rd_f32(b: &[u8], o: usize) -> f32 {
        f32::from_bits(rd_u32(b, o))
    }

    fn read_vec3_accessor(
        accessors: &[serde_json::Value],
        views: &[serde_json::Value],
        bin: &[u8],
        idx: usize,
    ) -> Option<Vec<Vec3>> {
        let acc = accessors.get(idx)?;
        let bv = views.get(acc.get("bufferView")?.as_u64()? as usize)?;
        let count = acc.get("count")?.as_u64()? as usize;
        let comp = acc.get("componentType")?.as_u64()?;
        let norm = acc
            .get("normalized")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let base = bv.get("byteOffset").and_then(|v| v.as_u64()).unwrap_or(0) as usize
            + acc.get("byteOffset").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        let elem_size = match comp {
            5126 => 12,
            5122 | 5123 => 6,
            5120 | 5121 => 3,
            _ => return None,
        };
        let stride = bv
            .get("byteStride")
            .and_then(|v| v.as_u64())
            .map(|v| v as usize)
            .unwrap_or(elem_size);
        if count == 0 || base + (count - 1) * stride + elem_size > bin.len() {
            return None;
        }
        let mut out = Vec::with_capacity(count);
        for i in 0..count {
            let p = base + i * stride;
            let v = match comp {
                5126 => Vec3::new(rd_f32(bin, p), rd_f32(bin, p + 4), rd_f32(bin, p + 8)),
                5122 => {
                    let raw = Vec3::new(
                        rd_u16(bin, p) as i16 as f32,
                        rd_u16(bin, p + 2) as i16 as f32,
                        rd_u16(bin, p + 4) as i16 as f32,
                    );
                    if norm {
                        (raw / 32767.0).max(Vec3::NEG_ONE)
                    } else {
                        raw
                    }
                }
                5123 => {
                    let s = if norm { 1.0 / 65535.0 } else { 1.0 };
                    Vec3::new(
                        rd_u16(bin, p) as f32,
                        rd_u16(bin, p + 2) as f32,
                        rd_u16(bin, p + 4) as f32,
                    ) * s
                }
                5120 => {
                    let s = if norm { 1.0 / 127.0 } else { 1.0 };
                    Vec3::new(
                        (bin[p] as i8) as f32,
                        (bin[p + 1] as i8) as f32,
                        (bin[p + 2] as i8) as f32,
                    ) * s
                }
                5121 => {
                    let s = if norm { 1.0 / 255.0 } else { 1.0 };
                    Vec3::new(bin[p] as f32, bin[p + 1] as f32, bin[p + 2] as f32) * s
                }
                _ => return None,
            };
            out.push(v);
        }
        Some(out)
    }

    fn read_index_accessor(
        accessors: &[serde_json::Value],
        views: &[serde_json::Value],
        bin: &[u8],
        idx: usize,
    ) -> Option<Vec<u32>> {
        let acc = accessors.get(idx)?;
        let bv = views.get(acc.get("bufferView")?.as_u64()? as usize)?;
        let count = acc.get("count")?.as_u64()? as usize;
        let comp = acc.get("componentType")?.as_u64()?;
        let base = bv.get("byteOffset").and_then(|v| v.as_u64()).unwrap_or(0) as usize
            + acc.get("byteOffset").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        let elem = match comp {
            5121 => 1,
            5123 => 2,
            5125 => 4,
            _ => return None,
        };
        let stride = bv
            .get("byteStride")
            .and_then(|v| v.as_u64())
            .map(|v| v as usize)
            .unwrap_or(elem);
        if count == 0 || base + (count - 1) * stride + elem > bin.len() {
            return None;
        }
        let mut out = Vec::with_capacity(count);
        for i in 0..count {
            let p = base + i * stride;
            let v = match comp {
                5121 => bin[p] as u32,
                5123 => rd_u16(bin, p) as u32,
                5125 => rd_u32(bin, p),
                _ => return None,
            };
            out.push(v);
        }
        Some(out)
    }
}
