//! Procedural geometry for every [`Geometry`] variant.

use std::f32::consts::{PI, TAU};

use bytemuck::{Pod, Zeroable};
use glam::Vec3;
use motion_sdk_spec::Geometry;

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Pod, Zeroable)]
pub struct Vertex {
    pub position: [f32; 3],
    pub normal: [f32; 3],
    pub uv: [f32; 2],
    /// Second UV set (glTF `TEXCOORD_1`, used by `occlusion_map`); a copy
    /// of `uv` for generated geometry.
    pub uv1: [f32; 2],
    /// MikkTSpace tangent (xyz) and bitangent sign (w), for `normal_map`.
    /// All zero until [`generate_tangents`] fills it (or a glTF file has
    /// `TANGENT`).
    pub tangent: [f32; 4],
}

impl Vertex {
    /// `tangent` turned by `m` (a model or skin matrix's 3x3); its sign
    /// flips with a mirroring `m`, so the bitangent stays consistent.
    pub fn tangent_by(m: glam::Mat3, t: [f32; 4]) -> [f32; 4] {
        if t[3] == 0.0 {
            return t;
        }
        let v = (m * Vec3::new(t[0], t[1], t[2])).normalize_or_zero();
        let w = if m.determinant() < 0.0 { -t[3] } else { t[3] };
        [v.x, v.y, v.z, w]
    }
}

/// Fill `tangent` for built-in geometry: per-vertex sums of each
/// triangle's UV direction (Lengyel's method), made perpendicular to the
/// normal. Smooth, UV-parametrised shapes need nothing more, and it keeps
/// the lean player small (glTF models use [`generate_tangents`]).
pub fn simple_tangents(vertices: &mut [Vertex], indices: &[u32]) {
    let n = vertices.len();
    if indices.iter().any(|&i| i as usize >= n) {
        return;
    }
    let mut t = vec![Vec3::ZERO; n];
    let mut b = vec![Vec3::ZERO; n];
    for f in indices.chunks_exact(3) {
        let [i0, i1, i2] = [f[0], f[1], f[2]].map(|i| i as usize);
        let p = |i: usize| Vec3::from(vertices[i].position);
        // V flipped, as in `generate_tangents`: the bitangent runs up the image.
        let uv = |i: usize| [vertices[i].uv[0], 1.0 - vertices[i].uv[1]];
        let (e1, e2) = (p(i1) - p(i0), p(i2) - p(i0));
        let ([u0, v0], [u1, v1], [u2, v2]) = (uv(i0), uv(i1), uv(i2));
        let (du1, dv1, du2, dv2) = (u1 - u0, v1 - v0, u2 - u0, v2 - v0);
        let det = du1 * dv2 - du2 * dv1;
        if det.abs() < 1e-12 {
            continue;
        }
        let r = 1.0 / det;
        let (ft, fb) = ((e1 * dv2 - e2 * dv1) * r, (e2 * du1 - e1 * du2) * r);
        for i in [i0, i1, i2] {
            t[i] += ft;
            b[i] += fb;
        }
    }
    for (k, v) in vertices.iter_mut().enumerate() {
        let nrm = Vec3::from(v.normal);
        let tt = (t[k] - nrm * nrm.dot(t[k])).normalize_or_zero();
        if tt != Vec3::ZERO {
            let w = if nrm.cross(tt).dot(b[k]) < 0.0 {
                -1.0
            } else {
                1.0
            };
            v.tangent = [tt.x, tt.y, tt.z, w];
        }
    }
}

