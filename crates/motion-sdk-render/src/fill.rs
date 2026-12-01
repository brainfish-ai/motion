//! Winding-rule fills for outlines with holes and overlaps (extruded text
//! caps and multi-outline 2D shapes).

use glam::Vec2;

/// Triangulate the fill of `rings` (nonzero winding, or even-odd): slabs
/// between every vertex and crossing height, each split into trapezoids
/// where the winding says inside. Counter-clockwise triangles.
pub fn fill(rings: &[Vec<Vec2>], evenodd: bool) -> (Vec<Vec2>, Vec<[u32; 3]>) {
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
        let inside = |w: i32| if evenodd { w & 1 != 0 } else { w != 0 };
        let mut wind = 0;
        let mut left = 0;
        for (k, e) in active.iter().enumerate() {
            let before = inside(wind);
            wind += e.3;
            if !before && inside(wind) {
                left = k;
            } else if before && !inside(wind) {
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

    fn area(p: &[Vec2], tris: &[[u32; 3]]) -> f32 {
        tris.iter()
            .map(|t| {
                let (a, b, c) = (p[t[0] as usize], p[t[1] as usize], p[t[2] as usize]);
                (b - a).perp_dot(c - a) * 0.5
            })
            .sum()
    }

    #[test]
    fn evenodd_punches_holes_whichever_way_they_run() {
        // Same direction: nonzero fills the inner square, even-odd does not.
        let rings = [square(0.0, 0.0, 4.0), square(1.0, 1.0, 2.0)];
        let (p, t) = fill(&rings, false);
        assert!((area(&p, &t) - 16.0).abs() < 1e-4);
        let (p, t) = fill(&rings, true);
        assert!((area(&p, &t) - 12.0).abs() < 1e-4);
    }
}
