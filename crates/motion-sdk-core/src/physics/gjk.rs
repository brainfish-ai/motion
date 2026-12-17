//! Narrowphase contact generation:
//! - Analytical fast paths for Sphere, Capsule, and Sphere/Capsule vs Box
//! - Exact 15-axis SAT + Sutherland-Hodgman face clipping for Box vs Box
//! - GJK + EPA + face-clipped 4-point contact manifolds for Convex Hulls
//! - Primitive / Hull vs static Triangle contacts (with BVH queries)

use glam::{Mat3, Quat, Vec3};

use super::hull::ConvexHull;
use super::trimesh::TriMesh;
use super::{Contact, Rb, Shape};

/// Reusable scratch buffers for zero-allocation GJK/EPA + BVH queries.
#[derive(Default)]
pub(crate) struct NarrowScratch {
    epa_verts: Vec<MinkowskiVert>,
    epa_faces: Vec<EpaFace>,
    epa_edges: Vec<(usize, usize)>,
    bvh_stack: Vec<u32>,
    tri_contacts: Vec<Contact>,
    poly_a: Vec<ClipVert>,
    poly_b: Vec<ClipVert>,
    ref_buf: Vec<ClipVert>,
    inc_buf: Vec<ClipVert>,
    hull_cands: Vec<Contact>,
}

#[derive(Debug, Clone, Copy)]
struct MinkowskiVert {
    p: Vec3,
    /// Witness point on shape B (`M = B - A`, so outward normal points B -> A).
    b: Vec3,
    /// Witness point on shape A.
    a: Vec3,
}

#[derive(Debug, Clone, Copy)]
struct EpaFace {
    v: [usize; 3],
    normal: Vec3,
    dist: f32,
}

#[derive(Debug, Clone, Copy)]
struct ClipVert {
    p: Vec3,
    feature: u32,
}

#[derive(Debug, Clone, Copy)]
enum SupportShape<'a> {
    Sphere {
        pos: Vec3,
        radius: f32,
    },
    Box {
        pos: Vec3,
        rot: Mat3,
        half: Vec3,
    },
    Capsule {
        p0: Vec3,
        p1: Vec3,
        radius: f32,
    },
    Hull {
        pos: Vec3,
        rot: Mat3,
        scale: f32,
        hull: &'a ConvexHull,
    },
    Triangle {
        v: [Vec3; 3],
    },
}

impl<'a> SupportShape<'a> {
    #[inline]
    fn center(&self) -> Vec3 {
        match *self {
            Self::Sphere { pos, .. } | Self::Box { pos, .. } => pos,
            Self::Capsule { p0, p1, .. } => (p0 + p1) * 0.5,
            Self::Hull {
                pos,
                rot,
                scale,
                hull,
            } => pos + rot * (hull.center * scale),
            Self::Triangle { v } => (v[0] + v[1] + v[2]) * (1.0 / 3.0),
        }
    }

    #[inline]
    fn support(&self, dir: Vec3) -> Vec3 {
        match *self {
            Self::Sphere { pos, radius } => {
                let l = dir.length();
                if l > 1e-8 {
                    pos + dir * (radius / l)
                } else {
                    pos + Vec3::X * radius
                }
            }
            Self::Box { pos, rot, half } => {
                let ld = rot.transpose() * dir;
                let s = Vec3::new(
                    if ld.x >= 0.0 { half.x } else { -half.x },
                    if ld.y >= 0.0 { half.y } else { -half.y },
                    if ld.z >= 0.0 { half.z } else { -half.z },
                );
                pos + rot * s
            }
            Self::Capsule { p0, p1, radius } => {
                let end = if p0.dot(dir) >= p1.dot(dir) { p0 } else { p1 };
                let l = dir.length();
                if l > 1e-8 {
                    end + dir * (radius / l)
                } else {
                    end + Vec3::X * radius
                }
            }
            Self::Hull {
                pos,
                rot,
                scale,
                hull,
            } => {
                let ld = rot.transpose() * dir;
                let (_, v) = hull.support(ld);
                pos + rot * (v * scale)
            }
            Self::Triangle { v } => {
                let d0 = v[0].dot(dir);
                let d1 = v[1].dot(dir);
                let d2 = v[2].dot(dir);
                if d0 >= d1 && d0 >= d2 {
                    v[0]
                } else if d1 >= d2 {
                    v[1]
                } else {
                    v[2]
                }
            }
        }
    }
}

/// Collection of prebuilt convex hulls and static triangle meshes referenced
/// by `u32` handles inside [`Shape`].
#[derive(Debug, Clone, Default)]
pub(crate) struct ColliderStore {
    pub hulls: Vec<ConvexHull>,
    pub meshes: Vec<TriMesh>,
}

/// Generate ground-plane contacts for dynamic body `i`.
pub(crate) fn collide_ground(
    i: usize,
    a: &Rb,
    aabb_min_y: f32,
    y: f32,
    store: &ColliderStore,
    out: &mut Vec<Contact>,
) {
    if aabb_min_y >= y {
        return;
    }
    match a.shape {
        Shape::Sphere(r) => {
            let d = y - (a.pos.y - r);
            if d > 0.0 {
                out.push(Contact::new(i, None, a.pos - Vec3::Y * r, Vec3::Y, d, 0));
            }
        }
        Shape::Box(h) => {
            let m = Mat3::from_quat(a.rot);
            let mut best = [Contact::ZERO; 8];
            let mut count = 0usize;
            for sx in [-1.0f32, 1.0] {
                for sy in [-1.0f32, 1.0] {
                    for sz in [-1.0f32, 1.0] {
                        let p = a.pos + m * (h * Vec3::new(sx, sy, sz));
                        let depth = y - p.y;
                        if depth > 0.0 {
                            let fid = ((sx > 0.0) as u32)
                                | (((sy > 0.0) as u32) << 1)
                                | (((sz > 0.0) as u32) << 2);
                            best[count] = Contact::new(i, None, p, Vec3::Y, depth, fid);
                            count += 1;
                        }
                    }
                }
            }
            push_reduced_manifold(&best[..count], Vec3::Y, out);
        }
        Shape::Capsule { radius, half_len } => {
            let (p0, p1) = capsule_endpoints(a, half_len);
            for (k, p) in [p0, p1].into_iter().enumerate() {
                let d = y - (p.y - radius);
                if d > 0.0 {
                    out.push(Contact::new(
                        i,
                        None,
                        p - Vec3::Y * radius,
                        Vec3::Y,
                        d,
                        k as u32,
                    ));
                }
            }
        }
        Shape::Hull { id, scale } => {
            let hull = &store.hulls[id as usize];
            let m = Mat3::from_quat(a.rot);
            let mut cands = [Contact::ZERO; 64];
            let mut count = 0usize;
            for (vi, &lv) in hull.vertices.iter().enumerate() {
                let p = a.pos + m * (lv * scale);
                let depth = y - p.y;
                if depth > 0.0 && count < cands.len() {
                    cands[count] = Contact::new(i, None, p, Vec3::Y, depth, vi as u32);
                    count += 1;
                }
            }
            push_reduced_manifold(&cands[..count], Vec3::Y, out);
        }
        Shape::Mesh(_) => {}
    }
}