/// Fill `tangent` with MikkTSpace tangents (the convention normal-map
/// bakers such as Blender use), from positions, normals and `uv`; the
/// bitangent is `cross(normal, tangent) * w`, as glTF `TANGENT`. A vertex
/// shared by faces takes the last face's tangent, so meshes should be split
/// at UV seams (glTF exporters do).
#[cfg(feature = "models")]
pub fn generate_tangents(vertices: &mut [Vertex], indices: &[u32]) {
    struct G<'a> {
        v: &'a mut [Vertex],
        i: &'a [u32],
    }
    impl G<'_> {
        fn at(&self, face: usize, vert: usize) -> &Vertex {
            &self.v[self.i[face * 3 + vert] as usize]
        }
    }
    impl bevy_mikktspace::Geometry for G<'_> {
        fn num_faces(&self) -> usize {
            self.i.len() / 3
        }
        fn num_vertices_of_face(&self, _: usize) -> usize {
            3
        }
        fn position(&self, face: usize, vert: usize) -> [f32; 3] {
            self.at(face, vert).position
        }
        fn normal(&self, face: usize, vert: usize) -> [f32; 3] {
            self.at(face, vert).normal
        }
        fn tex_coord(&self, face: usize, vert: usize) -> [f32; 2] {
            // Scene and glTF UVs run down the image; Blender's (and so the
            // bakers') run up. Flipping V makes the bitangent point up the
            // image, so green is "up" (glTF / OpenGL normal maps).
            let [u, v] = self.at(face, vert).uv;
            [u, 1.0 - v]
        }
        fn set_tangent(
            &mut self,
            t: Option<bevy_mikktspace::TangentSpace>,
            face: usize,
            vert: usize,
        ) {
            if let Some(t) = t {
                let k = self.i[face * 3 + vert] as usize;
                self.v[k].tangent = t.tangent_encoded();
            }
        }
    }
    if indices.iter().any(|&i| i as usize >= vertices.len()) {
        return;
    }
    let _ = bevy_mikktspace::generate_tangents(&mut G {
        v: vertices,
        i: indices,
    });
}

/// Triangle mesh plus its bounding sphere radius (centered at the origin).
#[derive(Debug, Clone, Default)]
pub struct MeshData {
    pub vertices: Vec<Vertex>,
    pub indices: Vec<u32>,
    pub radius: f32,
}

impl MeshData {
    pub(crate) fn push(&mut self, p: Vec3, n: Vec3, uv: [f32; 2]) -> u32 {
        self.vertices.push(Vertex {
            position: p.into(),
            normal: n.normalize_or_zero().into(),
            uv,
            uv1: uv,
            tangent: [0.0; 4],
        });
        (self.vertices.len() - 1) as u32
    }

    fn finish(mut self) -> Self {
        self.radius = self
            .vertices
            .iter()
            .map(|v| Vec3::from(v.position).length())
            .fold(0.0, f32::max);
        self
    }

    /// Grid of `(cols+1) x (rows+1)` vertices from a parametric surface.
    pub(crate) fn surface(&mut self, cols: u32, rows: u32, f: impl Fn(f32, f32) -> (Vec3, Vec3)) {
        let base = self.vertices.len() as u32;
        for r in 0..=rows {
            for c in 0..=cols {
                let (u, v) = (c as f32 / cols as f32, r as f32 / rows as f32);
                let (p, n) = f(u, v);
                self.push(p, n, [u, v]);
            }
        }
        let stride = cols + 1;
        for r in 0..rows {
            for c in 0..cols {
                let a = base + r * stride + c;
                let b = a + stride;
                self.indices
                    .extend_from_slice(&[a, b, a + 1, a + 1, b, b + 1]);
            }
        }
    }

    fn disk(&mut self, y: f32, radius: f32, segments: u32, up: bool) {
        let n = if up { Vec3::Y } else { Vec3::NEG_Y };
        let center = self.push(Vec3::new(0.0, y, 0.0), n, [0.5, 0.5]);
        let start = self.vertices.len() as u32;
        for i in 0..=segments {
            let a = i as f32 / segments as f32 * TAU;
            let (s, c) = a.sin_cos();
            self.push(
                Vec3::new(c * radius, y, s * radius),
                n,
                [0.5 + c * 0.5, 0.5 + s * 0.5],
            );
        }
        for i in 0..segments {
            let (a, b) = (start + i, start + i + 1);
            if up {
                self.indices.extend_from_slice(&[center, b, a]);
            } else {
                self.indices.extend_from_slice(&[center, a, b]);
            }
        }
    }
}

