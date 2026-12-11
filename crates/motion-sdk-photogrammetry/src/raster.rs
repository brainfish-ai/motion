//! Rasterisation on the CPU: triangles into UV space (which surface point
//! each texel holds) and into each camera (depth, for visibility, and the
//! distance to the nearest silhouette or occlusion edge, for feathering).

use glam::DVec3;

use crate::camera::Cam;
use crate::mesh::HeadMesh;

/// Call `f(texel, triangle, barycentric)` for every texel centre inside a
/// triangle's UVs. Shared edges belong to one triangle (top-left rule);
/// where UVs overlap, later triangles visit the texel again.
pub fn uv_raster(mesh: &HeadMesh, res: u32, mut f: impl FnMut(usize, usize, [f64; 3])) {
    let r = res as f64;
    for (ti, t) in mesh.tris.iter().enumerate() {
        let [a, b, c] = t.map(|i| {
            let uv = mesh.uvs[i as usize];
            [uv[0] * r, uv[1] * r]
        });
        raster_tri(a, b, c, res, res, |x, y, bary| {
            f((y * res + x) as usize, ti, bary);
        });
    }
}

/// Rasterise a 2D triangle over a `w` x `h` grid of pixel centres.
pub(crate) fn raster_tri(
    a: [f64; 2],
    b: [f64; 2],
    c: [f64; 2],
    w: u32,
    h: u32,
    mut f: impl FnMut(u32, u32, [f64; 3]),
) {
    let area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if area.abs() < 1e-12 {
        return;
    }
    // Orient counter-clockwise in this y-down grid so edge tests are >= 0.
    let (b, c, flip) = if area < 0.0 {
        (c, b, true)
    } else {
        (b, c, false)
    };
    let area = area.abs();
    let x0 = a[0].min(b[0]).min(c[0]).floor().max(0.0) as i64;
    let x1 = (a[0].max(b[0]).max(c[0]).ceil() as i64).min(w as i64 - 1);
    let y0 = a[1].min(b[1]).min(c[1]).floor().max(0.0) as i64;
    let y1 = (a[1].max(b[1]).max(c[1]).ceil() as i64).min(h as i64 - 1);
    if x0 > x1 || y0 > y1 {
        return;
    }
    let edge = |p: [f64; 2], q: [f64; 2], x: f64, y: f64| {
        (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])
    };
    // Top-left rule: a texel exactly on an edge counts for the triangle on
    // its top or left side only.
    let top_left = |p: [f64; 2], q: [f64; 2]| {
        let (dx, dy) = (q[0] - p[0], q[1] - p[1]);
        (dy == 0.0 && dx > 0.0) || dy < 0.0
    };
    let bias = [top_left(b, c), top_left(c, a), top_left(a, b)];
    for y in y0..=y1 {
        let py = y as f64 + 0.5;
        for x in x0..=x1 {
            let px = x as f64 + 0.5;
            let w0 = edge(b, c, px, py);
            let w1 = edge(c, a, px, py);
            let w2 = edge(a, b, px, py);
            let inside = |v: f64, tl: bool| v > 0.0 || (v == 0.0 && tl);
            if inside(w0, bias[0]) && inside(w1, bias[1]) && inside(w2, bias[2]) {
                let (l0, l1, l2) = (w0 / area, w1 / area, w2 / area);
                let bary = if flip { [l0, l2, l1] } else { [l0, l1, l2] };
                f(x as u32, y as u32, bary);
            }
        }
    }
}

/// A camera's depth buffer and edge distances.
#[derive(Debug, Clone)]
pub struct DepthMap {
    pub w: u32,
    pub h: u32,
    /// Distance along the view axis; `INFINITY` where no surface is.
    pub depth: Vec<f32>,
    /// Pixels to the nearest silhouette, depth jump or image border.
    pub edge: Vec<f32>,
}