/// Generate contacts between body `i` (always dynamic) and body `j` (dynamic,
/// kinematic, or static). `Contact.normal` always points from `j` toward `i`.
pub(crate) fn collide_pair(
    i: usize,
    a: &Rb,
    j: usize,
    b: &Rb,
    store: &ColliderStore,
    scratch: &mut NarrowScratch,
    out: &mut Vec<Contact>,
) {
    match (a.shape, b.shape) {
        (Shape::Mesh(_), _) => {}
        (_, Shape::Mesh(mi)) => {
            collide_vs_trimesh(i, a, j, b, &store.meshes[mi as usize], store, scratch, out);
        }
        (Shape::Sphere(ra), Shape::Sphere(rb)) => {
            let d = a.pos - b.pos;
            let l2 = d.length_squared();
            let sum = ra + rb;
            if l2 < sum * sum && l2 > 1e-12 {
                let l = l2.sqrt();
                let n = d / l;
                out.push(Contact::new(i, Some(j), a.pos - n * ra, n, sum - l, 0));
            }
        }
        (
            Shape::Capsule {
                radius: rc,
                half_len: hl,
            },
            Shape::Sphere(rs),
        ) => {
            let (p0, p1) = capsule_endpoints(a, hl);
            let c = closest_point_segment(b.pos, p0, p1);
            let d = c - b.pos;
            let l2 = d.length_squared();
            let sum = rc + rs;
            if l2 < sum * sum && l2 > 1e-12 {
                let l = l2.sqrt();
                let n = d / l;
                out.push(Contact::new(i, Some(j), b.pos + n * rs, n, sum - l, 0));
            }
        }
        (
            Shape::Sphere(rs),
            Shape::Capsule {
                radius: rc,
                half_len: hl,
            },
        ) => {
            let (p0, p1) = capsule_endpoints(b, hl);
            let c = closest_point_segment(a.pos, p0, p1);
            let d = c - a.pos;
            let l = d.length();
            let sum = rc + rs;
            if l < sum && l > 1e-6 {
                let n = d / l;
                out.push(Contact::new(i, Some(j), a.pos + n * rs, -n, sum - l, 0));
            }
        }
        (
            Shape::Capsule {
                radius: ra,
                half_len: hla,
            },
            Shape::Capsule {
                radius: rb,
                half_len: hlb,
            },
        ) => {
            let (a0, a1) = capsule_endpoints(a, hla);
            let (b0, b1) = capsule_endpoints(b, hlb);
            let (ca, cb) = closest_segment_segment(a0, a1, b0, b1);
            let d = ca - cb;
            let l2 = d.length_squared();
            let sum = ra + rb;
            if l2 < sum * sum && l2 > 1e-12 {
                let l = l2.sqrt();
                let n = d / l;
                out.push(Contact::new(i, Some(j), cb + n * rb, n, sum - l, 0));
            }
        }
        (Shape::Sphere(r), Shape::Box(h)) => {
            if let Some((pt, n, depth)) = sphere_vs_box(a.pos, r, b.pos, b.rot, h) {
                out.push(Contact::new(i, Some(j), pt, n, depth, 0));
            }
        }
        (Shape::Box(h), Shape::Sphere(r)) => {
            if let Some((pt, n, depth)) = sphere_vs_box(b.pos, r, a.pos, a.rot, h) {
                out.push(Contact::new(i, Some(j), pt, -n, depth, 0));
            }
        }
        (
            Shape::Capsule {
                radius: r,
                half_len: hl,
            },
            Shape::Box(h),
        ) => {
            let (p0, p1) = capsule_endpoints(a, hl);
            if let Some((pt, n, depth)) = capsule_vs_box(p0, p1, r, b.pos, b.rot, h) {
                out.push(Contact::new(i, Some(j), pt, n, depth, 0));
            }
        }
        (
            Shape::Box(h),
            Shape::Capsule {
                radius: r,
                half_len: hl,
            },
        ) => {
            let (p0, p1) = capsule_endpoints(b, hl);
            if let Some((pt, n, depth)) = capsule_vs_box(p0, p1, r, a.pos, a.rot, h) {
                out.push(Contact::new(i, Some(j), pt, -n, depth, 0));
            }
        }
        (Shape::Box(ha), Shape::Box(hb)) => {
            collide_box_box(i, a, ha, j, b, hb, scratch, out);
        }
        (Shape::Hull { .. }, _) | (_, Shape::Hull { .. }) => {
            collide_convex_pair(i, a, j, b, store, scratch, out);
        }
    }
}

#[inline]
pub(crate) fn capsule_endpoints(rb: &Rb, half_len: f32) -> (Vec3, Vec3) {
    let axis = rb.rot * Vec3::Y * half_len;
    (rb.pos - axis, rb.pos + axis)
}

#[inline]
pub(crate) fn closest_point_segment(p: Vec3, a: Vec3, b: Vec3) -> Vec3 {
    let ab = b - a;
    let ab2 = ab.length_squared();
    if ab2 <= 1e-8 {
        return a;
    }
    a + ab * ((p - a).dot(ab) / ab2).clamp(0.0, 1.0)
}

