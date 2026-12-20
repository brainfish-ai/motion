//! The studio sheet in software, for machines with no adapter at all.
//! Same cameras, shading and layout as the GPU path; no antialiasing.

use glam::{Mat3, Vec3, Vec4};

use super::{
    display_color, label, par_map, shade, Rect, SceneMeshes, StudioOptions, StudioView,
    BACKDROP_BOTTOM, BACKDROP_TOP, GUTTER,
};
use crate::Image;

const BACKDROP: u32 = u32::MAX;

/// Render the four `views` (in [`super::ViewKind::ALL`] order), one thread
/// per quadrant.
pub fn render(scene: &SceneMeshes, views: &[StudioView; 4], opts: &StudioOptions) -> Image {
    let quads = opts.quadrants();
    let colors: Vec<[f32; 3]> = scene
        .draws
        .iter()
        .map(|d| display_color(scene.materials[d.material].color))
        .collect();
    let jobs: Vec<(Rect, &StudioView)> = quads.iter().copied().zip(views.iter()).collect();
    let tiles = par_map(&jobs, |(r, v)| quadrant(scene, &colors, v, *r));
    let mut img = Image {
        width: opts.width,
        height: opts.height,
        data: gutter_sheet(opts.width, opts.height),
    };
    for ((r, _), tile) in jobs.iter().zip(&tiles) {
        let row = r.w as usize * 4;
        for y in 0..r.h as usize {
            let dst = ((r.y as usize + y) * opts.width as usize + r.x as usize) * 4;
            img.data[dst..dst + row].copy_from_slice(&tile[y * row..(y + 1) * row]);
        }
    }
    if opts.labels {
        for (r, v) in quads.iter().zip(views) {
            label::stamp(&mut img, *r, v.kind.label());
        }
    }
    img
}

/// An RGBA8 sheet filled with the gutter colour.
pub(crate) fn gutter_sheet(width: u32, height: u32) -> Vec<u8> {
    let [r, g, b] = GUTTER.map(srgb8);
    [r, g, b, 255].repeat(width as usize * height as usize)
}

fn srgb8(linear: f32) -> u8 {
    (crate::linear_to_srgb(linear.clamp(0.0, 1.0)) * 255.0 + 0.5) as u8
}

fn srgb_lut() -> &'static [u8; 4096] {
    static LUT: std::sync::OnceLock<[u8; 4096]> = std::sync::OnceLock::new();
    LUT.get_or_init(|| std::array::from_fn(|i| srgb8(i as f32 / 4095.0)))
}

#[derive(Clone, Copy, Default)]
struct Vert {
    clip: Vec4,
    normal: Vec3,
}

impl Vert {
    fn lerp(self, o: Self, t: f32) -> Self {
        Self {
            clip: self.clip.lerp(o.clip, t),
            normal: self.normal.lerp(o.normal, t),
        }
    }
}

struct Tile {
    w: usize,
    h: usize,
    depth: Vec<f32>,
    normal: Vec<Vec3>,
    id: Vec<u32>,
}

fn quadrant(scene: &SceneMeshes, colors: &[[f32; 3]], v: &StudioView, r: Rect) -> Vec<u8> {
    let (w, h) = (r.w as usize, r.h as usize);
    let mut tile = Tile {
        w,
        h,
        depth: vec![1.0; w * h],
        normal: vec![Vec3::ZERO; w * h],
        id: vec![BACKDROP; w * h],
    };
    let mut verts: Vec<Vert> = Vec::new();
    for (di, d) in scene.draws.iter().enumerate() {
        let mesh = &scene.meshes[d.mesh];
        let mvp = v.view_proj * d.world;
        let m3 = Mat3::from_mat4(d.world);
        let nm = if m3.determinant().abs() > 1e-12 {
            m3.inverse().transpose()
        } else {
            m3
        };
        verts.clear();
        verts.extend(mesh.positions.iter().zip(&mesh.normals).map(|(p, n)| Vert {
            clip: mvp * Vec3::from(*p).extend(1.0),
            normal: nm * Vec3::from(*n),
        }));
        for t in &mesh.triangles {
            let [a, b, c] = t.map(|i| verts[i as usize]);
            let behind = [a, b, c].map(|p| p.clip.z < 0.0);
            match behind.iter().filter(|&&x| x).count() {
                0 => tile.raster([a, b, c], di as u32),
                3 => {}
                _ => {
                    let mut poly = [Vert::default(); 4];
                    let mut n = 0;
                    let tri = [a, b, c];
                    for i in 0..3 {
                        let (p, q) = (tri[i], tri[(i + 1) % 3]);
                        if p.clip.z >= 0.0 {
                            poly[n] = p;
                            n += 1;
                        }
                        if (p.clip.z >= 0.0) != (q.clip.z >= 0.0) {
                            poly[n] = p.lerp(q, p.clip.z / (p.clip.z - q.clip.z));
                            n += 1;
                        }
                    }
                    for k in 1..n.saturating_sub(1) {
                        tile.raster([poly[0], poly[k], poly[k + 1]], di as u32);
                    }
                }
            }
        }
    }
    tile.resolve(colors, v)
}

