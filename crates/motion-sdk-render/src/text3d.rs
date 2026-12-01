//! Extruded 3D text (`text.depth > 0`): glyph outlines flattened into
//! polygons, capped front and back (filled by the nonzero winding rule, as
//! fonts are: strokes may overlap and contours cross themselves) and walled
//! around the sides. Each distinct glyph of a text node becomes one
//! mesh in node-local world units, placed per occurrence at its pen
//! position, so letters can be lit, shadowed and animated one by one.

use ab_glyph::{Font as _, FontArc, GlyphId, OutlineCurve, Point};
use glam::{Vec2, Vec3};
use motion_sdk_spec::Text;

use crate::geometry::{MeshData, Vertex};
use crate::text::{pen_layout, RASTER_PX};

/// Line segments per quadratic / cubic curve.
const QUAD_STEPS: usize = 6;
const CUBIC_STEPS: usize = 8;
/// Side walls are smooth across corners gentler than this (cosine).
const SMOOTH_COS: f32 = 0.82;

/// Text laid out as extruded glyphs.
#[derive(Debug, Default)]
pub struct TextMeshes {
    /// One mesh per distinct glyph, relative to its pen position, and the
    /// centre of its bounds (what it scales and flips about).
    pub meshes: Vec<(MeshData, Vec3)>,
    /// Every visible glyph in reading order: (mesh, pen position).
    pub glyphs: Vec<(usize, Vec3)>,
}

/// Per-glyph entrance of an extruded text item: each instance's glyph
/// index and centre (node-local).
#[derive(Debug, Clone)]
pub struct GlyphAnim {
    pub anim: motion_sdk_spec::TextAnimation,
    pub size: f32,
    pub glyphs: Vec<(u32, Vec3)>,
}

impl GlyphAnim {
    /// Instance `k`'s local transform at time `t`, and its opacity.
    pub fn pose(&self, k: usize, local: glam::Mat4, t: f64) -> (glam::Mat4, f32) {
        use glam::{Mat4, Quat};
        use motion_sdk_spec::TextAnimationPreset as P;
        use std::f32::consts::{FRAC_PI_2, PI};
        let Some(&(index, center)) = self.glyphs.get(k) else {
            return (local, 1.0);
        };
        let since = t - self.anim.start - index as f64 * self.anim.stagger;
        let p = (since / 0.45).clamp(0.0, 1.0) as f32;
        let fade = (p * 3.0).min(1.0);
        let ease = 1.0 - (1.0 - p).powi(3);
        let (alpha, scale, turn, lift) = match self.anim.preset {
            P::FlipIn => {
                // Tip up from lying flat (top towards the camera), past
                // upright and back.
                let a = crate::sprites::back_out(p);
                (
                    fade,
                    1.0,
                    Quat::from_rotation_x((1.0 - a) * -FRAC_PI_2),
                    Vec3::ZERO,
                )
            }
            P::DropIn => {
                let h = crate::sprites::drop_height(since);
                ((p * 4.0).min(1.0), 1.0, Quat::IDENTITY, Vec3::Y * h)
            }
            P::SpinIn => (
                fade,
                0.4 + 0.6 * ease,
                Quat::from_rotation_y((1.0 - ease) * PI),
                Vec3::ZERO,
            ),
            P::TumbleIn => {
                // A seeded tilt and scatter per letter, settling as it lands.
                let h = |n: u32| {
                    let x = (index.wrapping_mul(0x9E37_79B9) ^ n).wrapping_mul(0x85EB_CA6B);
                    ((x >> 8) as f32 / (1u32 << 24) as f32) * 2.0 - 1.0
                };
                let axis = Vec3::new(h(1), h(2), h(3) * 0.5).normalize_or(Vec3::X);
                let rest = 1.0 - ease;
                let scatter = Vec3::new(h(4) * 0.8, h(5) * 0.6 + 0.4, 1.5) * rest;
                (
                    fade,
                    1.0,
                    Quat::from_axis_angle(axis, rest * 1.6 * PI),
                    scatter,
                )
            }
            _ => {
                let (alpha, scale, flip, dy) =
                    crate::sprites::glyph_anim(Some(&self.anim), index, t);
                // A flat glyph's flip squashes it; a solid one turns over
                // its x axis.
                let turn = Quat::from_rotation_x((1.0 - flip.clamp(0.0, 1.0)) * FRAC_PI_2);
                (alpha, scale, turn, Vec3::Y * dy)
            }
        };
        let m = Mat4::from_translation(center + lift * self.size)
            * Mat4::from_quat(turn)
            * Mat4::from_scale(Vec3::splat(scale.max(0.0)))
            * Mat4::from_translation(-center);
        (m * local, alpha)
    }
}