pub(crate) fn closest_segment_segment(p0: Vec3, p1: Vec3, q0: Vec3, q1: Vec3) -> (Vec3, Vec3) {
    let d1 = p1 - p0;
    let d2 = q1 - q0;
    let r = p0 - q0;
    let a = d1.dot(d1);
    let e = d2.dot(d2);
    let f = d2.dot(r);
    let (s, t) = if a <= 1e-8 && e <= 1e-8 {
        (0.0, 0.0)
    } else if a <= 1e-8 {
        (0.0, (f / e).clamp(0.0, 1.0))
    } else {
        let c = d1.dot(r);
        if e <= 1e-8 {
            ((-c / a).clamp(0.0, 1.0), 0.0)
        } else {
            let b = d1.dot(d2);
            let denom = a * e - b * b;
            let mut s = if denom != 0.0 {
                ((b * f - c * e) / denom).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let mut t = (b * s + f) / e;
            if t < 0.0 {
                t = 0.0;
                s = (-c / a).clamp(0.0, 1.0);
            } else if t > 1.0 {
                t = 1.0;
                s = ((b - c) / a).clamp(0.0, 1.0);
            }
            (s, t)
        }
    };
    (p0 + d1 * s, q0 + d2 * t)
}

fn inside_box(bpos: Vec3, brot: Quat, h: Vec3, p: Vec3) -> Option<(f32, Vec3)> {
    let q = brot.inverse() * (p - bpos);
    let d = h - q.abs();
    if d.min_element() <= 0.0 {
        return None;
    }
    let (axis, depth) = if d.x <= d.y && d.x <= d.z {
        (Vec3::X * if q.x >= 0.0 { 1.0 } else { -1.0 }, d.x)
    } else if d.y <= d.z {
        (Vec3::Y * if q.y >= 0.0 { 1.0 } else { -1.0 }, d.y)
    } else {
        (Vec3::Z * if q.z >= 0.0 { 1.0 } else { -1.0 }, d.z)
    };
    Some((depth, brot * axis))
}

fn sphere_vs_box(spos: Vec3, r: f32, bpos: Vec3, brot: Quat, h: Vec3) -> Option<(Vec3, Vec3, f32)> {
    let q = brot.inverse() * (spos - bpos);
    let c = q.clamp(-h, h);
    if q == c {
        let (d, n) = inside_box(bpos, brot, h, spos)?;
        Some((spos - n * r, n, d + r))
    } else {
        let d = q - c;
        let l2 = d.length_squared();
        if l2 >= r * r || l2 < 1e-12 {
            return None;
        }
        let l = l2.sqrt();
        let n = brot * (d / l);
        Some((bpos + brot * c, n, r - l))
    }
}

fn capsule_vs_box(
    p0: Vec3,
    p1: Vec3,
    r: f32,
    bpos: Vec3,
    brot: Quat,
    h: Vec3,
) -> Option<(Vec3, Vec3, f32)> {
    let inv = brot.inverse();
    let mid = (p0 + p1) * 0.5;
    let q0 = inv * (p0 - bpos);
    let q1 = inv * (p1 - bpos);
    let c_center = closest_point_segment(bpos, p0, p1);
    let q_mid_clamp = ((q0 + q1) * 0.5).clamp(-h, h);
    let c_surf = closest_point_segment(bpos + brot * q_mid_clamp, p0, p1);
    let mut best_depth = 0.0f32;
    let mut best = None;
    for sp in [p0, mid, p1, c_center, c_surf] {
        if let Some((pt, n, depth)) = sphere_vs_box(sp, r, bpos, brot, h) {
            if depth > best_depth {
                best_depth = depth;
                best = Some((pt, n, depth));
            }
        }
    }
    best
}

// ============================================================ Box-Box 15-axis SAT + Clipping

fn box_face_polygon(pos: Vec3, m: &Mat3, h: Vec3, face_idx: usize) -> (Vec3, f32, [ClipVert; 4]) {
    let axis = face_idx >> 1;
    let sign = if face_idx & 1 == 0 { 1.0f32 } else { -1.0f32 };
    let (u_ax, v_ax) = match axis {
        0 => (1, 2),
        1 => (2, 0),
        _ => (0, 1),
    };
    let n = m.col(axis) * sign;
    let u = m.col(u_ax) * h[u_ax];
    let v = m.col(v_ax) * h[v_ax];
    let fc = pos + n * h[axis];
    // CCW order viewed from outside along `n`.
    let (c0, c1, c2, c3) = if sign > 0.0 {
        (fc - u - v, fc + u - v, fc + u + v, fc - u + v)
    } else {
        (fc - u - v, fc - u + v, fc + u + v, fc + u - v)
    };
    let base = (face_idx as u32) << 4;
    let verts = [
        ClipVert {
            p: c0,
            feature: base,
        },
        ClipVert {
            p: c1,
            feature: base | 1,
        },
        ClipVert {
            p: c2,
            feature: base | 2,
        },
        ClipVert {
            p: c3,
            feature: base | 3,
        },
    ];
    (n, n.dot(fc), verts)
}

fn box_best_face(m: &Mat3, dir: Vec3) -> usize {
    let mut best_f = 0usize;
    let mut best_d = f32::NEG_INFINITY;
    for ax in 0..3 {
        let d = m.col(ax).dot(dir);
        if d > best_d {
            best_d = d;
            best_f = ax * 2;
        }
        if -d > best_d {
            best_d = -d;
            best_f = ax * 2 + 1;
        }
    }
    best_f
}

fn box_support_edge(pos: Vec3, m: &Mat3, h: Vec3, edge_axis: usize, dir: Vec3) -> (Vec3, Vec3) {
    let mut p = pos;
    for ax in 0..3 {
        if ax != edge_axis {
            let s = if m.col(ax).dot(dir) >= 0.0 { 1.0 } else { -1.0 };
            p += m.col(ax) * (h[ax] * s);
        }
    }
    let ext = m.col(edge_axis) * h[edge_axis];
    (p - ext, p + ext)
}

#[allow(clippy::too_many_arguments)]
fn collide_box_box(
    i: usize,
    a: &Rb,
    ha: Vec3,
    j: usize,
    b: &Rb,
    hb: Vec3,
    scratch: &mut NarrowScratch,
    out: &mut Vec<Contact>,
) {
    let ra = Mat3::from_quat(a.rot);
    let rb = Mat3::from_quat(b.rot);
    let d = a.pos - b.pos; // B -> A

    let reach = |m: &Mat3, h: Vec3, n: Vec3| {
        m.x_axis.dot(n).abs() * h.x + m.y_axis.dot(n).abs() * h.y + m.z_axis.dot(n).abs() * h.z
    };

    let mut best_overlap = f32::INFINITY;
    let mut best_axis = 0usize;
    let mut best_normal = Vec3::Y; // from B toward A

    // 6 face axes (0..3 from A, 3..6 from B).
    for k in 0..6 {
        let n = if k < 3 { ra.col(k) } else { rb.col(k - 3) };
        let overlap = reach(&ra, ha, n) + reach(&rb, hb, n) - d.dot(n).abs();
        if overlap <= 0.0 {
            return;
        }
        // Slight preference for A's faces to avoid frame-to-frame flip-flops.
        let biased = if k >= 3 {
            overlap * 1.001 + 1e-5
        } else {
            overlap
        };
        if biased < best_overlap {
            best_overlap = biased;
            best_axis = k;
            best_normal = if d.dot(n) < 0.0 { -n } else { n };
        }
    }

    // 9 edge-edge cross axes (6..15). Slight relative margin so flat face
    // contacts stay face contacts instead of flickering to edge axes.
    let face_best = best_overlap;
    let mut best_edge_depth = f32::INFINITY;
    for ia in 0..3 {
        let ea = ra.col(ia);
        for ib in 0..3 {
            let eb = rb.col(ib);
            let raw = ea.cross(eb);
            let len2 = raw.length_squared();
            if len2 < 1e-6 {
                continue;
            }
            let n = raw / len2.sqrt();
            let overlap = reach(&ra, ha, n) + reach(&rb, hb, n) - d.dot(n).abs();
            if overlap <= 0.0 {
                return;
            }
            let biased = overlap * 1.03 + 1e-4;
            if biased < face_best && overlap < best_edge_depth {
                best_edge_depth = overlap;
                best_axis = 6 + ia * 3 + ib;
                best_normal = if d.dot(n) < 0.0 { -n } else { n };
            }
        }
    }

    if best_axis >= 6 {
        let eidx = best_axis - 6;
        let ia = eidx / 3;
        let ib = eidx % 3;
        let (a0, a1) = box_support_edge(a.pos, &ra, ha, ia, -best_normal);
        let (b0, b1) = box_support_edge(b.pos, &rb, hb, ib, best_normal);
        let (ca, cb) = closest_segment_segment(a0, a1, b0, b1);
        out.push(Contact::new(
            i,
            Some(j),
            (ca + cb) * 0.5,
            best_normal,
            best_edge_depth,
            (best_axis as u32) << 16,
        ));
        return;
    }

    // Face-face clipping: reference box owns the winning face axis.
    let ref_is_a = best_axis < 3;
    let (ref_pos, ref_m, ref_h, inc_pos, inc_m, inc_h, ref_dir) = if ref_is_a {
        (a.pos, &ra, ha, b.pos, &rb, hb, -best_normal)
    } else {
        (b.pos, &rb, hb, a.pos, &ra, ha, best_normal)
    };

    let ref_face = box_best_face(ref_m, ref_dir);
    let (ref_n, ref_d, ref_poly) = box_face_polygon(ref_pos, ref_m, ref_h, ref_face);
    let inc_face = box_best_face(inc_m, -ref_n);
    let (_, _, inc_poly) = box_face_polygon(inc_pos, inc_m, inc_h, inc_face);

    clip_polygon_to_face(&ref_poly, ref_n, &inc_poly, scratch);

    let mut cands = [Contact::ZERO; 16];
    let mut count = 0usize;
    let pair_tag =
        ((ref_is_a as u32) << 20) | ((ref_face as u32) << 16) | ((inc_face as u32) << 12);
    for cv in &scratch.poly_a {
        let depth = ref_d - cv.p.dot(ref_n);
        if depth > 0.0 && count < cands.len() {
            let pt = cv.p + ref_n * (depth * 0.5);
            cands[count] = Contact::new(
                i,
                Some(j),
                pt,
                best_normal,
                depth,
                pair_tag | (cv.feature & 0xFFF),
            );
            count += 1;
        }
    }
    push_reduced_manifold(&cands[..count], best_normal, out);
}

// ============================================================ GJK + EPA + Hull Clipping

fn minkowski_support(a: &SupportShape<'_>, b: &SupportShape<'_>, dir: Vec3) -> MinkowskiVert {
    // M = B - A so the outward normal at the closest face points B -> A.
    let sb = b.support(dir);
    let sa = a.support(-dir);
    MinkowskiVert {
        p: sb - sa,
        b: sb,
        a: sa,
    }
}

struct Simplex {
    verts: [MinkowskiVert; 4],
    len: usize,
}

impl Simplex {
    fn new(v: MinkowskiVert) -> Self {
        Self {
            verts: [v; 4],
            len: 1,
        }
    }
    fn push(&mut self, v: MinkowskiVert) {
        for k in (1..=self.len.min(3)).rev() {
            self.verts[k] = self.verts[k - 1];
        }
        self.verts[0] = v;
        self.len = (self.len + 1).min(4);
    }
}

fn gjk_intersect(a: &SupportShape<'_>, b: &SupportShape<'_>) -> Option<Simplex> {
    let mut dir = b.center() - a.center();
    if dir.length_squared() < 1e-10 {
        dir = Vec3::X;
    }
    let first = minkowski_support(a, b, dir);
    if first.p.dot(dir) < 0.0 {
        return None;
    }
    let mut s = Simplex::new(first);
    dir = -first.p;
    if dir.length_squared() < 1e-12 {
        return Some(s);
    }

    for _ in 0..32 {
        let v = minkowski_support(a, b, dir);
        if v.p.dot(dir) < 0.0 {
            return None;
        }
        s.push(v);
        if advance_simplex(&mut s, &mut dir) {
            return Some(s);
        }
        if dir.length_squared() < 1e-12 {
            return Some(s);
        }
    }
    None
}

fn advance_simplex(s: &mut Simplex, dir: &mut Vec3) -> bool {
    match s.len {
        2 => {
            let a = s.verts[0].p;
            let b = s.verts[1].p;
            let ab = b - a;
            let ao = -a;
            if ab.dot(ao) > 0.0 {
                *dir = ab.cross(ao).cross(ab);
                if dir.length_squared() < 1e-12 {
                    *dir = any_perp(ab);
                }
            } else {
                s.len = 1;
                *dir = ao;
            }
            false
        }
        3 => {
            let a = s.verts[0].p;
            let b = s.verts[1].p;
            let c = s.verts[2].p;
            let ab = b - a;
            let ac = c - a;
            let ao = -a;
            let abc = ab.cross(ac);
            if abc.cross(ac).dot(ao) > 0.0 {
                if ac.dot(ao) > 0.0 {
                    s.verts[1] = s.verts[2];
                    s.len = 2;
                    *dir = ac.cross(ao).cross(ac);
                } else {
                    s.len = 2;
                    return advance_simplex(s, dir);
                }
            } else if ab.cross(abc).dot(ao) > 0.0 {
                s.len = 2;
                return advance_simplex(s, dir);
            } else if abc.dot(ao) > 0.0 {
                *dir = abc;
            } else {
                s.verts.swap(1, 2);
                *dir = -abc;
            }
            false
        }
        4 => {
            let a = s.verts[0].p;
            let b = s.verts[1].p;
            let c = s.verts[2].p;
            let d = s.verts[3].p;
            let ab = b - a;
            let ac = c - a;
            let ad = d - a;
            let ao = -a;

            let abc = ab.cross(ac);
            let acd = ac.cross(ad);
            let adb = ad.cross(ab);

            if abc.dot(ao) > 0.0 {
                s.len = 3;
                return advance_simplex(s, dir);
            }
            if acd.dot(ao) > 0.0 {
                s.verts[1] = s.verts[2];
                s.verts[2] = s.verts[3];
                s.len = 3;
                return advance_simplex(s, dir);
            }
            if adb.dot(ao) > 0.0 {
                s.verts[2] = s.verts[1];
                s.verts[1] = s.verts[3];
                s.len = 3;
                return advance_simplex(s, dir);
            }
            true
        }
        _ => false,
    }
}

fn any_perp(v: Vec3) -> Vec3 {
    let other = if v.x.abs() < 0.9 { Vec3::X } else { Vec3::Y };
    v.cross(other).normalize_or(Vec3::Z)
}

#[derive(Debug, Clone, Copy)]
struct EpaHit {
    normal: Vec3,
    depth: f32,
    point_a: Vec3,
    point_b: Vec3,
}

fn make_epa_face(
    verts: &[MinkowskiVert],
    mut i0: usize,
    mut i1: usize,
    i2: usize,
    inside: Vec3,
) -> Option<EpaFace> {
    let a = verts[i0].p;
    let b = verts[i1].p;
    let c = verts[i2].p;
    let mut n = (b - a).cross(c - a);
    let len = n.length();
    if len <= 1e-9 {
        return None;
    }
    n /= len;
    if n.dot(a - inside) < 0.0 {
        std::mem::swap(&mut i0, &mut i1);
        n = -n;
    }
    let dist = n.dot(verts[i0].p);
    Some(EpaFace {
        v: [i0, i1, i2],
        normal: n,
        dist,
    })
}

/// Inflate a 1-, 2-, or 3-point GJK simplex into a non-degenerate tetrahedron
/// so EPA always starts with a valid closed 3D polytope containing the origin.
fn inflate_simplex_to_tetra(
    a: &SupportShape<'_>,
    b: &SupportShape<'_>,
    mut s: Simplex,
) -> Option<[MinkowskiVert; 4]> {
    const DIRS: [Vec3; 6] = [
        Vec3::X,
        Vec3::NEG_X,
        Vec3::Y,
        Vec3::NEG_Y,
        Vec3::Z,
        Vec3::NEG_Z,
    ];
    if s.len == 1 {
        for d in DIRS {
            let v = minkowski_support(a, b, d);
            if v.p.distance_squared(s.verts[0].p) > 1e-8 {
                s.push(v);
                break;
            }
        }
    }
    if s.len == 2 {
        let ab = s.verts[1].p - s.verts[0].p;
        let perp = any_perp(ab);
        let probes = [perp, -perp, ab.cross(perp), -ab.cross(perp)];
        for d in probes {
            if d.length_squared() < 1e-10 {
                continue;
            }
            let v = minkowski_support(a, b, d);
            if (v.p - s.verts[0].p).cross(ab).length_squared() > 1e-8 {
                s.push(v);
                break;
            }
        }
    }
    if s.len == 3 {
        let n = (s.verts[1].p - s.verts[0].p).cross(s.verts[2].p - s.verts[0].p);
        for d in [n, -n] {
            if d.length_squared() < 1e-10 {
                continue;
            }
            let v = minkowski_support(a, b, d);
            let vol = (v.p - s.verts[0].p).dot(n).abs();
            if vol > 1e-8 {
                s.push(v);
                break;
            }
        }
    }
    if s.len < 4 {
        return None;
    }
    let vol = (s.verts[1].p - s.verts[0].p)
        .cross(s.verts[2].p - s.verts[0].p)
        .dot(s.verts[3].p - s.verts[0].p);
    if vol.abs() < 1e-10 {
        return None;
    }
    Some(s.verts)
}

fn epa(
    a: &SupportShape<'_>,
    b: &SupportShape<'_>,
    simplex: Simplex,
    scratch: &mut NarrowScratch,
) -> Option<EpaHit> {
    let tetra = inflate_simplex_to_tetra(a, b, simplex)?;
    scratch.epa_verts.clear();
    scratch.epa_faces.clear();
    scratch.epa_verts.extend_from_slice(&tetra);

    let inside = (tetra[0].p + tetra[1].p + tetra[2].p + tetra[3].p) * 0.25;
    for (i0, i1, i2) in [(0, 1, 2), (0, 3, 1), (1, 3, 2), (2, 3, 0)] {
        let f = make_epa_face(&scratch.epa_verts, i0, i1, i2, inside)?;
        scratch.epa_faces.push(f);
    }

    let mut best_f = scratch.epa_faces[0];
    for _ in 0..28 {
        let mut min_dist = f32::INFINITY;
        let mut found = None;
        for (fi, f) in scratch.epa_faces.iter().enumerate() {
            if f.dist < min_dist {
                min_dist = f.dist;
                found = Some(fi);
            }
        }
        let fi = found?;
        let f = scratch.epa_faces[fi];
        best_f = f;
        let sup = minkowski_support(a, b, f.normal);
        let s_dist = sup.p.dot(f.normal);
        if s_dist - f.dist < 5e-4 {
            break;
        }
        if scratch.epa_verts.len() >= 96 {
            break;
        }

        let new_vi = scratch.epa_verts.len();
        scratch.epa_verts.push(sup);
        scratch.epa_edges.clear();

        let mut any_visible = false;
        let mut i = 0;
        while i < scratch.epa_faces.len() {
            let face = scratch.epa_faces[i];
            if face.normal.dot(sup.p) - face.dist > 1e-6 {
                any_visible = true;
                let [v0, v1, v2] = face.v;
                for (u, v) in [(v0, v1), (v1, v2), (v2, v0)] {
                    if let Some(pos) = scratch
                        .epa_edges
                        .iter()
                        .position(|&(x, y)| x == v && y == u)
                    {
                        scratch.epa_edges.swap_remove(pos);
                    } else {
                        scratch.epa_edges.push((u, v));
                    }
                }
                scratch.epa_faces.swap_remove(i);
            } else {
                i += 1;
            }
        }
        if !any_visible || scratch.epa_edges.len() < 3 {
            break;
        }
        for &(u, v) in &scratch.epa_edges {
            if let Some(nf) = make_epa_face(&scratch.epa_verts, u, v, new_vi, inside) {
                scratch.epa_faces.push(nf);
            }
        }
    }

    let f = best_f;
    if f.dist <= 0.0 || !f.normal.is_finite() {
        return None;
    }
    let v0 = scratch.epa_verts[f.v[0]];
    let v1 = scratch.epa_verts[f.v[1]];
    let v2 = scratch.epa_verts[f.v[2]];
    let proj = f.normal * f.dist;
    let (w0, w1, w2) = barycentric(proj, v0.p, v1.p, v2.p);
    let point_a = v0.a * w0 + v1.a * w1 + v2.a * w2;
    let point_b = v0.b * w0 + v1.b * w1 + v2.b * w2;
    Some(EpaHit {
        normal: f.normal,
        depth: f.dist,
        point_a,
        point_b,
    })
}

fn barycentric(p: Vec3, a: Vec3, b: Vec3, c: Vec3) -> (f32, f32, f32) {
    let v0 = b - a;
    let v1 = c - a;
    let v2 = p - a;
    let d00 = v0.dot(v0);
    let d01 = v0.dot(v1);
    let d11 = v1.dot(v1);
    let d20 = v2.dot(v0);
    let d21 = v2.dot(v1);
    let denom = d00 * d11 - d01 * d01;
    if denom.abs() < 1e-10 {
        return (1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0);
    }
    let v = (d11 * d20 - d01 * d21) / denom;
    let w = (d00 * d21 - d01 * d20) / denom;
    let u = 1.0 - v - w;
    if u.is_finite() && v.is_finite() && w.is_finite() {
        (u.clamp(0.0, 1.0), v.clamp(0.0, 1.0), w.clamp(0.0, 1.0))
    } else {
        (1.0 / 3.0, 1.0 / 3.0, 1.0 / 3.0)
    }
}

#[inline]
fn bounding_sphere_of(rb: &Rb, store: &ColliderStore) -> Option<(Vec3, f32)> {
    Some(match rb.shape {
        Shape::Sphere(r) => (rb.pos, r),
        Shape::Box(h) => (rb.pos, h.length()),
        Shape::Capsule { radius, half_len } => (rb.pos, radius + half_len),
        Shape::Hull { id, scale } => {
            let h = &store.hulls[id as usize];
            (
                rb.pos + rb.rot * (h.center * scale),
                h.bounding_radius * scale,
            )
        }
        Shape::Mesh(_) => return None,
    })
}

fn support_shape_of<'a>(rb: &Rb, store: &'a ColliderStore) -> Option<SupportShape<'a>> {
    Some(match rb.shape {
        Shape::Sphere(radius) => SupportShape::Sphere {
            pos: rb.pos,
            radius,
        },
        Shape::Box(half) => SupportShape::Box {
            pos: rb.pos,
            rot: Mat3::from_quat(rb.rot),
            half,
        },
        Shape::Capsule { radius, half_len } => {
            let (p0, p1) = capsule_endpoints(rb, half_len);
            SupportShape::Capsule { p0, p1, radius }
        }
        Shape::Hull { id, scale } => SupportShape::Hull {
            pos: rb.pos,
            rot: Mat3::from_quat(rb.rot),
            scale,
            hull: &store.hulls[id as usize],
        },
        Shape::Mesh(_) => return None,
    })
}

