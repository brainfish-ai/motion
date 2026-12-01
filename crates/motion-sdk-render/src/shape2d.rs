//! Triangles for flat 2D vector shapes ([`Shape`]): outlines are flattened
//! to polylines, fills are ear-clipped and strokes are mitred quad strips.

use glam::{Vec2, Vec3};
use motion_sdk_spec::Shape;

use crate::geometry::MeshData;

/// Segments per full circle / per cubic curve (fixed: deterministic output).
const CIRCLE_SEGMENTS: usize = 96;
const CURVE_SEGMENTS: usize = 24;
const CORNER_SEGMENTS: usize = 10;
/// Segments in the discs that round stroke ends and corners.
const ROUND_SEGMENTS: usize = 12;
/// Samples per span of a `smooth` polygon or line.
const SMOOTH_SEGMENTS: usize = 8;
/// Circle-arc handle length for a cubic (quarter circle).
const KAPPA: f32 = 0.552_284_8;

fn cubic(a: Vec2, b: Vec2, c: Vec2, d: Vec2, t: f32) -> Vec2 {
    let u = 1.0 - t;
    a * (u * u * u) + b * (3.0 * u * u * t) + c * (3.0 * u * t * t) + d * (t * t * t)
}

fn ellipse(rx: f32, ry: f32) -> Vec<Vec2> {
    (0..CIRCLE_SEGMENTS)
        .map(|i| {
            let a = i as f32 / CIRCLE_SEGMENTS as f32 * std::f32::consts::TAU;
            Vec2::new(a.cos() * rx, a.sin() * ry)
        })
        .collect()
}

/// Round every corner of a closed polygon with radius `r` (cut back no
/// further than half of either neighbouring edge).
fn round_corners(pts: &[Vec2], r: f32) -> Vec<Vec2> {
    let n = pts.len();
    let mut out = Vec::with_capacity(n * (CORNER_SEGMENTS + 1));
    for i in 0..n {
        let (prev, p, next) = (pts[(i + n - 1) % n], pts[i], pts[(i + 1) % n]);
        let (din, dout) = (p - prev, next - p);
        let d = r.min(din.length() * 0.5).min(dout.length() * 0.5);
        let (uin, uout) = (din.normalize_or_zero(), dout.normalize_or_zero());
        if d <= 1e-6 || uin.perp_dot(uout).abs() < 1e-4 {
            out.push(p);
            continue;
        }
        let (a, b) = (p - uin * d, p + uout * d);
        let (c0, c1) = (a + uin * d * KAPPA, b - uout * d * KAPPA);
        for k in 0..=CORNER_SEGMENTS {
            out.push(cubic(a, c0, c1, b, k as f32 / CORNER_SEGMENTS as f32));
        }
    }
    out
}

/// A Catmull-Rom curve through `p` (closed loops wrap around).
fn smooth(p: &[Vec2], closed: bool) -> Vec<Vec2> {
    let n = p.len();
    if n < 3 {
        return p.to_vec();
    }
    let at = |i: isize| -> Vec2 {
        if closed {
            p[i.rem_euclid(n as isize) as usize]
        } else {
            p[i.clamp(0, n as isize - 1) as usize]
        }
    };
    let spans = if closed { n } else { n - 1 };
    let mut out = Vec::with_capacity(spans * SMOOTH_SEGMENTS + 1);
    for i in 0..spans as isize {
        let (a, b, c, d) = (at(i - 1), at(i), at(i + 1), at(i + 2));
        for k in 0..SMOOTH_SEGMENTS {
            let t = k as f32 / SMOOTH_SEGMENTS as f32;
            let (t2, t3) = (t * t, t * t * t);
            out.push(
                0.5 * (2.0 * b
                    + (c - a) * t
                    + (2.0 * a - 5.0 * b + 4.0 * c - d) * t2
                    + (3.0 * b - 3.0 * c + d - a) * t3),
            );
        }
    }
    if !closed {
        out.push(p[n - 1]);
    }
    out
}