/// Whether `text` is drawn extruded. Dynamic text changes every frame, so
/// it stays flat.
pub fn extruded(text: &Text) -> bool {
    text.depth > 0.0 && text.dynamic.is_none()
}

/// Extrude `text` with `font`. Glyphs without an outline (spaces) are
/// skipped, matching the flat layout's glyph indices.
pub fn build(font: &FontArc, text: &Text) -> TextMeshes {
    let depth = text.depth.max(0.0);
    let mut out = TextMeshes::default();
    let mut ids: Vec<(GlyphId, Option<usize>)> = Vec::new();
    pen_layout(font, text, |wpp, id, x, baseline| {
        let mesh = match ids.iter().find(|(g, _)| *g == id) {
            Some(&(_, m)) => m,
            None => {
                let unit = wpp * RASTER_PX / font.height_unscaled();
                let m = glyph_mesh(font, id, unit, depth).map(|m| {
                    let (lo, hi) = m.vertices.iter().fold(
                        (Vec3::splat(f32::MAX), Vec3::splat(f32::MIN)),
                        |(lo, hi), v| (lo.min(v.position.into()), hi.max(v.position.into())),
                    );
                    out.meshes.push((m, (lo + hi) * 0.5));
                    out.meshes.len() - 1
                });
                ids.push((id, m));
                m
            }
        };
        if let Some(m) = mesh {
            out.glyphs
                .push((m, Vec3::new(x * wpp, baseline * wpp, 0.0)));
        }
    });
    out
}

/// One glyph, centred on z = 0 and `depth` thick. `None` without outline.
fn glyph_mesh(font: &FontArc, id: GlyphId, unit: f32, depth: f32) -> Option<MeshData> {
    let outline = font.outline(id)?;
    let mut rings = contours(&outline.curves, unit);
    if rings.is_empty() {
        return None;
    }
    // Fill on the left of every ring (TrueType turns fills clockwise).
    let big = rings
        .iter()
        .map(|r| area(r))
        .max_by(|a, b| a.abs().total_cmp(&b.abs()))
        .unwrap_or(0.0);
    if big < 0.0 {
        rings.iter_mut().for_each(|r| r.reverse());
    }
    let (poly, tris) = fill_nonzero(&rings);
    if tris.is_empty() {
        return None;
    }
    let half = depth * 0.5;
    let mut m = MeshData::default();
    cap(&mut m, &poly, &tris, half, Vec3::Z, false);
    if depth > 0.0 {
        cap(&mut m, &poly, &tris, -half, Vec3::NEG_Z, true);
        for ring in &rings {
            walls(&mut m, ring, half);
        }
    }
    m.radius = m
        .vertices
        .iter()
        .map(|v| Vec3::from(v.position).length())
        .fold(0.0, f32::max);
    Some(m)
}

/// Closed polygons from an outline's curves (font units, y up), scaled.
fn contours(curves: &[OutlineCurve], unit: f32) -> Vec<Vec<Vec2>> {
    let p = |q: Point| Vec2::new(q.x, q.y) * unit;
    let eps = 1e-6 + unit * 1e-3;
    let mut rings: Vec<Vec<Vec2>> = Vec::new();
    let mut cur: Vec<Vec2> = Vec::new();
    let push = |cur: &mut Vec<Vec2>, v: Vec2| {
        if cur.last().is_none_or(|l| l.distance(v) > eps) {
            cur.push(v);
        }
    };
    for c in curves {
        let (start, pts) = match *c {
            OutlineCurve::Line(a, b) => (p(a), vec![p(b)]),
            OutlineCurve::Quad(a, b, c) => {
                let (a, b, c) = (p(a), p(b), p(c));
                let pts = (1..=QUAD_STEPS)
                    .map(|k| {
                        let t = k as f32 / QUAD_STEPS as f32;
                        a.lerp(b, t).lerp(b.lerp(c, t), t)
                    })
                    .collect();
                (a, pts)
            }
            OutlineCurve::Cubic(a, b, c, d) => {
                let (a, b, c, d) = (p(a), p(b), p(c), p(d));
                let pts = (1..=CUBIC_STEPS)
                    .map(|k| {
                        let t = k as f32 / CUBIC_STEPS as f32;
                        let (ab, bc, cd) = (a.lerp(b, t), b.lerp(c, t), c.lerp(d, t));
                        ab.lerp(bc, t).lerp(bc.lerp(cd, t), t)
                    })
                    .collect();
                (a, pts)
            }
        };
        if cur.last().is_none_or(|l| l.distance(start) > eps) {
            if cur.len() >= 3 {
                rings.push(std::mem::take(&mut cur));
            }
            cur.clear();
            push(&mut cur, start);
        }
        for v in pts {
            push(&mut cur, v);
        }
    }
    if cur.len() >= 3 {
        rings.push(cur);
    }
    for r in &mut rings {
        while r.len() > 1 && r[0].distance(r[r.len() - 1]) <= eps {
            r.pop();
        }
        // Drop points along a straight run (flat curve steps); keep the tips
        // of zero-width slits, which keyhole contours rely on.
        let mut i = 0;
        while r.len() > 3 && i < r.len() {
            let n = r.len();
            let (a, b, c) = (r[(i + n - 1) % n], r[i], r[(i + 1) % n]);
            if (b - a).perp_dot(c - b).abs() <= eps * eps && (b - a).dot(c - b) > 0.0 {
                r.remove(i);
            } else {
                i += 1;
            }
        }
    }
    rings.retain(|r| r.len() >= 3 && area(r).abs() > eps * eps);
    rings
}