/// Extract a shape's face polygon best aligned with `world_dir` (for Hull or Box).
fn face_polygon_for_body(
    rb: &Rb,
    world_dir: Vec3,
    store: &ColliderStore,
    out: &mut Vec<ClipVert>,
) -> Option<(usize, Vec3, f32)> {
    out.clear();
    match rb.shape {
        Shape::Hull { id, scale } => {
            let hull = &store.hulls[id as usize];
            let local_dir = rb.rot.inverse() * world_dir;
            let fi = hull.best_face(local_dir);
            let f = &hull.faces[fi];
            let wn = rb.rot * f.normal;
            let base = (fi as u32) << 6;
            for (k, &vi) in f.verts.iter().enumerate() {
                out.push(ClipVert {
                    p: rb.pos + rb.rot * (hull.vertices[vi as usize] * scale),
                    feature: base | (k as u32 & 63),
                });
            }
            let d = wn.dot(out[0].p);
            Some((fi, wn, d))
        }
        Shape::Box(h) => {
            let m = Mat3::from_quat(rb.rot);
            let fi = box_best_face(&m, world_dir);
            let (wn, wd, poly) = box_face_polygon(rb.pos, &m, h, fi);
            out.extend_from_slice(&poly);
            Some((fi, wn, wd))
        }
        _ => None,
    }
}