/// A shape keeping only the `mesh` cells `keep` passes (`shape2d::build_keep`).
#[cfg(feature = "motion-graphics")]
pub fn build_shape(s: &motion_sdk_spec::Shape, keep: &dyn Fn([f32; 4]) -> bool) -> MeshData {
    let mut m = MeshData::default();
    crate::shape2d::build_keep(s, &mut m, keep);
    m.finish()
}

/// Build the mesh for a geometry. Segment counts are fixed per variant so the
/// output is deterministic.
#[allow(unreachable_patterns)]
pub fn build(g: &Geometry) -> MeshData {
    // Models come from their loaded file (`model::Model::select`).
    let mut m = MeshData::default();
    match *g {
        Geometry::Box { size } => cube(&mut m, Vec3::from(size), 0.0),
        Geometry::RoundedBox { size, radius } => cube(&mut m, Vec3::from(size), radius),
        Geometry::Sphere { radius, segments } => {
            let seg = segments.clamp(3, 256);
            m.surface(seg * 2, seg, |u, v| {
                let (theta, phi) = (u * TAU, v * PI);
                let n = Vec3::new(-theta.cos() * phi.sin(), phi.cos(), theta.sin() * phi.sin());
                (n * radius, n)
            });
        }
        #[cfg(feature = "motion-graphics")]
        Geometry::Shape(ref s) => crate::shape2d::build(s, &mut m),
        Geometry::Plane { size } => {
            let (w, h) = (size[0] / 2.0, size[1] / 2.0);
            m.surface(1, 1, |u, v| {
                (Vec3::new(-w + u * 2.0 * w, h - v * 2.0 * h, 0.0), Vec3::Z)
            });
        }
        Geometry::Cylinder {
            radius,
            height,
            segments,
        } => lathe(&mut m, radius, radius, height, segments, true),
        Geometry::Cone {
            radius,
            height,
            segments,
        } => lathe(&mut m, radius, 0.0, height, segments, true),
        Geometry::Capsule { radius, length } => {
            let half = length / 2.0;
            // One continuous surface: top hemisphere, cylinder, bottom
            // hemisphere (24 rows each end, 16 along the middle so a skinned
            // capsule bends smoothly).
            let (rows, a) = (64, 0.375);
            m.surface(64, rows, |u, v| {
                let theta = u * TAU;
                let (y, ring, ny) = if v <= a {
                    let phi = v / a * (PI / 2.0);
                    let (s, c) = phi.sin_cos();
                    (half + c * radius, s * radius, c)
                } else if v < 1.0 - a {
                    (half - (v - a) / (1.0 - 2.0 * a) * length, radius, 0.0)
                } else {
                    let phi = PI / 2.0 + (v - (1.0 - a)) / a * (PI / 2.0);
                    let (s, c) = phi.sin_cos();
                    (-half + c * radius, s * radius, c)
                };
                let dir = Vec3::new(-theta.cos(), 0.0, theta.sin());
                (
                    dir * ring + Vec3::Y * y,
                    dir * (ring / radius.max(1e-6)) + Vec3::Y * ny,
                )
            });
        }
        Geometry::Torus { radius, tube } => {
            m.surface(96, 32, |u, v| {
                let (a, b) = (u * TAU, v * TAU);
                let center = Vec3::new(a.cos() * radius, 0.0, a.sin() * radius);
                let n = Vec3::new(a.cos() * b.cos(), b.sin(), a.sin() * b.cos());
                (center + n * tube, n)
            });
        }
        Geometry::TorusKnot { radius, tube, p, q } => {
            let (p, q) = (p.max(1) as f32, q.max(1) as f32);
            let curve = |t: f32| {
                let cu = t * p;
                let qr = q / p * cu;
                let r = radius * (2.0 + qr.cos()) * 0.5;
                Vec3::new(r * cu.cos(), r * cu.sin(), radius * qr.sin() * 0.5)
            };
            m.surface(256, 24, |u, v| {
                let t = u * TAU;
                let p1 = curve(t);
                let p2 = curve(t + 0.01);
                let tangent = (p2 - p1).normalize();
                let normal0 = (p2 + p1).normalize();
                let binormal = tangent.cross(normal0).normalize();
                let normal = binormal.cross(tangent);
                // Around the tube the same way as `torus`, so triangles wind
                // counter-clockwise from outside (outline hulls cull them).
                let a = v * TAU;
                let n = normal * -a.cos() - binormal * a.sin();
                (p1 + n * tube, n)
            });
        }
        Geometry::Icosahedron { radius, detail } => icosphere(&mut m, radius, detail.min(6)),
        Geometry::Model(_) => {}
        Geometry::Terrain(t) => {
            let n = t.resolution.clamp(2, 512);
            let [w, d] = t.size;
            // UVs tile once per `scale` so textures keep a world-space size.
            let (tu, tv) = (w / t.scale.max(1e-3), d / t.scale.max(1e-3));
            let base = m.vertices.len() as u32;
            for r in 0..=n {
                for c in 0..=n {
                    let (u, v) = (c as f32 / n as f32, r as f32 / n as f32);
                    let (x, z) = ((u - 0.5) * w, (v - 0.5) * d);
                    let p = Vec3::new(x, t.height_at(x, z), z);
                    m.push(p, Vec3::from(t.normal_at(x, z)), [u * tu, v * tv]);
                }
            }
            let stride = n + 1;
            for r in 0..n {
                for c in 0..n {
                    let a = base + r * stride + c;
                    let b = a + stride;
                    m.indices.extend_from_slice(&[a, b, a + 1, a + 1, b, b + 1]);
                }
            }
        }
        // Vector shapes when the spec has them but `motion-graphics` is off.
        _ => {}
    }
    m.finish()
}