/// Signed area (positive = counter-clockwise).
fn area(r: &[Vec2]) -> f32 {
    let n = r.len();
    (0..n).map(|i| r[i].perp_dot(r[(i + 1) % n])).sum::<f32>() * 0.5
}

/// Triangulate the nonzero-winding fill of `rings`: slabs between every
/// vertex and crossing height, each split into trapezoids where the
/// winding count is not zero. Counter-clockwise triangles.
fn fill_nonzero(rings: &[Vec<Vec2>]) -> (Vec<Vec2>, Vec<[u32; 3]>) {
    // Edges bottom to top, with +1 going up and -1 going down.
    let mut edges: Vec<(Vec2, Vec2, i32)> = Vec::new();
    for r in rings {
        for i in 0..r.len() {
            let (a, b) = (r[i], r[(i + 1) % r.len()]);
            if a.y < b.y {
                edges.push((a, b, 1));
            } else if a.y > b.y {
                edges.push((b, a, -1));
            }
        }
    }
    let mut ys: Vec<f32> = edges.iter().flat_map(|e| [e.0.y, e.1.y]).collect();
    for (i, e) in edges.iter().enumerate() {
        for f in &edges[i + 1..] {
            if let Some(y) = cross_y(e, f) {
                ys.push(y);
            }
        }
    }
    ys.sort_by(f32::total_cmp);
    ys.dedup_by(|a, b| (*a - *b).abs() < 1e-7);
    let x_at =
        |e: &(Vec2, Vec2, i32), y: f32| e.0.x + (e.1.x - e.0.x) * (y - e.0.y) / (e.1.y - e.0.y);
    let mut pts = Vec::new();
    let mut tris = Vec::new();
    let mut active: Vec<(f32, f32, f32, i32)> = Vec::new();
    for w in ys.windows(2) {
        let (y0, y1) = (w[0], w[1]);
        let ym = (y0 + y1) * 0.5;
        active.clear();
        active.extend(
            edges
                .iter()
                .filter(|e| e.0.y < ym && e.1.y > ym)
                .map(|e| (x_at(e, ym), x_at(e, y0), x_at(e, y1), e.2)),
        );
        active.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut wind = 0;
        let mut left = 0;
        for (k, e) in active.iter().enumerate() {
            let before = wind;
            wind += e.3;
            if before == 0 && wind != 0 {
                left = k;
            } else if before != 0 && wind == 0 {
                let (l, r) = (active[left], *e);
                let base = pts.len() as u32;
                pts.extend_from_slice(&[
                    Vec2::new(l.1, y0),
                    Vec2::new(r.1, y0),
                    Vec2::new(r.2, y1),
                    Vec2::new(l.2, y1),
                ]);
                tris.push([base, base + 1, base + 2]);
                tris.push([base, base + 2, base + 3]);
            }
        }
    }
    (pts, tris)
}

/// Height where two edges cross inside both, if they do.
fn cross_y(e: &(Vec2, Vec2, i32), f: &(Vec2, Vec2, i32)) -> Option<f32> {
    let (lo, hi) = (e.0.y.max(f.0.y), e.1.y.min(f.1.y));
    if lo >= hi {
        return None;
    }
    let (d1, d2) = (e.1 - e.0, f.1 - f.0);
    let den = d1.perp_dot(d2);
    if den.abs() < 1e-12 {
        return None;
    }
    let t = (f.0 - e.0).perp_dot(d2) / den;
    let y = e.0.y + d1.y * t;
    (y > lo && y < hi).then_some(y)
}

fn vertex(m: &mut MeshData, p: Vec3, n: Vec3, uv: [f32; 2]) -> u32 {
    m.vertices.push(Vertex {
        position: p.into(),
        normal: n.into(),
        uv,
    });
    (m.vertices.len() - 1) as u32
}

/// A flat cap at height `z`, flipped for the back.
fn cap(m: &mut MeshData, poly: &[Vec2], tris: &[[u32; 3]], z: f32, n: Vec3, flip: bool) {
    let base = m.vertices.len() as u32;
    for p in poly {
        vertex(m, p.extend(z), n, [p.x, p.y]);
    }
    for t in tris {
        let t = if flip { [t[0], t[2], t[1]] } else { *t };
        m.indices.extend(t.iter().map(|i| base + i));
    }
}