fn collide_convex_pair(
    i: usize,
    a: &Rb,
    j: usize,
    b: &Rb,
    store: &ColliderStore,
    scratch: &mut NarrowScratch,
    out: &mut Vec<Contact>,
) {
    let (Some((ca, ra)), Some((cb, rb))) =
        (bounding_sphere_of(a, store), bounding_sphere_of(b, store))
    else {
        return;
    };
    let r_sum = ra + rb;
    if (cb - ca).length_squared() >= r_sum * r_sum {
        return;
    }
    let (Some(sa), Some(sb)) = (support_shape_of(a, store), support_shape_of(b, store)) else {
        return;
    };
    let Some(simplex) = gjk_intersect(&sa, &sb) else {
        return;
    };
    let Some(hit) = epa(&sa, &sb, simplex, scratch) else {
        return;
    };

    // For polygonal pairs (Hull/Hull or Hull/Box), clip the incident face onto
    // the reference face to obtain up to 4 stable manifold points.
    let poly_pair = matches!(a.shape, Shape::Hull { .. } | Shape::Box(_))
        && matches!(b.shape, Shape::Hull { .. } | Shape::Box(_));
    if poly_pair {
        let mut ref_buf = std::mem::take(&mut scratch.ref_buf);
        let mut inc_buf = std::mem::take(&mut scratch.inc_buf);
        let fa = face_polygon_for_body(a, -hit.normal, store, &mut ref_buf);
        let fb = face_polygon_for_body(b, hit.normal, store, &mut inc_buf);
        let mut emitted = false;
        if let (Some((fia, na, da)), Some((fib, nb, db))) = (fa, fb) {
            let align_a = na.dot(-hit.normal);
            let align_b = nb.dot(hit.normal);
            if align_a.max(align_b) > 0.85 {
                let ref_is_a = align_a + 1e-3 >= align_b;
                let (ref_poly, ref_n, ref_d, inc_poly, ref_id, inc_id) = if ref_is_a {
                    (&ref_buf, na, da, &inc_buf, fia, fib)
                } else {
                    (&inc_buf, nb, db, &ref_buf, fib, fia)
                };
                clip_polygon_to_face(ref_poly, ref_n, inc_poly, scratch);
                let pair_tag = ((ref_is_a as u32) << 20)
                    | ((ref_id as u32 & 0x3F) << 14)
                    | ((inc_id as u32 & 0x3F) << 8);
                scratch.hull_cands.clear();
                for cv in &scratch.poly_a {
                    let depth = ref_d - cv.p.dot(ref_n);
                    if depth > 0.0 {
                        let pt = cv.p + ref_n * (depth * 0.5);
                        scratch.hull_cands.push(Contact::new(
                            i,
                            Some(j),
                            pt,
                            hit.normal,
                            depth,
                            pair_tag | (cv.feature & 0xFF),
                        ));
                    }
                }
                if !scratch.hull_cands.is_empty() {
                    push_reduced_manifold(&scratch.hull_cands, hit.normal, out);
                    emitted = true;
                }
            }
        }
        scratch.ref_buf = ref_buf;
        scratch.inc_buf = inc_buf;
        if emitted {
            return;
        }
    }

    // Sphere/Capsule vs Hull, or edge-edge Hull/Hull contact: exact EPA witness.
    out.push(Contact::new(
        i,
        Some(j),
        (hit.point_a + hit.point_b) * 0.5,
        hit.normal,
        hit.depth,
        0,
    ));
}