/// The shape's outline as a polyline, and whether it is closed.
pub fn outline(s: &Shape) -> (Vec<Vec2>, bool) {
    let corners = |pts: Vec<Vec2>| {
        if s.radius > 0.0 {
            round_corners(&pts, s.radius)
        } else {
            pts
        }
    };
    let mut pts = if let Some([w, h]) = s.rect {
        let (x, y) = (w * 0.5, h * 0.5);
        corners(vec![
            Vec2::new(-x, -y),
            Vec2::new(x, -y),
            Vec2::new(x, y),
            Vec2::new(-x, y),
        ])
    } else if let Some(r) = s.circle {
        ellipse(r, r)
    } else if let Some([w, h]) = s.ellipse {
        ellipse(w * 0.5, h * 0.5)
    } else if let Some(p) = &s.polygon {
        let p: Vec<Vec2> = p.iter().map(|&v| Vec2::from(v)).collect();
        if s.smooth {
            smooth(&p, true)
        } else {
            corners(p)
        }
    } else if let Some(p) = &s.line {
        let p: Vec<Vec2> = p.iter().map(|&v| Vec2::from(v)).collect();
        let mut out = if s.smooth { smooth(&p, s.closed) } else { p };
        dedup(&mut out, s.closed);
        return (out, s.closed);
    } else if let Some(p) = &s.bezier {
        let p: Vec<Vec2> = p.iter().map(|&v| Vec2::from(v)).collect();
        let mut out = p.first().copied().into_iter().collect::<Vec<_>>();
        for c in p.windows(4).step_by(3) {
            for k in 1..=CURVE_SEGMENTS {
                out.push(cubic(
                    c[0],
                    c[1],
                    c[2],
                    c[3],
                    k as f32 / CURVE_SEGMENTS as f32,
                ));
            }
        }
        let closed = s.closed || s.stroke.is_none();
        dedup(&mut out, closed);
        return (out, closed);
    } else {
        Vec::new()
    };
    dedup(&mut pts, true);
    (pts, true)
}

fn dedup(pts: &mut Vec<Vec2>, closed: bool) {
    pts.dedup_by(|a, b| a.distance_squared(*b) < 1e-12);
    if closed && pts.len() > 1 && pts[0].distance_squared(pts[pts.len() - 1]) < 1e-12 {
        pts.pop();
    }
}

fn area(p: &[Vec2]) -> f32 {
    (0..p.len())
        .map(|i| p[i].perp_dot(p[(i + 1) % p.len()]))
        .sum::<f32>()
        * 0.5
}

/// Ear-clip a simple polygon (CCW output triangles, indices into `p`).
fn triangulate(p: &[Vec2]) -> Vec<u32> {
    let mut idx: Vec<usize> = (0..p.len()).collect();
    if area(p) < 0.0 {
        idx.reverse();
    }
    let mut tris = Vec::with_capacity(p.len().saturating_sub(2) * 3);
    let inside = |a: Vec2, b: Vec2, c: Vec2, q: Vec2| {
        (b - a).perp_dot(q - a) >= 0.0
            && (c - b).perp_dot(q - b) >= 0.0
            && (a - c).perp_dot(q - c) >= 0.0
    };
    let mut guard = 0;
    while idx.len() > 3 && guard < p.len() * p.len() {
        guard += 1;
        let n = idx.len();
        let mut clipped = false;
        for i in 0..n {
            let (ia, ib, ic) = (idx[(i + n - 1) % n], idx[i], idx[(i + 1) % n]);
            let (a, b, c) = (p[ia], p[ib], p[ic]);
            if (b - a).perp_dot(c - b) <= 1e-9 {
                continue; // reflex or degenerate
            }
            let blocked = idx
                .iter()
                .any(|&j| j != ia && j != ib && j != ic && inside(a, b, c, p[j]));
            if !blocked {
                tris.extend([ia as u32, ib as u32, ic as u32]);
                idx.remove(i);
                clipped = true;
                break;
            }
        }
        if !clipped {
            // Not simple (self-intersecting): fan the rest rather than fail.
            break;
        }
    }
    for k in 1..idx.len().saturating_sub(1) {
        tris.extend([idx[0] as u32, idx[k] as u32, idx[k + 1] as u32]);
    }
    tris
}

/// Cut `[a, b]` (fractions of the length) out of a polyline.
fn trim(pts: &[Vec2], closed: bool, a: f32, b: f32) -> Vec<Vec2> {
    let mut path = pts.to_vec();
    if closed {
        path.push(pts[0]);
    }
    let lens: Vec<f32> = path.windows(2).map(|w| w[0].distance(w[1])).collect();
    let total: f32 = lens.iter().sum();
    let (from, to) = (a.min(b) * total, a.max(b) * total);
    let mut out = Vec::new();
    if to - from <= 1e-6 {
        return out;
    }
    let mut at = 0.0;
    for (i, &l) in lens.iter().enumerate() {
        let (s, e) = (at, at + l);
        if e >= from && s <= to && l > 0.0 {
            let p = |d: f32| path[i].lerp(path[i + 1], ((d - s) / l).clamp(0.0, 1.0));
            if out.is_empty() {
                out.push(p(from.max(s)));
            }
            out.push(p(to.min(e)));
        }
        at = e;
    }
    out
}