fn lathe(m: &mut MeshData, r_bottom: f32, r_top: f32, height: f32, segments: u32, caps: bool) {
    let seg = segments.clamp(3, 64);
    let half = height / 2.0;
    let slope = (r_bottom - r_top) / height.max(1e-6);
    // Rings along the side so a skinned cylinder bends.
    m.surface(seg, 8, |u, v| {
        let theta = u * TAU;
        let r = r_top + (r_bottom - r_top) * v;
        let dir = Vec3::new(-theta.cos(), 0.0, theta.sin());
        (
            dir * r + Vec3::Y * (half - v * height),
            dir + Vec3::Y * slope,
        )
    });
    if caps {
        if r_top > 0.0 {
            m.disk(half, r_top, seg, true);
        }
        m.disk(-half, r_bottom, seg, false);
    }
}

/// Box (radius 0) or rounded box: a subdivided cube whose vertices are pushed
/// out from an inner box by `radius`.
fn cube(m: &mut MeshData, size: Vec3, radius: f32) {
    let half = size / 2.0;
    let r = radius.clamp(0.0, half.min_element());
    let inner = half - Vec3::splat(r);
    let seg = if r > 0.0 { 12 } else { 1 };
    let faces: [(Vec3, Vec3, Vec3); 6] = [
        (Vec3::X, Vec3::NEG_Z, Vec3::Y),
        (Vec3::NEG_X, Vec3::Z, Vec3::Y),
        (Vec3::Y, Vec3::X, Vec3::NEG_Z),
        (Vec3::NEG_Y, Vec3::X, Vec3::Z),
        (Vec3::Z, Vec3::X, Vec3::Y),
        (Vec3::NEG_Z, Vec3::NEG_X, Vec3::Y),
    ];
    for (n, right, up) in faces {
        m.surface(seg, seg, |u, v| {
            let p = (n + right * (u * 2.0 - 1.0) + up * (1.0 - v * 2.0)) * half;
            if r == 0.0 {
                return (p, n);
            }
            let clamped = p.clamp(-inner, inner);
            let dir = (p - clamped).normalize_or(n);
            (clamped + dir * r, dir)
        });
    }
}