// ============================================================ Static Triangle-Mesh Contacts

#[allow(clippy::too_many_arguments)]
fn collide_vs_trimesh(
    i: usize,
    a: &Rb,
    j: usize,
    b: &Rb,
    mesh: &TriMesh,
    store: &ColliderStore,
    scratch: &mut NarrowScratch,
    out: &mut Vec<Contact>,
) {
    let inv_b = b.rot.inverse();
    let a_loc_pos = inv_b * (a.pos - b.pos);
    let a_loc_rot = inv_b * a.rot;
    let a_loc_mat = Mat3::from_quat(a_loc_rot);
    let a_loc_vel = inv_b * a.vel;

    // Tight local AABB of dynamic body `a` inside static mesh `b`'s frame.
    let (qmin, qmax) = local_aabb_of_shape(a.shape, a_loc_pos, a_loc_rot, store);
    let pad = Vec3::splat(1e-3);

    scratch.tri_contacts.clear();
    let mut bvh_stack = std::mem::take(&mut scratch.bvh_stack);
    mesh.query_aabb(qmin - pad, qmax + pad, &mut bvh_stack, |ti| {
        let tri = mesh.triangles[ti];
        let v = [
            mesh.vertices[tri[0] as usize],
            mesh.vertices[tri[1] as usize],
            mesh.vertices[tri[2] as usize],
        ];
        let tri_n = mesh.normals[ti];
        match a.shape {
            Shape::Sphere(r) => {
                if let Some((pt, n, depth)) = sphere_vs_triangle(a_loc_pos, r, v, tri_n) {
                    scratch.tri_contacts.push(Contact::new(
                        i,
                        Some(j),
                        b.pos + b.rot * pt,
                        b.rot * n,
                        depth,
                        (ti as u32) << 4,
                    ));
                }
            }
            Shape::Capsule { radius, half_len } => {
                let axis = a_loc_rot * Vec3::Y * half_len;
                let p0 = a_loc_pos - axis;
                let p1 = a_loc_pos + axis;
                if let Some((pt, n, depth)) = capsule_vs_triangle(p0, p1, radius, v, tri_n) {
                    scratch.tri_contacts.push(Contact::new(
                        i,
                        Some(j),
                        b.pos + b.rot * pt,
                        b.rot * n,
                        depth,
                        (ti as u32) << 4,
                    ));
                }
            }
            Shape::Box(_) | Shape::Hull { .. } => {
                collide_poly_vs_triangle(
                    i, j, ti, a.shape, a_loc_pos, a_loc_rot, a_loc_mat, a_loc_vel, b, v, tri_n,
                    store, scratch,
                );
            }
            Shape::Mesh(_) => {}
        }
    });
    scratch.bvh_stack = bvh_stack;

    if scratch.tri_contacts.len() <= 4 {
        out.extend_from_slice(&scratch.tri_contacts);
    } else {
        // Reduce multi-triangle overlap to a stable 4-point support manifold
        // using the average normal of the deepest hits.
        let mut avg_n = Vec3::ZERO;
        for c in &scratch.tri_contacts {
            avg_n += c.normal * c.depth;
        }
        let n_ref = avg_n.normalize_or(scratch.tri_contacts[0].normal);
        push_reduced_manifold(&scratch.tri_contacts, n_ref, out);
    }
}