/// Append the shape's triangles to `m` (z = 0, normal +Z).
pub fn build(s: &Shape, m: &mut MeshData) {
    build_keep(s, m, &|_| true);
}

/// `build`, keeping only the `mesh` grid cells whose UV box `[u0, v0, u1,
/// v1]` (widened by one cell) passes `keep` (contour meshes).
pub fn build_keep(s: &Shape, m: &mut MeshData, keep: &dyn Fn([f32; 4]) -> bool) {
    let (pts, closed) = outline(s);
    if pts.len() < 2 {
        return;
    }
    let rings: Vec<Vec<Vec2>> = s
        .contours
        .iter()
        .map(|r| {
            let mut r: Vec<Vec2> = r.iter().map(|&v| Vec2::from(v)).collect();
            dedup(&mut r, true);
            r
        })
        .filter(|r| r.len() >= 2)
        .collect();
    let (lo, hi) = pts.iter().chain(rings.iter().flatten()).fold(
        (Vec2::splat(f32::MAX), Vec2::splat(f32::MIN)),
        |(lo, hi), p| (lo.min(*p), hi.max(*p)),
    );
    let size = (hi - lo).max(Vec2::splat(1e-6));
    let push = |m: &mut MeshData, p: Vec2| {
        let uv = [(p.x - lo.x) / size.x, (hi.y - p.y) / size.y];
        m.push(Vec3::new(p.x, p.y, 0.0), Vec3::Z, uv)
    };
    let Some(w) = s.stroke else {
        let base = m.vertices.len() as u32;
        if !s.vertices.is_empty() {
            let n = s.vertices.len() as u32;
            for &p in &s.vertices {
                push(m, p.into());
            }
            let ok = s
                .triangles
                .chunks_exact(3)
                .filter(|t| t.iter().all(|&i| i >= 0.0 && (i as u32) < n));
            m.indices.extend(ok.flatten().map(|&i| base + i as u32));
            return;
        }
        if let Some(grid) = s.grid {
            let [c, r] = grid.map(|g| (g as u32).clamp(1, 128));
            m.surface(c, r, |u, v| {
                (
                    Vec3::new(lo.x + u * size.x, hi.y - v * size.y, 0.0),
                    Vec3::Z,
                )
            });
            let (du, dv) = (1.0 / c as f32, 1.0 / r as f32);
            let mut k = 0;
            m.indices.retain(|_| {
                let cell = k / 6;
                k += 1;
                let (u, v) = ((cell % c) as f32 * du, (cell / c) as f32 * dv);
                keep([u - du, v - dv, u + 2.0 * du, v + 2.0 * dv])
            });
            return;
        }
        if pts.len() >= 3 && s.line.is_none() {
            if rings.is_empty() && !s.evenodd {
                for &p in &pts {
                    push(m, p);
                }
                m.indices
                    .extend(triangulate(&pts).into_iter().map(|i| base + i));
            } else {
                let mut all = vec![pts];
                all.extend(rings);
                let (poly, tris) = crate::fill::fill(&all, s.evenodd);
                for &p in &poly {
                    push(m, p);
                }
                m.indices.extend(tris.iter().flatten().map(|i| base + i));
            }
        }
        return;
    };
    let (line, closed) = match s.trim {
        Some([a, b]) if (b - a).abs() < 1.0 => (trim(&pts, closed, a, b), false),
        _ => (pts, closed),
    };
    stroke(s, w, line, closed, m, &push);
}