impl DepthMap {
    /// Render `mesh` from `cam`. Depth jumps larger than `jump` (model
    /// units) count as occlusion edges.
    pub fn render(mesh: &HeadMesh, cam: &Cam, jump: f64) -> Self {
        let (w, h) = (cam.w, cam.h);
        let mut depth = vec![f32::INFINITY; (w * h) as usize];
        let proj: Vec<Option<[f64; 3]>> = mesh.positions.iter().map(|p| cam.project(*p)).collect();
        for t in &mesh.tris {
            let [Some(a), Some(b), Some(c)] = t.map(|i| proj[i as usize]) else {
                continue;
            };
            // Perspective-correct depth: interpolate 1/z in screen space.
            let iz = [1.0 / a[2], 1.0 / b[2], 1.0 / c[2]];
            raster_tri([a[0], a[1]], [b[0], b[1]], [c[0], c[1]], w, h, |x, y, l| {
                let z = 1.0 / (l[0] * iz[0] + l[1] * iz[1] + l[2] * iz[2]);
                let i = (y * w + x) as usize;
                if (z as f32) < depth[i] {
                    depth[i] = z as f32;
                }
            });
        }
        let edge = edge_distance(&depth, w, h, jump as f32);
        Self { w, h, depth, edge }
    }

    /// Whether model-space point `p` (at pixel `q` with depth `q[2]`) is
    /// the surface this camera sees, within `bias`.
    pub fn visible(&self, q: [f64; 3], bias: f64) -> Option<usize> {
        let (x, y) = (q[0].floor(), q[1].floor());
        if x < 0.0 || y < 0.0 || x >= self.w as f64 || y >= self.h as f64 {
            return None;
        }
        let i = (y as u32 * self.w + x as u32) as usize;
        let d = self.depth[i] as f64;
        (q[2] <= d + bias).then_some(i)
    }
}

/// Chamfer (3-4) distance in pixels from every pixel to the nearest edge
/// pixel: background, a depth jump to a 4-neighbour, or the border.
fn edge_distance(depth: &[f32], w: u32, h: u32, jump: f32) -> Vec<f32> {
    let (w, h) = (w as usize, h as usize);
    const FAR: u32 = u32::MAX / 4;
    let mut d = vec![FAR; w * h];
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let z = depth[i];
            let border = x == 0 || y == 0 || x + 1 == w || y + 1 == h;
            let mut e = border || !z.is_finite();
            if !e {
                for j in [i - 1, i + 1, i - w, i + w] {
                    let n = depth[j];
                    if !n.is_finite() || (n - z).abs() > jump {
                        e = true;
                    }
                }
            }
            if e {
                d[i] = 0;
            }
        }
    }
    for y in 0..h {
        for x in 0..w {
            let i = y * w + x;
            let mut v = d[i];
            if x > 0 {
                v = v.min(d[i - 1] + 3);
            }
            if y > 0 {
                v = v.min(d[i - w] + 3);
                if x > 0 {
                    v = v.min(d[i - w - 1] + 4);
                }
                if x + 1 < w {
                    v = v.min(d[i - w + 1] + 4);
                }
            }
            d[i] = v;
        }
    }
    for y in (0..h).rev() {
        for x in (0..w).rev() {
            let i = y * w + x;
            let mut v = d[i];
            if x + 1 < w {
                v = v.min(d[i + 1] + 3);
            }
            if y + 1 < h {
                v = v.min(d[i + w] + 3);
                if x + 1 < w {
                    v = v.min(d[i + w + 1] + 4);
                }
                if x > 0 {
                    v = v.min(d[i + w - 1] + 4);
                }
            }
            d[i] = v;
        }
    }
    d.into_iter().map(|v| v as f32 / 3.0).collect()
}

/// Call `f(texel, position, normal)` for every texel inside the UV layout.
pub fn uv_surfaces(mesh: &HeadMesh, res: u32, mut f: impl FnMut(usize, DVec3, DVec3)) {
    uv_raster(mesh, res, |i, t, b| {
        let (p, n) = mesh.surface(t, b);
        f(i, p, n);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_edges_cover_each_texel_once() {
        // Two triangles covering the unit square.
        let mesh = HeadMesh {
            positions: vec![DVec3::ZERO; 4],
            normals: vec![DVec3::Z; 4],
            uvs: vec![[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]],
            tris: vec![[0, 1, 2], [0, 2, 3]],
        };
        let res = 16;
        let mut hits = vec![0u32; (res * res) as usize];
        uv_raster(&mesh, res, |i, _, b| {
            assert!((b[0] + b[1] + b[2] - 1.0).abs() < 1e-9);
            hits[i] += 1;
        });
        assert!(hits.iter().all(|h| *h == 1), "{hits:?}");
    }

    #[test]
    fn edge_distance_grows_inward() {
        let (w, h) = (9u32, 9u32);
        let depth = vec![1.0f32; 81];
        let e = edge_distance(&depth, w, h, 0.1);
        assert_eq!(e[0], 0.0);
        assert!((e[4 * 9 + 4] - 4.0).abs() < 1e-6);
    }
}