/// Multi-point clipped face manifold for Box / Hull against a single static
/// triangle, with a front-side anti-push-through guard so zero-thickness
/// terrain triangles never eject deeply pressed bodies downward through the ground.
#[allow(clippy::too_many_arguments)]
fn collide_poly_vs_triangle(
    i: usize,
    j: usize,
    ti: usize,
    a_shape: Shape,
    a_loc_pos: Vec3,
    a_loc_rot: Quat,
    a_loc_mat: Mat3,
    a_loc_vel: Vec3,
    b: &Rb,
    v: [Vec3; 3],
    tri_n: Vec3,
    store: &ColliderStore,
    scratch: &mut NarrowScratch,
) {
    let sa = match a_shape {
        Shape::Box(half) => SupportShape::Box {
            pos: a_loc_pos,
            rot: a_loc_mat,
            half,
        },
        Shape::Hull { id, scale } => SupportShape::Hull {
            pos: a_loc_pos,
            rot: a_loc_mat,
            scale,
            hull: &store.hulls[id as usize],
        },
        _ => return,
    };
    let sb = SupportShape::Triangle { v };
    let Some(simplex) = gjk_intersect(&sa, &sb) else {
        return;
    };
    let Some(hit) = epa(&sa, &sb, simplex, scratch) else {
        return;
    };

    let tri_d = tri_n.dot(v[0]);
    let sd_center = tri_n.dot(a_loc_pos) - tri_d;
    let max_sd = tri_n.dot(sa.support(tri_n)) - tri_d;
    let min_sd = tri_n.dot(sa.support(-tri_n)) - tri_d;
    let thick = (max_sd - min_sd).max(1e-4);

    let mut loc_n = clamp_tri_normal(hit.normal, tri_n);
    let mut loc_depth = hit.depth;
    if loc_n.dot(tri_n) < 0.0
        && max_sd > 0.0
        && (sd_center > -0.35 * thick || a_loc_vel.dot(tri_n) <= 0.0)
    {
        loc_n = tri_n;
        loc_depth = (-min_sd).clamp(1e-4, thick);
    }

    if loc_n.dot(tri_n) > 0.7 {
        let ref_tri = [
            ClipVert {
                p: v[0],
                feature: 0,
            },
            ClipVert {
                p: v[1],
                feature: 1,
            },
            ClipVert {
                p: v[2],
                feature: 2,
            },
        ];
        let mut inc_buf = std::mem::take(&mut scratch.inc_buf);
        inc_buf.clear();
        let fi = match a_shape {
            Shape::Box(half) => {
                let fi = box_best_face(&a_loc_mat, -tri_n);
                let (_, _, poly) = box_face_polygon(a_loc_pos, &a_loc_mat, half, fi);
                inc_buf.extend_from_slice(&poly);
                fi
            }
            Shape::Hull { id, scale } => {
                let hull = &store.hulls[id as usize];
                let fi = hull.best_face(a_loc_rot.inverse() * (-tri_n));
                let f = &hull.faces[fi];
                for (k, &vi) in f.verts.iter().enumerate() {
                    inc_buf.push(ClipVert {
                        p: a_loc_pos + a_loc_rot * (hull.vertices[vi as usize] * scale),
                        feature: k as u32 & 63,
                    });
                }
                fi
            }
            _ => unreachable!(),
        };
        clip_polygon_to_face(&ref_tri, tri_n, &inc_buf, scratch);
        scratch.inc_buf = inc_buf;

        let wn = b.rot * tri_n;
        let mut emitted = false;
        for cv in &scratch.poly_a {
            let depth = tri_d - cv.p.dot(tri_n);
            if depth > 0.0 {
                let wp = b.pos + b.rot * (cv.p + tri_n * (depth * 0.5));
                let fid = ((ti as u32) << 12) | ((fi as u32 & 0xF) << 8) | (cv.feature & 0xFF);
                scratch
                    .tri_contacts
                    .push(Contact::new(i, Some(j), wp, wn, depth, fid));
                emitted = true;
            }
        }
        if emitted {
            return;
        }
    }

    let wn = b.rot * loc_n;
    let wp = b.pos + b.rot * ((hit.point_a + hit.point_b) * 0.5);
    scratch.tri_contacts.push(Contact::new(
        i,
        Some(j),
        wp,
        wn,
        loc_depth,
        (ti as u32) << 12,
    ));
}

/// Prefer the triangle's face normal when a grazing internal-edge contact
/// already nearly aligns with it, reducing snagging across flat terrain seams.
#[inline]
fn clamp_tri_normal(n: Vec3, tri_n: Vec3) -> Vec3 {
    let dot = n.dot(tri_n);
    if dot > 0.92 {
        tri_n
    } else if dot < -0.92 {
        -tri_n
    } else {
        n
    }
}

/// Exact Voronoi closest point on triangle `(a, b, c)` to point `p` (Ericson).
pub(crate) fn closest_point_triangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3) -> Vec3 {
    let ab = b - a;
    let ac = c - a;
    let ap = p - a;
    let d1 = ab.dot(ap);
    let d2 = ac.dot(ap);
    if d1 <= 0.0 && d2 <= 0.0 {
        return a;
    }

    let bp = p - b;
    let d3 = ab.dot(bp);
    let d4 = ac.dot(bp);
    if d3 >= 0.0 && d4 <= d3 {
        return b;
    }

    let vc = d1 * d4 - d3 * d2;
    if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 {
        let v = d1 / (d1 - d3);
        return a + ab * v;
    }

    let cp = p - c;
    let d5 = ab.dot(cp);
    let d6 = ac.dot(cp);
    if d6 >= 0.0 && d5 <= d6 {
        return c;
    }

    let vb = d5 * d2 - d1 * d6;
    if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 {
        let w = d2 / (d2 - d6);
        return a + ac * w;
    }

    let va = d3 * d6 - d5 * d4;
    if va <= 0.0 && (d4 - d3) >= 0.0 && (d5 - d6) >= 0.0 {
        let w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        return b + (c - b) * w;
    }

    let denom = 1.0 / (va + vb + vc);
    let v = vb * denom;
    let w = vc * denom;
    a + ab * v + ac * w
}

fn sphere_vs_triangle(c: Vec3, r: f32, v: [Vec3; 3], tri_n: Vec3) -> Option<(Vec3, Vec3, f32)> {
    let q = closest_point_triangle(c, v[0], v[1], v[2]);
    let diff = c - q;
    let d2 = diff.length_squared();
    if d2 >= r * r {
        return None;
    }
    if d2 < 1e-10 {
        let side = if (c - v[0]).dot(tri_n) >= 0.0 {
            1.0
        } else {
            -1.0
        };
        return Some((q, tri_n * side, r));
    }
    let d = d2.sqrt();
    let n = clamp_tri_normal(diff / d, tri_n);
    Some((q, n, r - d))
}

fn capsule_vs_triangle(
    p0: Vec3,
    p1: Vec3,
    r: f32,
    v: [Vec3; 3],
    tri_n: Vec3,
) -> Option<(Vec3, Vec3, f32)> {
    // Check endpoints, midpoint, segment-plane intersection, and closest points
    // to each of the 3 triangle edges.
    let mut samples = [Vec3::ZERO; 7];
    samples[0] = p0;
    samples[1] = p1;
    samples[2] = (p0 + p1) * 0.5;
    let seg = p1 - p0;
    let denom = seg.dot(tri_n);
    let t_plane = if denom.abs() > 1e-6 {
        ((v[0] - p0).dot(tri_n) / denom).clamp(0.0, 1.0)
    } else {
        0.5
    };
    samples[3] = p0 + seg * t_plane;
    samples[4] = closest_segment_segment(p0, p1, v[0], v[1]).0;
    samples[5] = closest_segment_segment(p0, p1, v[1], v[2]).0;
    samples[6] = closest_segment_segment(p0, p1, v[2], v[0]).0;

    let mut best_depth = 0.0f32;
    let mut best = None;
    for sp in samples {
        if let Some((pt, n, depth)) = sphere_vs_triangle(sp, r, v, tri_n) {
            if depth > best_depth {
                best_depth = depth;
                best = Some((pt, n, depth));
            }
        }
    }
    best
}

