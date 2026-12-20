//! The studio sheet in software, for machines with no adapter at all.
//! Same cameras, shading and layout as the GPU path; no antialiasing.

use glam::{Mat3, Vec3, Vec4};

use super::{
    display_color, label, par_map, shade, Rect, SceneMeshes, StudioOptions, StudioView,
    BACKDROP_BOTTOM, BACKDROP_TOP, GUTTER,
};
use crate::Image;

const BACKDROP: u32 = u32::MAX;

/// Render the four `views` (in [`super::ViewKind::ALL`] order): one thread
/// per quadrant to rasterise, then row bands across all four to shade.
pub fn render(scene: &SceneMeshes, views: &[StudioView; 4], opts: &StudioOptions) -> Image {
    let quads = opts.quadrants();
    let colors: Vec<[f32; 3]> = scene
        .draws
        .iter()
        .map(|d| display_color(scene.materials[d.material].color))
        .collect();
    let jobs: Vec<(Rect, &StudioView)> = quads.iter().copied().zip(views.iter()).collect();
    let tiles = par_map(&jobs, |(r, v)| rasterise(scene, v, *r));
    // Band-major order, so each thread takes one band of every quadrant: a
    // view full of floor (the top view) costs several times an empty one.
    let bands = std::thread::available_parallelism().map_or(1, |n| n.get());
    let mut strips = Vec::with_capacity(bands * jobs.len());
    for b in 0..bands {
        for (q, tile) in tiles.iter().enumerate() {
            let (y0, y1) = (tile.h * b / bands, tile.h * (b + 1) / bands);
            if y0 < y1 {
                strips.push((q, y0, y1));
            }
        }
    }
    let shaded = par_map(&strips, |&(q, y0, y1)| {
        tiles[q].resolve(&colors, jobs[q].1, y0, y1)
    });
    let mut img = Image {
        width: opts.width,
        height: opts.height,
        data: gutter_sheet(opts.width, opts.height),
    };
    for (&(q, y0, y1), rgba) in strips.iter().zip(&shaded) {
        let r = quads[q];
        let row = r.w as usize * 4;
        for y in y0..y1 {
            let dst = ((r.y as usize + y) * opts.width as usize + r.x as usize) * 4;
            let src = (y - y0) * row;
            img.data[dst..dst + row].copy_from_slice(&rgba[src..src + row]);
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

/// Pixel x, y, depth and 1/w of a clip-space position, or `None` on or
/// behind the eye plane.
fn project(clip: Vec4, fw: f32, fh: f32) -> Option<[f32; 4]> {
    if clip.w <= 1e-7 {
        return None;
    }
    let iw = 1.0 / clip.w;
    Some([
        (clip.x * iw * 0.5 + 0.5) * fw,
        (0.5 - clip.y * iw * 0.5) * fh,
        clip.z * iw,
        iw,
    ])
}

fn rasterise(scene: &SceneMeshes, v: &StudioView, r: Rect) -> Tile {
    let (w, h) = (r.w as usize, r.h as usize);
    let (fw, fh) = (w as f32, h as f32);
    let mut tile = Tile {
        w,
        h,
        depth: vec![1.0; w * h],
        normal: vec![Vec3::ZERO; w * h],
        id: vec![BACKDROP; w * h],
    };
    let mut verts: Vec<Vert> = Vec::new();
    let mut screen: Vec<Option<[f32; 4]>> = Vec::new();
    for (di, d) in scene.draws.iter().enumerate() {
        let id = di as u32;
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
        screen.clear();
        screen.extend(verts.iter().map(|p| project(p.clip, fw, fh)));
        for t in &mesh.triangles {
            let [ia, ib, ic] = t.map(|i| i as usize);
            let tri = [verts[ia], verts[ib], verts[ic]];
            match tri.iter().filter(|p| p.clip.z < 0.0).count() {
                0 => {
                    if let (Some(a), Some(b), Some(c)) = (screen[ia], screen[ib], screen[ic]) {
                        tile.raster([a, b, c], tri.map(|p| p.normal), id);
                    }
                }
                3 => {}
                _ => {
                    let mut poly = [Vert::default(); 4];
                    let mut n = 0;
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
                        let fan = [poly[0], poly[k], poly[k + 1]];
                        if let [Some(a), Some(b), Some(c)] = fan.map(|p| project(p.clip, fw, fh)) {
                            tile.raster([a, b, c], fan.map(|p| p.normal), id);
                        }
                    }
                }
            }
        }
    }
    tile
}

impl Tile {
    /// `s` holds each corner's [`project`]ion, `n` its normal.
    fn raster(&mut self, s: [[f32; 4]; 3], n: [Vec3; 3], id: u32) {
        let (fw, fh) = (self.w as f32, self.h as f32);
        // Pixels whose centre lies inside the triangle's bounds; most
        // triangles of a dense mesh cover none.
        let span = |k: usize, max: f32| {
            let lo = s[0][k].min(s[1][k]).min(s[2][k]);
            let hi = s[0][k].max(s[1][k]).max(s[2][k]);
            (
                (lo - 0.5).ceil().clamp(0.0, max) as usize,
                ((hi - 0.5).floor() + 1.0).clamp(0.0, max) as usize,
            )
        };
        let ((x0, x1), (y0, y1)) = (span(0, fw), span(1, fh));
        if x0 >= x1 || y0 >= y1 {
            return;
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
        // Edge k is opposite vertex k: e_k(p) = A_k * p.x + B_k * p.y + C_k.
        let edge = |a: [f32; 4], b: [f32; 4]| {
            let (ea, eb) = (-(b[1] - a[1]), b[0] - a[0]);
            (ea, eb, -(ea * a[0] + eb * a[1]))
        };
        let e = [edge(s[1], s[2]), edge(s[2], s[0]), edge(s[0], s[1])];
        let wn = [0, 1, 2].map(|k| n[k] * s[k][3]);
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

    /// Shaded RGBA8 rows `y0..y1`.
    fn resolve(&self, colors: &[[f32; 3]], v: &StudioView, y0: usize, y1: usize) -> Vec<u8> {
        let lut = srgb_lut();
        let enc = |c: f32| lut[(c.clamp(0.0, 1.0) * 4095.0 + 0.5) as usize];
        let mut out = vec![255u8; self.w * (y1 - y0) * 4];
        for (y, rgba) in (y0..y1).zip(out.chunks_exact_mut(self.w * 4)) {
            let t = 1.0 - (y as f32 + 0.5) / self.h as f32;
            let back = [0, 1, 2]
                .map(|k| enc(BACKDROP_BOTTOM[k] + (BACKDROP_TOP[k] - BACKDROP_BOTTOM[k]) * t));
            let row = y * self.w;
            for (x, px) in rgba.chunks_exact_mut(4).enumerate() {
                let id = self.id[row + x];
                if id == BACKDROP {
                    px[..3].copy_from_slice(&back);
                    continue;
                }
                let n = self.normal[row + x].try_normalize().unwrap_or(-v.forward);
                let c = shade(n.into(), colors[id as usize], v);
                px[..3].copy_from_slice(&c.map(enc));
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