impl Tile {
    fn raster(&mut self, tri: [Vert; 3], id: u32) {
        let (fw, fh) = (self.w as f32, self.h as f32);
        let mut s = [[0.0f32; 4]; 3];
        for (o, p) in s.iter_mut().zip(&tri) {
            if p.clip.w <= 1e-7 {
                return;
            }
            let iw = 1.0 / p.clip.w;
            *o = [
                (p.clip.x * iw * 0.5 + 0.5) * fw,
                (0.5 - p.clip.y * iw * 0.5) * fh,
                p.clip.z * iw,
                iw,
            ];
        }
        let area =
            (s[1][0] - s[0][0]) * (s[2][1] - s[0][1]) - (s[1][1] - s[0][1]) * (s[2][0] - s[0][0]);
        if area.abs() < 1e-12 || !area.is_finite() {
            return;
        }
        // Counter-clockwise in NDC (the GPU's front face) is clockwise once
        // y points down.
        let front = area < 0.0;
        let inv = 1.0 / area;
        let lo = |k: usize, max: f32| {
            s.iter()
                .map(|v| v[k])
                .fold(f32::MAX, f32::min)
                .max(0.0)
                .min(max)
        };
        let hi = |k: usize, max: f32| {
            s.iter()
                .map(|v| v[k])
                .fold(f32::MIN, f32::max)
                .max(0.0)
                .min(max)
        };
        let (x0, x1) = (lo(0, fw).floor() as usize, hi(0, fw).ceil() as usize);
        let (y0, y1) = (lo(1, fh).floor() as usize, hi(1, fh).ceil() as usize);
        if x0 >= x1 || y0 >= y1 {
            return;
        }
        // Edge k is opposite vertex k: e_k(p) = A_k * p.x + B_k * p.y + C_k.
        let edge = |a: [f32; 4], b: [f32; 4]| {
            let (ea, eb) = (-(b[1] - a[1]), b[0] - a[0]);
            (ea, eb, -(ea * a[0] + eb * a[1]))
        };
        let e = [edge(s[1], s[2]), edge(s[2], s[0]), edge(s[0], s[1])];
        let wn = [0, 1, 2].map(|k| tri[k].normal * s[k][3]);
        for y in y0..y1 {
            let py = y as f32 + 0.5;
            let row = y * self.w;
            for x in x0..x1 {
                let px = x as f32 + 0.5;
                let b = e.map(|(a, bb, c)| (a * px + bb * py + c) * inv);
                if b[0] < 0.0 || b[1] < 0.0 || b[2] < 0.0 {
                    continue;
                }
                let z = b[0] * s[0][2] + b[1] * s[1][2] + b[2] * s[2][2];
                let i = row + x;
                if !(0.0..=1.0).contains(&z) || z >= self.depth[i] {
                    continue;
                }
                self.depth[i] = z;
                // Perspective-correct up to a positive scale, which the
                // normalisation in `resolve` removes.
                let n = wn[0] * b[0] + wn[1] * b[1] + wn[2] * b[2];
                self.normal[i] = if front { n } else { -n };
                self.id[i] = id;
            }
        }
    }

    fn resolve(&self, colors: &[[f32; 3]], v: &StudioView) -> Vec<u8> {
        let lut = srgb_lut();
        let enc = |c: f32| lut[(c.clamp(0.0, 1.0) * 4095.0 + 0.5) as usize];
        let mut out = vec![255u8; self.w * self.h * 4];
        for y in 0..self.h {
            let t = 1.0 - (y as f32 + 0.5) / self.h as f32;
            let back = [0, 1, 2]
                .map(|k| enc(BACKDROP_BOTTOM[k] + (BACKDROP_TOP[k] - BACKDROP_BOTTOM[k]) * t));
            for x in 0..self.w {
                let i = y * self.w + x;
                let px = &mut out[i * 4..i * 4 + 3];
                let id = self.id[i];
                if id == BACKDROP {
                    px.copy_from_slice(&back);
                    continue;
                }
                let n = self.normal[i].try_normalize().unwrap_or(-v.forward);
                let c = shade(n.into(), colors[id as usize], v);
                px.copy_from_slice(&c.map(enc));
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::studio::{views, SceneMeshes};

    fn scene(json: &str) -> SceneMeshes {
        let scene: motion_sdk_spec::Scene = serde_json::from_str(json).unwrap();
        SceneMeshes::collect(&scene, 0.0, None)
    }

    #[test]
    fn draws_the_subject_in_every_quadrant() {
        let s = scene(r#"{"nodes": {"b": {"mesh": {"geometry": {"box": {}}}}}}"#);
        let opts = StudioOptions {
            width: 128,
            height: 128,
            gutter: 2,
            labels: false,
        };
        let img = render(&s, &views(&s, &opts), &opts);
        assert_eq!(img.data.len(), 128 * 128 * 4);
        for r in opts.quadrants() {
            let (cx, cy) = (r.x + r.w / 2, r.y + r.h / 2);
            let i = ((cy * 128 + cx) * 4) as usize;
            let corner = ((r.y + 1) * 128 + r.x + 1) as usize * 4;
            assert_ne!(img.data[i..i + 3], img.data[corner..corner + 3], "{r:?}");
            assert!(
                img.data[i] > 60,
                "subject should be lit: {:?}",
                &img.data[i..i + 3]
            );
        }
        let gutter = ((64 * 128) + 63) as usize * 4;
        assert_eq!(img.data[gutter..gutter + 3], gutter_sheet(1, 1)[..3]);
    }

    #[test]
    fn empty_scene_is_backdrop_only() {
        let s = scene("{}");
        let opts = StudioOptions {
            width: 64,
            height: 48,
            gutter: 2,
            labels: true,
        };
        let img = render(&s, &views(&s, &opts), &opts);
        assert_eq!((img.width, img.height), (64, 48));
        let top = img.data[(64 + 10) * 4];
        let bottom = img.data[(20 * 64 + 10) * 4];
        assert!(top > bottom, "gradient lighter at the top");
    }
}