fn local_aabb_of_shape(shape: Shape, pos: Vec3, rot: Quat, store: &ColliderStore) -> (Vec3, Vec3) {
    match shape {
        Shape::Sphere(r) => (pos - Vec3::splat(r), pos + Vec3::splat(r)),
        Shape::Box(h) => {
            let m = Mat3::from_quat(rot);
            let e = Vec3::new(
                m.row(0).abs().dot(h),
                m.row(1).abs().dot(h),
                m.row(2).abs().dot(h),
            );
            (pos - e, pos + e)
        }
        Shape::Capsule { radius, half_len } => {
            let axis = (rot * Vec3::Y).abs() * half_len;
            let e = axis + Vec3::splat(radius);
            (pos - e, pos + e)
        }
        Shape::Hull { id, scale } => store.hulls[id as usize].world_aabb(pos, rot, scale),
        Shape::Mesh(mi) => store.meshes[mi as usize].world_aabb(pos, rot),
    }
}

// ============================================================ Polygon Clipping & Manifold Reduction

/// Sutherland-Hodgman clip `inc_poly` against every side edge plane of
/// `ref_poly` (CCW viewed along `ref_n`). Result is placed in `scratch.poly_a`.
fn clip_polygon_to_face(
    ref_poly: &[ClipVert],
    ref_n: Vec3,
    inc_poly: &[ClipVert],
    scratch: &mut NarrowScratch,
) {
    scratch.poly_a.clear();
    scratch.poly_a.extend_from_slice(inc_poly);

    let m = ref_poly.len();
    for e in 0..m {
        if scratch.poly_a.is_empty() {
            return;
        }
        let e0 = ref_poly[e].p;
        let e1 = ref_poly[(e + 1) % m].p;
        let edge = e1 - e0;
        let side_n = edge.cross(ref_n);
        let slen = side_n.length();
        if slen < 1e-8 {
            continue;
        }
        let side_n = side_n / slen;
        let side_d = side_n.dot(e0) + 1e-4;

        scratch.poly_b.clear();
        let len = scratch.poly_a.len();
        let mut prev = scratch.poly_a[len - 1];
        let mut prev_d = side_n.dot(prev.p) - side_d;
        for idx in 0..len {
            let curr = scratch.poly_a[idx];
            let curr_d = side_n.dot(curr.p) - side_d;
            let prev_in = prev_d <= 0.0;
            let curr_in = curr_d <= 0.0;
            if prev_in != curr_in {
                let t = (prev_d / (prev_d - curr_d)).clamp(0.0, 1.0);
                scratch.poly_b.push(ClipVert {
                    p: prev.p.lerp(curr.p, t),
                    feature: ((e as u32) << 6) | (curr.feature & 0x3F),
                });
            }
            if curr_in {
                scratch.poly_b.push(curr);
            }
            prev = curr;
            prev_d = curr_d;
        }
        std::mem::swap(&mut scratch.poly_a, &mut scratch.poly_b);
    }
}

/// Reduce an arbitrary list of contact points on one manifold plane to at most
/// 4 points maximizing depth and contact area (stable support polygon).
fn push_reduced_manifold(cands: &[Contact], normal: Vec3, out: &mut Vec<Contact>) {
    if cands.is_empty() {
        return;
    }
    if cands.len() <= 4 {
        out.extend_from_slice(cands);
        return;
    }
    // 1. Deepest point.
    let mut i0 = 0usize;
    for k in 1..cands.len() {
        if cands[k].depth > cands[i0].depth {
            i0 = k;
        }
    }
    // 2. Farthest point from p0.
    let p0 = cands[i0].point;
    let mut i1 = i0;
    let mut best_d2 = -1.0f32;
    for (k, c) in cands.iter().enumerate() {
        let d2 = c.point.distance_squared(p0);
        if d2 > best_d2 {
            best_d2 = d2;
            i1 = k;
        }
    }
    if i1 == i0 {
        out.push(cands[i0]);
        return;
    }
    // 3. Largest triangle area with (p0, p1).
    let p1 = cands[i1].point;
    let e01 = p1 - p0;
    let mut i2 = i0;
    let mut best_area = -1.0f32;
    for (k, c) in cands.iter().enumerate() {
        if k == i0 || k == i1 {
            continue;
        }
        let area = e01.cross(c.point - p0).dot(normal).abs();
        if area > best_area {
            best_area = area;
            i2 = k;
        }
    }
    if i2 == i0 {
        out.push(cands[i0]);
        out.push(cands[i1]);
        return;
    }
    // 4. Point maximizing quad area outside triangle (p0, p1, p2).
    let p2 = cands[i2].point;
    let mut i3 = i0;
    let mut best_quad = 0.0f32;
    for (k, c) in cands.iter().enumerate() {
        if k == i0 || k == i1 || k == i2 {
            continue;
        }
        let p = c.point;
        let a1 = (p1 - p0).cross(p - p0).dot(normal);
        let a2 = (p2 - p1).cross(p - p1).dot(normal);
        let a3 = (p0 - p2).cross(p - p2).dot(normal);
        let score = a1.abs().max(a2.abs()).max(a3.abs());
        // Prefer points on the opposite side of an edge from the third vertex.
        let tri_sign = e01.cross(p2 - p0).dot(normal);
        let outside = (a1 * tri_sign < 0.0) || (a2 * tri_sign < 0.0) || (a3 * tri_sign < 0.0);
        let weighted = if outside { score * 2.0 + 1e-4 } else { score };
        if weighted > best_quad {
            best_quad = weighted;
            i3 = k;
        }
    }

    out.push(cands[i0]);
    out.push(cands[i1]);
    out.push(cands[i2]);
    if i3 != i0 {
        out.push(cands[i3]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use motion_sdk_spec::BodyType;

    fn test_body(pos: Vec3, rot: Quat, shape: Shape) -> Rb {
        Rb {
            node: 0,
            kind: BodyType::Dynamic,
            shape,
            pos,
            rot,
            scale: Vec3::ONE,
            vel: Vec3::ZERO,
            ang: Vec3::ZERO,
            inv_mass: 1.0,
            inv_inertia: Vec3::ONE,
            friction: 0.5,
            bounce: 0.0,
            buoyancy: 0.0,
            release: 0.0,
            released: true,
            launch: (Vec3::ZERO, Vec3::ZERO),
            water: f32::NAN,
            asleep: false,
            still: 0.0,
        }
    }

    #[test]
    fn sphere_capsule_contact_is_symmetric_under_body_order() {
        let sph = test_body(
            Vec3::new(0.08, 0.78, 0.34),
            Quat::IDENTITY,
            Shape::Sphere(0.3),
        );
        let cap = test_body(
            Vec3::new(0.35, 0.84, 0.28),
            Quat::from_euler(glam::EulerRot::XYZ, -0.6, -0.4, -2.2),
            Shape::Capsule {
                radius: 0.08,
                half_len: 0.09,
            },
        );
        let store = ColliderStore::default();
        let mut scratch = NarrowScratch::default();
        let mut sc = Vec::new();
        let mut cs = Vec::new();
        collide_pair(0, &sph, 1, &cap, &store, &mut scratch, &mut sc);
        collide_pair(0, &cap, 1, &sph, &store, &mut scratch, &mut cs);
        assert_eq!(sc.len(), 1);
        assert_eq!(cs.len(), 1);
        assert_eq!(sc[0].point, cs[0].point);
        assert_eq!(sc[0].normal, -cs[0].normal);
        assert_eq!(sc[0].depth, cs[0].depth);
    }
}