/// Append one stroked polyline.
fn stroke(
    s: &Shape,
    w: f32,
    line: Vec<Vec2>,
    closed: bool,
    m: &mut MeshData,
    push: &dyn Fn(&mut MeshData, Vec2) -> u32,
) {
    // A closed brush stroke runs once around and back to its start, so U
    // climbs 0..1 without wrapping across the closing segment.
    let (line, closed) = if closed && s.is_brush() && line.len() > 2 {
        let mut l = line;
        l.push(l[0]);
        (l, false)
    } else {
        (line, closed)
    };
    let n = line.len();
    if n < 2 {
        return;
    }
    let half = w * 0.5;
    let seg_normal = |i: usize| (line[(i + 1) % n] - line[i]).normalize_or_zero().perp();
    let base = m.vertices.len() as u32;
    // Brush strokes: width profile and U along the length.
    let brush = s.is_brush();
    let mut along = vec![0.0f32; n];
    for i in 1..n {
        along[i] = along[i - 1] + line[i].distance(line[i - 1]);
    }
    let total = along[n - 1].max(1e-6);
    let width = |i: usize| -> f32 {
        if !brush {
            return 1.0;
        }
        let f = along[i] / total;
        let mut k = 1.0;
        if let Some([a, b]) = s.taper {
            let ease = |t: f32| t.clamp(0.0, 1.0).powf(0.7);
            if a > 0.0 && f < a {
                k *= ease(f / a);
            }
            if b > 0.0 && f > 1.0 - b {
                k *= ease((1.0 - f) / b);
            }
        }
        if let Some((&first, rest)) = s.pressure.split_first() {
            k *= if rest.is_empty() {
                first
            } else {
                let x = f * rest.len() as f32;
                let j = (x.floor() as usize).min(rest.len() - 1);
                let t = x - j as f32;
                let t = t * t * (3.0 - 2.0 * t);
                s.pressure[j] + (s.pressure[j + 1] - s.pressure[j]) * t
            };
        }
        if s.wobble > 0.0 {
            // About three wavers per stroke width along the line.
            let x = along[i] / w.max(1e-4) * 0.35;
            k *= 1.0 + s.wobble * (motion_sdk_spec::noise::value(x, 0.5, s.seed) * 2.0 - 1.0);
        }
        k.max(0.0)
    };
    let segs = if closed { n } else { n - 1 };
    let varying = s.taper.is_some() || !s.pressure.is_empty() || s.wobble > 0.0;
    if s.round && !varying {
        // Separate quads per segment.
        for i in 0..segs {
            let (a, b) = (line[i], line[(i + 1) % n]);
            let nrm = seg_normal(i) * half;
            let v = [
                push(m, a + nrm),
                push(m, a - nrm),
                push(m, b - nrm),
                push(m, b + nrm),
            ];
            m.indices.extend([v[1], v[2], v[3], v[1], v[3], v[0]]);
        }
        // A disc on every point rounds the ends and the corners.
        for &p in &line {
            let o = push(m, p);
            for k in 0..ROUND_SEGMENTS {
                let a = k as f32 / ROUND_SEGMENTS as f32 * std::f32::consts::TAU;
                push(m, p + Vec2::from_angle(a) * half);
                let next = (k + 1) % ROUND_SEGMENTS;
                m.indices.extend([o, o + 1 + k as u32, o + 1 + next as u32]);
            }
        }
    } else {
        for (i, &p) in line.iter().enumerate() {
            let (prev, next) = match (closed, i) {
                (true, _) => (seg_normal((i + n - 1) % n), seg_normal(i)),
                (false, 0) => (seg_normal(0), seg_normal(0)),
                (false, i) if i == n - 1 => (seg_normal(n - 2), seg_normal(n - 2)),
                _ => (seg_normal(i - 1), seg_normal(i)),
            };
            let mut nrm = (prev + next).normalize_or(prev);
            // Mitre length, capped so sharp corners do not spike.
            let k = nrm.dot(prev).max(0.25);
            nrm *= half * width(i) / k;
            if brush {
                let u = along[i] / total;
                m.push((p + nrm).extend(0.0), Vec3::Z, [u, 0.0]);
                m.push((p - nrm).extend(0.0), Vec3::Z, [u, 1.0]);
            } else {
                push(m, p + nrm);
                push(m, p - nrm);
            }
        }
        for i in 0..segs {
            let (a, b) = (base + 2 * i as u32, base + 2 * ((i + 1) % n) as u32);
            // Outer edge is on the left of travel: keep triangles CCW.
            m.indices.extend([a + 1, b + 1, b, a + 1, b, a]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tri_area(m: &MeshData) -> f32 {
        m.indices
            .chunks(3)
            .map(|t| {
                let p = |i: u32| Vec2::from_slice(&m.vertices[i as usize].position[..2]);
                (p(t[1]) - p(t[0])).perp_dot(p(t[2]) - p(t[0])) * 0.5
            })
            .sum()
    }

    fn mesh(json: &str) -> MeshData {
        let s: Shape = serde_json::from_str(json).unwrap();
        let mut m = MeshData::default();
        build(&s, &mut m);
        m
    }

    #[test]
    fn fills_cover_their_area_counter_clockwise() {
        let m = mesh(r#"{"rect": [4, 2]}"#);
        assert!((tri_area(&m) - 8.0).abs() < 1e-4);
        let m = mesh(r#"{"circle": 1}"#);
        assert!((tri_area(&m) - std::f32::consts::PI).abs() < 0.01);
        // Concave L shape, listed clockwise: still CCW triangles, right area.
        let m = mesh(r#"{"polygon": [[0,0],[0,2],[1,2],[1,1],[2,1],[2,0]]}"#);
        assert!((tri_area(&m) - 3.0).abs() < 1e-4, "{}", tri_area(&m));
        let rounded = mesh(r#"{"rect": [2, 2], "radius": 0.5}"#);
        let want = 4.0 - (4.0 - std::f32::consts::PI) * 0.25;
        assert!(
            (tri_area(&rounded) - want).abs() < 0.01,
            "{}",
            tri_area(&rounded)
        );
    }

    #[test]
    fn strokes_and_trim() {
        let m = mesh(r#"{"rect": [2, 2], "stroke": 0.1}"#);
        // Ring area ~ perimeter x width.
        assert!((tri_area(&m) - 0.8).abs() < 0.01, "{}", tri_area(&m));
        let half = mesh(r#"{"rect": [2, 2], "stroke": 0.1, "trim": [0, 0.5]}"#);
        assert!((tri_area(&half) - 0.4).abs() < 0.03, "{}", tri_area(&half));
        let curve = mesh(r#"{"bezier": [[0,0],[1,1],[2,1],[3,0]], "stroke": 0.1}"#);
        assert!(tri_area(&curve) > 0.3);
        assert!(mesh(r#"{"circle": 1, "stroke": 0.1, "trim": [0.3, 0.3]}"#)
            .indices
            .is_empty());
    }

    #[test]
    fn brush_lines_taper_and_run_u_along() {
        let flat = mesh(r#"{"line": [[0,0],[4,0]], "stroke": 0.2}"#);
        assert!((tri_area(&flat) - 0.8).abs() < 1e-3, "{}", tri_area(&flat));
        let tapered = mesh(
            r#"{"line": [[0,0],[1,0],[2,0],[3,0],[4,0]], "stroke": 0.2, "taper": [0.25, 0.25]}"#,
        );
        assert!(tri_area(&tapered) < 0.75 && tri_area(&tapered) > 0.5);
        // The ends close to points.
        let w0 = tapered.vertices[0].position[1] - tapered.vertices[1].position[1];
        assert!(w0.abs() < 1e-4);
        let last = &tapered.vertices[tapered.vertices.len() - 2..];
        assert!((last[0].uv[0] - 1.0).abs() < 1e-4 && last[1].uv[1] == 1.0);
        let pressed = mesh(r#"{"line": [[0,0],[4,0]], "stroke": 0.2, "pressure": [2]}"#);
        assert!((tri_area(&pressed) - 1.6).abs() < 1e-3);
        let wobbly = mesh(
            r#"{"line": [[0,0],[1,0],[2,0],[3,0],[4,0]], "stroke": 0.2, "wobble": 0.5, "seed": 3}"#,
        );
        let again = mesh(
            r#"{"line": [[0,0],[1,0],[2,0],[3,0],[4,0]], "stroke": 0.2, "wobble": 0.5, "seed": 3}"#,
        );
        assert_eq!(wobbly.vertices.len(), again.vertices.len());
        assert!((tri_area(&wobbly) - 0.8).abs() > 1e-4);
        // A line is never filled.
        assert!(mesh(r#"{"line": [[0,0],[1,1],[2,0]]}"#).indices.is_empty());
    }

    #[test]
    fn smooth_outlines_pass_through_their_points() {
        let (pts, closed) = outline(
            &serde_json::from_str(r#"{"polygon": [[0,1],[1,-1],[-1,-1]], "smooth": true}"#)
                .unwrap(),
        );
        assert!(closed && pts.len() == 3 * SMOOTH_SEGMENTS);
        assert!(pts[0].distance(Vec2::new(0.0, 1.0)) < 1e-5);
        let (line, closed) = outline(
            &serde_json::from_str(
                r#"{"line": [[0,0],[1,1],[2,0]], "smooth": true, "stroke": 0.1}"#,
            )
            .unwrap(),
        );
        assert!(!closed && line.last().unwrap().distance(Vec2::new(2.0, 0.0)) < 1e-5);
    }

    #[test]
    fn contours_cut_holes() {
        // A 4x4 square with a 2x2 hole running the other way.
        let ring = r#"{"polygon": [[-2,-2],[2,-2],[2,2],[-2,2]], "contours": [[[-1,-1],[-1,1],[1,1],[1,-1]]]"#;
        assert!((tri_area(&mesh(&format!("{ring}}}"))) - 12.0).abs() < 1e-3);
        // Same direction: nonzero fills it, even-odd still punches it.
        let same = r#"{"polygon": [[-2,-2],[2,-2],[2,2],[-2,2]], "contours": [[[-1,-1],[1,-1],[1,1],[-1,1]]]"#;
        assert!((tri_area(&mesh(&format!("{same}}}"))) - 16.0).abs() < 1e-3);
        assert!((tri_area(&mesh(&format!("{same}, \"evenodd\": true}}"))) - 12.0).abs() < 1e-3);
    }

    #[test]
    fn round_caps_and_joins() {
        let butt = tri_area(&mesh(r#"{"line": [[0,0],[4,0]], "stroke": 0.2}"#));
        let round = tri_area(&mesh(
            r#"{"line": [[0,0],[4,0]], "stroke": 0.2, "round": true}"#,
        ));
        assert!((butt - 0.8).abs() < 1e-4);
        // Two end discs of 12 segments (radius 0.1) on top.
        assert!((round - 0.86).abs() < 1e-3, "{round}");
        // A right-angle corner is filled in.
        let corner = r#"{"line": [[0,0],[0,4],[4,4]], "stroke": 0.2"#;
        let sharp = tri_area(&mesh(&format!("{corner}}}")));
        let rounded = tri_area(&mesh(&format!("{corner}, \"round\": true}}")));
        assert!(rounded > sharp, "{sharp} {rounded}");
    }

    #[test]
    fn uvs_span_the_bounding_box() {
        let m = mesh(r#"{"ellipse": [4, 2]}"#);
        let (mut lo, mut hi) = (1.0f32, 0.0f32);
        for v in &m.vertices {
            lo = lo.min(v.uv[0]);
            hi = hi.max(v.uv[0]);
        }
        assert!(lo.abs() < 1e-4 && (hi - 1.0).abs() < 1e-4);
    }

    #[test]
    fn image_meshes_cut_a_rect_into_a_grid() {
        let m = mesh(r#"{"rect": [4, 2], "grid": [4, 2]}"#);
        assert_eq!((m.vertices.len(), m.indices.len()), (15, 4 * 2 * 6));
        // Counter-clockwise and covering the whole rect.
        assert!((tri_area(&m) - 8.0).abs() < 1e-4);
        // Row by row from the top left; UVs span the rect.
        assert_eq!(m.vertices[0].position[..2], [-2.0, 1.0]);
        assert_eq!(m.vertices[14].uv, [1.0, 1.0]);
    }

    #[test]
    fn contour_meshes_drop_empty_cells() {
        let s: Shape = serde_json::from_str(r#"{"rect": [8, 1], "grid": [8, 1]}"#).unwrap();
        let mut m = MeshData::default();
        // Only the left quarter of the image has pixels.
        build_keep(&s, &mut m, &|b| b[0] < 0.25);
        // Cells 0..=2 (cell 2's widened box reaches back into the art).
        assert_eq!(m.indices.len(), 3 * 6);
        assert_eq!(m.vertices.len(), 18, "vertex numbering stays the grid's");
    }

    #[test]
    fn hand_made_meshes_keep_their_triangles() {
        let m = mesh(
            r#"{"rect": [2, 2], "vertices": [[-1, -1], [1, -1], [0, 1], [5, 5]],
                "triangles": [0, 1, 2, 0, 1, 9]}"#,
        );
        assert_eq!(m.indices, [0, 1, 2], "out-of-range triangles are dropped");
        assert_eq!(m.vertices[2].uv, [0.5, 0.0]);
    }
}