fn icosphere(m: &mut MeshData, radius: f32, detail: u32) {
    let t = (1.0 + 5f32.sqrt()) / 2.0;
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
    .iter()
    .map(|&(x, y, z)| Vec3::new(x, y, z).normalize())
    .collect();
    let mut faces: Vec<[usize; 3]> = vec![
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
        let mut cache = std::collections::BTreeMap::new();
        let mut mid = |a: usize, b: usize, verts: &mut Vec<Vec3>| {
            *cache.entry((a.min(b), a.max(b))).or_insert_with(|| {
                verts.push(((verts[a] + verts[b]) / 2.0).normalize());
                verts.len() - 1
            })
        };
        faces = faces
            .iter()
            .flat_map(|&[a, b, c]| {
                let ab = mid(a, b, &mut verts);
                let bc = mid(b, c, &mut verts);
                let ca = mid(c, a, &mut verts);
                [[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]
            })
            .collect();
    }
    // Flat shading for low detail (faceted gem look), smooth otherwise.
    let flat = detail <= 1;
    if flat {
        for [a, b, c] in faces {
            let (pa, pb, pc) = (verts[a] * radius, verts[b] * radius, verts[c] * radius);
            let n = (pb - pa).cross(pc - pa).normalize();
            let i = m.push(pa, n, [0.0, 0.0]);
            m.push(pb, n, [1.0, 0.0]);
            m.push(pc, n, [0.0, 1.0]);
            m.indices.extend_from_slice(&[i, i + 1, i + 2]);
        }
    } else {
        for v in &verts {
            m.push(*v * radius, *v, [0.0, 0.0]);
        }
        for [a, b, c] in faces {
            m.indices.extend_from_slice(&[a as u32, b as u32, c as u32]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all() -> Vec<Geometry> {
        [
            r#"{"box":{}}"#,
            r#"{"rounded_box":{"size":[1,2,0.5],"radius":0.2}}"#,
            r#"{"sphere":{}}"#,
            r#"{"plane":{}}"#,
            r#"{"cylinder":{}}"#,
            r#"{"cone":{}}"#,
            r#"{"capsule":{}}"#,
            r#"{"torus":{}}"#,
            r#"{"torus_knot":{}}"#,
            r#"{"icosahedron":{"detail":0}}"#,
            r#"{"icosahedron":{"detail":3}}"#,
            r#"{"terrain":{"resolution":16}}"#,
            r#"{"cone":{"segments":5}}"#,
            r#"{"terrain":{"resolution":16,"ridged":true,"height":30,"flat":{"radius":20}}}"#,
        ]
        .iter()
        .map(|j| serde_json::from_str(j).unwrap())
        .collect()
    }

    #[test]
    fn triangles_wind_counter_clockwise_from_outside() {
        // Back-face culling and outline hulls (front faces culled) rely on
        // it: a mesh wound the other way draws as its own outline colour.
        for g in all() {
            let m = build(&g);
            let p = |i: u32| Vec3::from(m.vertices[i as usize].position);
            let (mut agree, mut total) = (0, 0);
            for t in m.indices.chunks_exact(3) {
                let face = (p(t[1]) - p(t[0])).cross(p(t[2]) - p(t[0]));
                if face.length_squared() < 1e-12 {
                    continue;
                }
                let n: Vec3 = t
                    .iter()
                    .map(|&i| Vec3::from(m.vertices[i as usize].normal))
                    .sum();
                total += 1;
                agree += usize::from(face.dot(n) > 0.0);
            }
            assert!(
                agree * 100 >= total * 99,
                "{g:?}: {agree} of {total} triangles face out"
            );
        }
    }

    #[test]
    fn every_geometry_is_a_valid_mesh() {
        for g in all() {
            let m = build(&g);
            assert!(!m.indices.is_empty(), "{g:?}");
            assert_eq!(m.indices.len() % 3, 0);
            assert!(m.indices.iter().all(|i| (*i as usize) < m.vertices.len()));
            assert!(m.radius > 0.0);
            for v in &m.vertices {
                let n = Vec3::from(v.normal).length();
                assert!((n - 1.0).abs() < 1e-3, "{g:?} normal len {n}");
            }
        }
    }

    #[test]
    fn terrain_faces_up_and_follows_the_heightfield() {
        let t: motion_sdk_spec::Terrain =
            serde_json::from_str(r#"{"resolution":8,"height":3,"size":[20,10]}"#).unwrap();
        let m = build(&Geometry::Terrain(t));
        assert_eq!(m.vertices.len(), 81);
        for tri in m.indices.chunks(3) {
            let p = |i: u32| Vec3::from(m.vertices[i as usize].position);
            let n = (p(tri[1]) - p(tri[0])).cross(p(tri[2]) - p(tri[0]));
            assert!(n.y > 0.0);
        }
        for v in &m.vertices {
            let [x, y, z] = v.position;
            assert!((y - t.height_at(x, z)).abs() < 1e-6);
        }
    }

    #[test]
    fn triangles_face_outward() {
        // For convex shapes, the winding normal points away from the center.
        for g in [
            r#"{"box":{}}"#,
            r#"{"sphere":{}}"#,
            r#"{"icosahedron":{"detail":2}}"#,
            r#"{"cylinder":{}}"#,
            r#"{"rounded_box":{}}"#,
        ] {
            let m = build(&serde_json::from_str(g).unwrap());
            let mut outward = 0;
            for tri in m.indices.chunks(3) {
                let [a, b, c] = [0, 1, 2].map(|k| Vec3::from(m.vertices[tri[k] as usize].position));
                let n = (b - a).cross(c - a);
                if n.length_squared() < 1e-12 {
                    outward += 1;
                    continue;
                }
                if n.dot((a + b + c) / 3.0) > 0.0 {
                    outward += 1;
                }
            }
            assert_eq!(outward, m.indices.len() / 3, "{g}");
        }
    }

    #[test]
    fn deterministic() {
        let g: Geometry = serde_json::from_str(r#"{"torus_knot":{}}"#).unwrap();
        assert_eq!(build(&g).vertices, build(&g).vertices);
    }

    #[test]
    fn tangents_run_along_u_with_the_bitangent_up_the_image() {
        let g: Geometry = serde_json::from_str(r#"{"plane":{}}"#).unwrap();
        let mut d = build(&g);
        simple_tangents(&mut d.vertices, &d.indices);
        for v in &d.vertices {
            let (t, n) = (Vec3::from_slice(&v.tangent[..3]), Vec3::from(v.normal));
            assert!(t.dot(n).abs() < 1e-5 && (t.length() - 1.0).abs() < 1e-5);
            // Bitangent = cross(n, t) * w points toward decreasing v (up the image).
            let b = n.cross(t) * v.tangent[3];
            let up = d.vertices.iter().find(|o| o.uv[1] < v.uv[1] - 0.1);
            if let Some(o) = up {
                let dp = Vec3::from(o.position) - Vec3::from(v.position);
                assert!(b.dot(dp) > 0.0);
            }
        }
    }

    /// The built-in shortcut agrees with MikkTSpace on smooth shapes.
    #[cfg(feature = "models")]
    #[test]
    fn simple_tangents_match_mikktspace() {
        for src in [
            r#"{"plane":{}}"#,
            r#"{"sphere":{"segments":32}}"#,
            r#"{"torus":{}}"#,
        ] {
            let g: Geometry = serde_json::from_str(src).unwrap();
            let (mut a, mut b) = (build(&g), build(&g));
            simple_tangents(&mut a.vertices, &a.indices);
            generate_tangents(&mut b.vertices, &b.indices);
            let close = a
                .vertices
                .iter()
                .zip(&b.vertices)
                .filter(|(x, y)| {
                    let (tx, ty) = (
                        Vec3::from_slice(&x.tangent[..3]),
                        Vec3::from_slice(&y.tangent[..3]),
                    );
                    tx.dot(ty) > 0.95 && x.tangent[3] == y.tangent[3]
                })
                .count();
            // Seams and poles may differ.
            assert!(
                close * 10 >= a.vertices.len() * 9,
                "{src}: {close}/{}",
                a.vertices.len()
            );
        }
    }
}