/// Side walls of one ring, smooth along curves and creased at corners.
fn walls(m: &mut MeshData, r: &[Vec2], half: f32) {
    let n = r.len();
    let normal = |i: usize| {
        let d = (r[(i + 1) % n] - r[i]).normalize_or_zero();
        Vec3::new(d.y, -d.x, 0.0)
    };
    let edge: Vec<Vec3> = (0..n).map(normal).collect();
    // The normal a corner gets on the side of edge `e`.
    let corner = |v: usize, e: usize| {
        let (before, after) = (edge[(v + n - 1) % n], edge[v]);
        if before.dot(after) >= SMOOTH_COS {
            (before + after).normalize_or_zero()
        } else {
            edge[e]
        }
    };
    let mut u = 0.0;
    for i in 0..n {
        let j = (i + 1) % n;
        let (a, b) = (r[i], r[j]);
        let len = a.distance(b);
        let (na, nb) = (corner(i, i), corner(j, i));
        let af = vertex(m, a.extend(half), na, [u, 0.0]);
        let ab = vertex(m, a.extend(-half), na, [u, 2.0 * half]);
        let bf = vertex(m, b.extend(half), nb, [u + len, 0.0]);
        let bb = vertex(m, b.extend(-half), nb, [u + len, 2.0 * half]);
        m.indices.extend_from_slice(&[af, ab, bf, bf, ab, bb]);
        u += len;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn square(x: f32, y: f32, s: f32) -> Vec<Vec2> {
        vec![
            Vec2::new(x, y),
            Vec2::new(x + s, y),
            Vec2::new(x + s, y + s),
            Vec2::new(x, y + s),
        ]
    }

    fn tri_area(p: &[Vec2], tris: &[[u32; 3]]) -> f32 {
        tris.iter()
            .map(|t| {
                let (a, b, c) = (p[t[0] as usize], p[t[1] as usize], p[t[2] as usize]);
                (b - a).perp_dot(c - a) * 0.5
            })
            .sum()
    }

    #[test]
    fn holes_and_overlaps_fill_by_winding() {
        let mut hole = square(1.0, 1.0, 2.0);
        hole.reverse();
        let (p, t) = fill_nonzero(&[square(0.0, 0.0, 4.0), hole]);
        assert!((tri_area(&p, &t) - 12.0).abs() < 1e-4);
        // Two overlapping squares count once.
        let (p, t) = fill_nonzero(&[square(0.0, 0.0, 2.0), square(1.0, 1.0, 2.0)]);
        assert!((tri_area(&p, &t) - 7.0).abs() < 1e-4);
        // A bow tie crossing itself.
        let bow = vec![
            Vec2::new(0.0, 0.0),
            Vec2::new(2.0, 2.0),
            Vec2::new(2.0, 0.0),
            Vec2::new(0.0, 2.0),
        ];
        let (p, t) = fill_nonzero(&[bow]);
        assert!((tri_area(&p, &t).abs() - 2.0).abs() < 1e-4);
    }

    /// Caps cover what the rasterizer fills, for every printable ASCII
    /// glyph of every bundled font, and face forward.
    #[cfg(feature = "embedded-fonts")]
    #[test]
    fn caps_match_the_rasterized_glyphs() {
        use ab_glyph::PxScale;
        let fonts = crate::text::Fonts::bundled();
        let px = 200.0;
        let mut bad = Vec::new();
        for f in crate::text::ALL_FONTS {
            let font = fonts.face(f).unwrap();
            let unit = px / font.height_unscaled();
            for ch in '!'..='~' {
                let id = font.glyph_id(ch);
                let Some(g) = font.outline_glyph(id.with_scale(PxScale::from(px))) else {
                    continue;
                };
                let mut want = 0.0;
                // Overlapping strokes add up past full coverage.
                g.draw(|_, _, c| want += c.min(1.0));
                let m = glyph_mesh(font, id, unit, 0.5).unwrap();
                let front: f32 = m
                    .indices
                    .chunks(3)
                    .map(|t| {
                        let v = |i: u32| Vec3::from(m.vertices[i as usize].position);
                        let (a, b, c) = (v(t[0]), v(t[1]), v(t[2]));
                        if a.z > 0.2 && b.z > 0.2 && c.z > 0.2 {
                            (b - a).cross(c - a).z * 0.5
                        } else {
                            0.0
                        }
                    })
                    .sum();
                if (front - want).abs() > want * 0.02 + 2.0 {
                    bad.push(format!("{f:?} {ch:?}: {front} vs {want}"));
                }
            }
        }
        assert!(bad.is_empty(), "{bad:#?}");
    }
}
