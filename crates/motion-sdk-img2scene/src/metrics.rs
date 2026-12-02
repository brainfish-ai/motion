//! Photo-versus-render metrics: a foreground mask from the backdrop colour,
//! silhouette IoU (as framed and after aligning the two subjects), a
//! k-means palette compared with CIEDE2000, and a DCT perceptual hash.
//!
//! Everything is deterministic and runs on a downscaled copy, so a compare
//! takes milliseconds. The numbers guide an agent; they never decide on
//! their own (a photo and a procedural render differ in ways no pixel metric
//! fully captures). Ideas credited in the plugin docs.

use motion_sdk_render::Image;
use serde::Serialize;

use crate::color::{ciede2000, delta_e76, lab_to_srgb, srgb_to_lab, Lab};

/// Longest side of the working copy the metrics run on.
pub const WORK_SIZE: u32 = 256;
/// Side of the grid the aligned silhouettes are compared on.
const ALIGN_GRID: usize = 128;
/// Palette size.
const PALETTE: usize = 5;

/// Tunables for [`compare`].
#[derive(Debug, Clone, Copy)]
pub struct Options {
    /// CIE76 distance from the backdrop colour above which a pixel is subject.
    pub background_tolerance: f32,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            background_tolerance: 14.0,
        }
    }
}

/// A binary mask, row-major.
#[derive(Debug, Clone, PartialEq)]
pub struct Mask {
    pub width: usize,
    pub height: usize,
    pub bits: Vec<bool>,
}

impl Mask {
    fn get(&self, x: usize, y: usize) -> bool {
        self.bits[y * self.width + x]
    }

    pub fn count(&self) -> usize {
        self.bits.iter().filter(|b| **b).count()
    }

    /// Bounding box `[x0, y0, x1, y1)` in pixels, `None` when empty.
    pub fn bbox(&self) -> Option<[usize; 4]> {
        let mut b = [usize::MAX, usize::MAX, 0, 0];
        for y in 0..self.height {
            for x in 0..self.width {
                if self.get(x, y) {
                    b[0] = b[0].min(x);
                    b[1] = b[1].min(y);
                    b[2] = b[2].max(x + 1);
                    b[3] = b[3].max(y + 1);
                }
            }
        }
        (b[0] != usize::MAX).then_some(b)
    }
}

/// Load a PNG as RGBA8 whatever its colour type (gray, gray+alpha, RGB,
/// RGBA, palette; 16-bit is stripped).
pub fn load_png(path: &std::path::Path) -> Result<Image, String> {
    let file = std::fs::File::open(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let mut dec = png::Decoder::new(std::io::BufReader::new(file));
    dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = dec
        .read_info()
        .map_err(|e| format!("{}: not a PNG ({e})", path.display()))?;
    let mut buf = vec![0; reader.output_buffer_size().unwrap_or(0)];
    let info = reader
        .next_frame(&mut buf)
        .map_err(|e| format!("{}: {e}", path.display()))?;
    buf.truncate(info.buffer_size());
    let px = (info.width * info.height) as usize;
    let data = match info.color_type {
        png::ColorType::Rgba => buf,
        png::ColorType::Rgb => buf
            .chunks_exact(3)
            .flat_map(|c| [c[0], c[1], c[2], 255])
            .collect(),
        png::ColorType::GrayscaleAlpha => buf
            .chunks_exact(2)
            .flat_map(|c| [c[0], c[0], c[0], c[1]])
            .collect(),
        png::ColorType::Grayscale => buf.iter().flat_map(|&g| [g, g, g, 255]).collect(),
        png::ColorType::Indexed => {
            return Err(format!("{}: unexpanded palette PNG", path.display()))
        }
    };
    if data.len() != px * 4 {
        return Err(format!("{}: unexpected pixel data size", path.display()));
    }
    Ok(Image {
        width: info.width,
        height: info.height,
        data,
    })
}

/// Area-average resize (nearest when enlarging).
pub fn resize(img: &Image, w: u32, h: u32) -> Image {
    let (sw, sh) = (img.width as usize, img.height as usize);
    let (w, h) = (w.max(1) as usize, h.max(1) as usize);
    let mut data = vec![0u8; w * h * 4];
    for y in 0..h {
        let y0 = y * sh / h;
        let y1 = ((y + 1) * sh / h).max(y0 + 1).min(sh);
        for x in 0..w {
            let x0 = x * sw / w;
            let x1 = ((x + 1) * sw / w).max(x0 + 1).min(sw);
            let mut acc = [0u32; 4];
            for sy in y0..y1 {
                for sx in x0..x1 {
                    let i = (sy * sw + sx) * 4;
                    for c in 0..4 {
                        acc[c] += u32::from(img.data[i + c]);
                    }
                }
            }
            let n = ((y1 - y0) * (x1 - x0)) as u32;
            let o = (y * w + x) * 4;
            for c in 0..4 {
                data[o + c] = ((acc[c] + n / 2) / n) as u8;
            }
        }
    }
    Image {
        width: w as u32,
        height: h as u32,
        data,
    }
}

/// Working size for an image: longest side [`WORK_SIZE`], same aspect.
pub fn work_size(width: u32, height: u32) -> (u32, u32) {
    let s = f64::from(WORK_SIZE) / f64::from(width.max(height));
    if s >= 1.0 {
        return (width, height);
    }
    (
        ((f64::from(width) * s).round() as u32).max(1),
        ((f64::from(height) * s).round() as u32).max(1),
    )
}

fn rgb(img: &Image, i: usize) -> [u8; 3] {
    [img.data[i * 4], img.data[i * 4 + 1], img.data[i * 4 + 2]]
}

/// The backdrop colour: per-channel median of the outer ring of pixels.
pub fn backdrop(img: &Image) -> [u8; 3] {
    let (w, h) = (img.width as usize, img.height as usize);
    let band = (w.min(h) / 50).max(1);
    let mut ch: [Vec<u8>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    for y in 0..h {
        for x in 0..w {
            if x < band || y < band || x >= w - band || y >= h - band {
                let c = rgb(img, y * w + x);
                for k in 0..3 {
                    ch[k].push(c[k]);
                }
            }
        }
    }
    let mut out = [0u8; 3];
    for k in 0..3 {
        ch[k].sort_unstable();
        out[k] = ch[k][ch[k].len() / 2];
    }
    out
}

/// Subject pixels: opaque and further than the tolerance from the backdrop
/// colour, with a 3x3 majority filter and specks under 0.2% of the frame
/// dropped.
pub fn foreground(img: &Image, opts: &Options) -> Mask {
    let (w, h) = (img.width as usize, img.height as usize);
    let bg = srgb_to_lab(backdrop(img));
    let raw: Vec<bool> = (0..w * h)
        .map(|i| {
            img.data[i * 4 + 3] >= 128
                && delta_e76(srgb_to_lab(rgb(img, i)), bg) > opts.background_tolerance
        })
        .collect();
    let mut bits = vec![false; w * h];
    for y in 0..h {
        for x in 0..w {
            let mut n = 0;
            let mut total = 0;
            for dy in -1i64..=1 {
                for dx in -1i64..=1 {
                    let (nx, ny) = (x as i64 + dx, y as i64 + dy);
                    if nx < 0 || ny < 0 || nx >= w as i64 || ny >= h as i64 {
                        continue;
                    }
                    total += 1;
                    n += usize::from(raw[ny as usize * w + nx as usize]);
                }
            }
            bits[y * w + x] = n * 2 > total;
        }
    }
    drop_specks(&mut bits, w, h, (w * h) / 500);
    Mask {
        width: w,
        height: h,
        bits,
    }
}

fn drop_specks(bits: &mut [bool], w: usize, h: usize, min: usize) {
    let mut seen = vec![false; w * h];
    let mut stack = Vec::new();
    let mut comp = Vec::new();
    for start in 0..w * h {
        if !bits[start] || seen[start] {
            continue;
        }
        comp.clear();
        stack.push(start);
        seen[start] = true;
        while let Some(i) = stack.pop() {
            comp.push(i);
            let (x, y) = (i % w, i / w);
            let mut visit = |j: usize| {
                if bits[j] && !seen[j] {
                    seen[j] = true;
                    stack.push(j);
                }
            };
            if x > 0 {
                visit(i - 1);
            }
            if x + 1 < w {
                visit(i + 1);
            }
            if y > 0 {
                visit(i - w);
            }
            if y + 1 < h {
                visit(i + w);
            }
        }
        if comp.len() < min {
            for &i in &comp {
                bits[i] = false;
            }
        }
    }
}

/// IoU of two same-size masks.
pub fn iou(a: &Mask, b: &Mask) -> f64 {
    let (mut inter, mut union) = (0usize, 0usize);
    for (x, y) in a.bits.iter().zip(&b.bits) {
        inter += usize::from(*x && *y);
        union += usize::from(*x || *y);
    }
    if union == 0 {
        1.0
    } else {
        inter as f64 / union as f64
    }
}

/// A mask resampled onto a square grid: its subject centred and scaled so
/// the longer bbox side spans the grid. Aspect is kept, so a subject that is
/// too wide still scores lower.
pub fn aligned(mask: &Mask, grid: usize) -> Mask {
    let mut bits = vec![false; grid * grid];
    if let Some([x0, y0, x1, y1]) = mask.bbox() {
        let side = (x1 - x0).max(y1 - y0) as f64;
        let (cx, cy) = ((x0 + x1) as f64 / 2.0, (y0 + y1) as f64 / 2.0);
        for gy in 0..grid {
            for gx in 0..grid {
                let sx = cx + (gx as f64 + 0.5 - grid as f64 / 2.0) * side / grid as f64;
                let sy = cy + (gy as f64 + 0.5 - grid as f64 / 2.0) * side / grid as f64;
                if sx >= 0.0
                    && sy >= 0.0
                    && (sx as usize) < mask.width
                    && (sy as usize) < mask.height
                {
                    bits[gy * grid + gx] = mask.get(sx as usize, sy as usize);
                }
            }
        }
    }
    Mask {
        width: grid,
        height: grid,
        bits,
    }
}

/// One palette colour and the share of subject pixels it covers.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Swatch {
    pub color: String,
    pub weight: f64,
    #[serde(skip)]
    pub lab: Lab,
}

fn hex(c: [u8; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2])
}

/// A deterministic k-means palette of the subject (farthest-point seeds).
pub fn palette(img: &Image, mask: &Mask, k: usize) -> Vec<Swatch> {
    let all: Vec<Lab> = (0..mask.bits.len())
        .filter(|&i| mask.bits[i])
        .map(|i| srgb_to_lab(rgb(img, i)))
        .collect();
    if all.is_empty() {
        return Vec::new();
    }
    let step = all.len().div_ceil(8000);
    let pts: Vec<Lab> = all.iter().step_by(step).copied().collect();
    let mean = {
        let mut m = [0f32; 3];
        for p in &pts {
            for c in 0..3 {
                m[c] += p[c];
            }
        }
        m.map(|v| v / pts.len() as f32)
    };
    let nearest = |p: &Lab, cs: &[Lab]| {
        let mut best = (0, f32::MAX);
        for (j, c) in cs.iter().enumerate() {
            let d = delta_e76(*p, *c);
            if d < best.1 {
                best = (j, d);
            }
        }
        best
    };
    let mut centers = vec![pts[nearest(&mean, &pts).0]];
    while centers.len() < k.min(pts.len()) {
        let (far, d) = pts
            .iter()
            .map(|p| nearest(p, &centers).1)
            .enumerate()
            .fold((0, -1.0f32), |a, (i, d)| if d > a.1 { (i, d) } else { a });
        if d < 2.0 {
            break; // fewer distinct colours than k
        }
        centers.push(pts[far]);
    }
    let mut counts = vec![0usize; centers.len()];
    for _ in 0..16 {
        let mut sums = vec![[0f32; 3]; centers.len()];
        counts.iter_mut().for_each(|c| *c = 0);
        for p in &pts {
            let j = nearest(p, &centers).0;
            counts[j] += 1;
            for c in 0..3 {
                sums[j][c] += p[c];
            }
        }
        for j in 0..centers.len() {
            if counts[j] > 0 {
                centers[j] = sums[j].map(|v| v / counts[j] as f32);
            }
        }
    }
    let mut out: Vec<Swatch> = centers
        .iter()
        .zip(&counts)
        .filter(|(_, n)| **n > 0)
        .map(|(c, n)| Swatch {
            color: hex(lab_to_srgb(*c)),
            weight: round(*n as f64 / pts.len() as f64, 3),
            lab: *c,
        })
        .collect();
    out.sort_by(|a, b| b.weight.total_cmp(&a.weight).then(a.color.cmp(&b.color)));
    out
}

/// A reference swatch, its nearest render swatch and their CIEDE2000.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SwatchPair {
    pub reference: String,
    pub render: String,
    pub weight: f64,
    pub delta_e: f64,
}

/// Weighted mean CIEDE2000 between palettes, both directions averaged (a
/// missing colour and an extra one both count), plus the pairs from the
/// reference's side.
pub fn palette_distance(a: &[Swatch], b: &[Swatch]) -> (f64, Vec<SwatchPair>) {
    if a.is_empty() || b.is_empty() {
        return (100.0, Vec::new());
    }
    let side = |from: &[Swatch], to: &[Swatch]| {
        from.iter()
            .map(|s| {
                let (j, d) = to.iter().map(|t| ciede2000(s.lab, t.lab)).enumerate().fold(
                    (0, f32::MAX),
                    |acc, (j, d)| if d < acc.1 { (j, d) } else { acc },
                );
                (j, f64::from(d), s.weight)
            })
            .collect::<Vec<_>>()
    };
    let ab = side(a, b);
    let ba = side(b, a);
    let mean = |v: &[(usize, f64, f64)]| {
        let w: f64 = v.iter().map(|x| x.2).sum();
        v.iter().map(|x| x.1 * x.2).sum::<f64>() / w.max(1e-9)
    };
    let pairs = ab
        .iter()
        .zip(a)
        .map(|((j, d, w), s)| SwatchPair {
            reference: s.color.clone(),
            render: b[*j].color.clone(),
            weight: *w,
            delta_e: round(*d, 2),
        })
        .collect();
    ((mean(&ab) + mean(&ba)) / 2.0, pairs)
}

/// 64-bit DCT perceptual hash of the square crop around the subject.
pub fn phash(img: &Image, mask: &Mask) -> u64 {
    let (w, h) = (img.width as usize, img.height as usize);
    let [x0, y0, x1, y1] = mask.bbox().unwrap_or([0, 0, w, h]);
    let side = ((x1 - x0).max(y1 - y0) as f64 * 1.1).max(1.0);
    let (cx, cy) = ((x0 + x1) as f64 / 2.0, (y0 + y1) as f64 / 2.0);
    let bg = backdrop(img);
    const N: usize = 32;
    let mut luma = [[0f64; N]; N];
    for (gy, row) in luma.iter_mut().enumerate() {
        for (gx, v) in row.iter_mut().enumerate() {
            // Average a 3x3 sample pattern inside each cell.
            let mut acc = 0.0;
            for sy in 0..3 {
                for sx in 0..3 {
                    let px = cx + ((gx as f64 + (sx as f64 + 0.5) / 3.0) / N as f64 - 0.5) * side;
                    let py = cy + ((gy as f64 + (sy as f64 + 0.5) / 3.0) / N as f64 - 0.5) * side;
                    let c = if px >= 0.0 && py >= 0.0 && (px as usize) < w && (py as usize) < h {
                        rgb(img, py as usize * w + px as usize)
                    } else {
                        bg
                    };
                    acc +=
                        0.299 * f64::from(c[0]) + 0.587 * f64::from(c[1]) + 0.114 * f64::from(c[2]);
                }
            }
            *v = acc / 9.0;
        }
    }
    let cos: Vec<Vec<f64>> = (0..8)
        .map(|u| {
            (0..N)
                .map(|x| {
                    ((2 * x + 1) as f64 * u as f64 * std::f64::consts::PI / (2 * N) as f64).cos()
                })
                .collect()
        })
        .collect();
    let mut coef = [0f64; 64];
    for v in 0..8 {
        for u in 0..8 {
            let mut s = 0.0;
            for (y, row) in luma.iter().enumerate() {
                for (x, l) in row.iter().enumerate() {
                    s += l * cos[u][x] * cos[v][y];
                }
            }
            coef[v * 8 + u] = s;
        }
    }
    let mut ac: Vec<f64> = coef[1..].to_vec();
    ac.sort_by(f64::total_cmp);
    let median = ac[ac.len() / 2];
    let mut hash = 0u64;
    for (i, c) in coef.iter().enumerate().skip(1) {
        if *c > median {
            hash |= 1 << i;
        }
    }
    hash
}

fn round(v: f64, places: i32) -> f64 {
    let p = 10f64.powi(places);
    (v * p).round() / p
}

/// Silhouette comparison.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Silhouette {
    /// IoU as framed: camera, position and size all count.
    pub iou: f64,
    /// IoU after centring and scaling both subjects to the same size: shape only.
    pub iou_aligned: f64,
    /// Reference-only share of the union (red in the sheet): missing parts.
    pub missing: f64,
    /// Render-only share of the union (blue in the sheet): extra parts.
    pub extra: f64,
    /// Subject bounding boxes `[x0, y0, x1, y1]` as fractions of the frame.
    pub bbox_reference: [f64; 4],
    pub bbox_render: [f64; 4],
    /// Render subject centre minus reference centre, fractions of the frame
    /// (`+x` is right, `+y` is down).
    pub offset: [f64; 2],
    /// Render subject height over reference subject height.
    pub scale: f64,
    /// Width over height of each subject.
    pub aspect_reference: f64,
    pub aspect_render: f64,
}

/// Palette comparison.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PaletteReport {
    /// Weighted mean CIEDE2000 between the palettes (lower is closer; under 5
    /// is close, over 15 is a different colour scheme).
    pub delta_e: f64,
    pub reference: Vec<Swatch>,
    pub render: Vec<Swatch>,
    pub pairs: Vec<SwatchPair>,
}

/// Perceptual hash comparison.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct PhashReport {
    pub reference: String,
    pub render: String,
    /// Differing bits out of 63.
    pub distance: u32,
    /// `1 - distance / 63`.
    pub similarity: f64,
}

/// Everything [`compare`] measures.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Metrics {
    pub silhouette: Silhouette,
    pub palette: PaletteReport,
    pub phash: PhashReport,
    /// A rough 0..1 summary: `0.45 iou_aligned + 0.2 iou + 0.15 phash +
    /// 0.2 (1 - palette ΔE / 40)`. A guide for "did this pass help", not a
    /// pass mark.
    pub score: f64,
    /// Concrete next edits, biggest first.
    pub hints: Vec<String>,
    pub warnings: Vec<String>,
}

/// Masks at the working size, kept for the sheet.
pub struct Analysis {
    pub reference: Image,
    pub render: Image,
    pub mask_reference: Mask,
    pub mask_render: Mask,
    pub metrics: Metrics,
}

fn frac_box(b: Option<[usize; 4]>, m: &Mask) -> [f64; 4] {
    let [x0, y0, x1, y1] = b.unwrap_or([0, 0, 0, 0]);
    [
        round(x0 as f64 / m.width as f64, 3),
        round(y0 as f64 / m.height as f64, 3),
        round(x1 as f64 / m.width as f64, 3),
        round(y1 as f64 / m.height as f64, 3),
    ]
}

/// Compare a render with its reference photo.
pub fn compare(reference: &Image, render: &Image, opts: &Options) -> Analysis {
    let mut warnings = Vec::new();
    let ar = f64::from(reference.width) / f64::from(reference.height);
    let rr = f64::from(render.width) / f64::from(render.height);
    if (ar / rr - 1.0).abs() > 0.01 {
        warnings.push(format!(
            "aspect_mismatch: the render is {}x{} but the reference is {}x{}; set the scene canvas to the reference's aspect",
            render.width, render.height, reference.width, reference.height
        ));
    }
    let (w, h) = work_size(reference.width, reference.height);
    let reference = resize(reference, w, h);
    let render = resize(render, w, h);
    let ma = foreground(&reference, opts);
    let mb = foreground(&render, opts);
    if ma.count() == 0 {
        warnings.push("empty_reference_mask: no subject found in the reference; use a plain backdrop or raise contrast".into());
    }
    if mb.count() == 0 {
        warnings.push("empty_render_mask: the render shows nothing but backdrop; check the camera and the backdrop colour".into());
    }
    let (union, only_a, only_b) =
        ma.bits
            .iter()
            .zip(&mb.bits)
            .fold((0, 0, 0), |(u, a, b), (x, y)| {
                (
                    u + usize::from(*x || *y),
                    a + usize::from(*x && !*y),
                    b + usize::from(*y && !*x),
                )
            });
    let union = union.max(1) as f64;
    let (ba, bb) = (ma.bbox(), mb.bbox());
    let dims = |b: Option<[usize; 4]>| {
        b.map(|[x0, y0, x1, y1]| ((x1 - x0) as f64, (y1 - y0) as f64))
            .unwrap_or((1.0, 1.0))
    };
    let center = |b: Option<[usize; 4]>| {
        b.map(|[x0, y0, x1, y1]| ((x0 + x1) as f64 / 2.0, (y0 + y1) as f64 / 2.0))
            .unwrap_or((0.0, 0.0))
    };
    let (aw, ah) = dims(ba);
    let (bw, bh) = dims(bb);
    let (acx, acy) = center(ba);
    let (bcx, bcy) = center(bb);
    let silhouette = Silhouette {
        iou: round(iou(&ma, &mb), 3),
        iou_aligned: round(iou(&aligned(&ma, ALIGN_GRID), &aligned(&mb, ALIGN_GRID)), 3),
        missing: round(only_a as f64 / union, 3),
        extra: round(only_b as f64 / union, 3),
        bbox_reference: frac_box(ba, &ma),
        bbox_render: frac_box(bb, &mb),
        offset: [
            round((bcx - acx) / w as f64, 3),
            round((bcy - acy) / h as f64, 3),
        ],
        scale: round(bh / ah, 3),
        aspect_reference: round(aw / ah, 3),
        aspect_render: round(bw / bh, 3),
    };
    let pa = palette(&reference, &ma, PALETTE);
    let pb = palette(&render, &mb, PALETTE);
    let (de, pairs) = palette_distance(&pa, &pb);
    let (ha, hb) = (phash(&reference, &ma), phash(&render, &mb));
    let distance = (ha ^ hb).count_ones();
    let phash = PhashReport {
        reference: format!("{ha:016x}"),
        render: format!("{hb:016x}"),
        distance,
        similarity: round(1.0 - f64::from(distance) / 63.0, 3),
    };
    let score = 0.45 * silhouette.iou_aligned
        + 0.2 * silhouette.iou
        + 0.15 * phash.similarity
        + 0.2 * (1.0 - de / 40.0).clamp(0.0, 1.0);
    let palette = PaletteReport {
        delta_e: round(de, 2),
        reference: pa,
        render: pb,
        pairs,
    };
    let hints = hints(&silhouette, &palette);
    Analysis {
        metrics: Metrics {
            silhouette,
            palette,
            phash,
            score: round(score, 3),
            hints,
            warnings,
        },
        reference,
        render,
        mask_reference: ma,
        mask_render: mb,
    }
}

fn hints(s: &Silhouette, p: &PaletteReport) -> Vec<String> {
    let mut out: Vec<(f64, String)> = Vec::new();
    let pct = |v: f64| (v.abs() * 100.0).round();
    if (s.scale - 1.0).abs() > 0.05 {
        let (what, fix) = if s.scale < 1.0 {
            (
                "small",
                "move the camera closer, narrow its fov or scale the prop up",
            )
        } else {
            (
                "large",
                "move the camera back, widen its fov or scale the prop down",
            )
        };
        out.push((
            (s.scale - 1.0).abs(),
            format!("subject is {}% too {what}: {fix}", pct(s.scale - 1.0)),
        ));
    }
    for (axis, v, pos, neg) in [
        (0, s.offset[0], "right", "left"),
        (1, s.offset[1], "low", "high"),
    ] {
        if v.abs() > 0.02 {
            let (dir, fix) = if v > 0.0 { (pos, neg) } else { (neg, pos) };
            let fix = if axis == 0 {
                format!("pan the camera target or move the prop {fix}")
            } else {
                format!(
                    "move the prop {} or aim the camera {}",
                    if v > 0.0 { "up" } else { "down" },
                    if v > 0.0 { "lower" } else { "higher" }
                )
            };
            out.push((
                v.abs() * 2.0,
                format!("subject sits {}% of the frame too far {dir}: {fix}", pct(v)),
            ));
        }
    }
    let ar = s.aspect_render / s.aspect_reference.max(1e-6);
    if (ar - 1.0).abs() > 0.06 {
        let what = if ar > 1.0 { "wide" } else { "narrow" };
        out.push(((ar - 1.0).abs(), format!("subject is {}% too {what} for its height: fix proportions (part widths, arm angles) or the camera's viewing angle", pct(ar - 1.0))));
    }
    if s.missing > 0.08 {
        out.push((s.missing, format!("{}% of the reference silhouette is missing (red in the sheet): add or enlarge those parts", pct(s.missing))));
    }
    if s.extra > 0.08 {
        out.push((s.extra, format!("{}% of the render is outside the reference silhouette (blue in the sheet): trim or move those parts", pct(s.extra))));
    }
    for pair in &p.pairs {
        if pair.delta_e > 8.0 && pair.weight > 0.08 {
            out.push((
                pair.delta_e / 40.0 * pair.weight * 2.0,
                format!(
                    "colour {} ({}% of the subject) renders as {} (ΔE {:.0}): adjust that material's color, roughness or the light rig",
                    pair.reference,
                    pct(pair.weight),
                    pair.render,
                    pair.delta_e
                ),
            ));
        }
    }
    out.sort_by(|a, b| b.0.total_cmp(&a.0));
    out.into_iter().map(|(_, h)| h).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A grey frame with a coloured rectangle.
    fn card(w: u32, h: u32, rect: [u32; 4], color: [u8; 3]) -> Image {
        let mut data = Vec::with_capacity((w * h * 4) as usize);
        for y in 0..h {
            for x in 0..w {
                let inside = x >= rect[0] && x < rect[2] && y >= rect[1] && y < rect[3];
                let c = if inside { color } else { [217, 217, 217] };
                data.extend_from_slice(&[c[0], c[1], c[2], 255]);
            }
        }
        Image {
            width: w,
            height: h,
            data,
        }
    }

    #[test]
    fn identical_images_score_perfectly() {
        let a = card(200, 200, [60, 40, 140, 170], [200, 90, 40]);
        let m = compare(&a, &a, &Options::default()).metrics;
        assert_eq!(m.silhouette.iou, 1.0);
        assert_eq!(m.silhouette.iou_aligned, 1.0);
        assert_eq!(m.phash.distance, 0);
        assert!(m.palette.delta_e < 0.5, "{}", m.palette.delta_e);
        assert!(m.score > 0.99);
        assert!(m.hints.is_empty(), "{:?}", m.hints);
    }

    #[test]
    fn a_shifted_subject_keeps_its_aligned_iou_and_says_which_way() {
        let a = card(200, 200, [60, 40, 140, 170], [200, 90, 40]);
        let b = card(200, 200, [90, 40, 170, 170], [200, 90, 40]);
        let m = compare(&a, &b, &Options::default()).metrics;
        assert!(m.silhouette.iou < 0.7, "{}", m.silhouette.iou);
        assert!(
            m.silhouette.iou_aligned > 0.97,
            "{}",
            m.silhouette.iou_aligned
        );
        assert!((m.silhouette.offset[0] - 0.15).abs() < 0.01);
        assert!(m.hints[0].contains("too far right"), "{:?}", m.hints);
    }

    #[test]
    fn a_smaller_subject_gets_a_scale_hint() {
        let a = card(200, 200, [50, 20, 150, 180], [40, 120, 130]);
        let b = card(200, 200, [75, 60, 125, 140], [40, 120, 130]);
        let m = compare(&a, &b, &Options::default()).metrics;
        assert!(
            (m.silhouette.scale - 0.5).abs() < 0.02,
            "{}",
            m.silhouette.scale
        );
        assert!(
            m.hints.iter().any(|h| h.contains("too small")),
            "{:?}",
            m.hints
        );
        assert!(m.silhouette.iou_aligned > 0.95);
    }

    #[test]
    fn a_wrong_colour_raises_palette_delta_e() {
        let a = card(120, 120, [30, 30, 90, 90], [200, 90, 40]);
        let b = card(120, 120, [30, 30, 90, 90], [40, 90, 200]);
        let m = compare(&a, &b, &Options::default()).metrics;
        assert!(m.palette.delta_e > 30.0, "{}", m.palette.delta_e);
        assert!(
            m.hints.iter().any(|h| h.contains("renders as")),
            "{:?}",
            m.hints
        );
        assert_eq!(m.silhouette.iou, 1.0);
    }

    #[test]
    fn a_different_shape_lowers_aligned_iou_and_phash() {
        let a = card(160, 160, [20, 70, 140, 90], [30, 30, 30]); // a bar
        let mut b = card(160, 160, [0, 0, 0, 0], [30, 30, 30]);
        for y in 0..160u32 {
            for x in 0..160u32 {
                let (dx, dy) = (x as f64 - 80.0, y as f64 - 80.0);
                if dx * dx + dy * dy < 50.0 * 50.0 {
                    let i = ((y * 160 + x) * 4) as usize;
                    b.data[i..i + 3].copy_from_slice(&[30, 30, 30]);
                }
            }
        }
        let m = compare(&a, &b, &Options::default()).metrics;
        assert!(
            m.silhouette.iou_aligned < 0.4,
            "{}",
            m.silhouette.iou_aligned
        );
        assert!(m.phash.distance > 10, "{}", m.phash.distance);
        assert!(
            m.hints
                .iter()
                .any(|h| h.contains("too narrow") || h.contains("too wide")),
            "{:?}",
            m.hints
        );
    }

    #[test]
    fn specks_and_the_backdrop_are_not_subject() {
        let mut a = card(100, 100, [40, 40, 60, 60], [10, 10, 10]);
        let i = ((5 * 100 + 5) * 4) as usize;
        a.data[i..i + 3].copy_from_slice(&[0, 0, 0]); // one stray pixel
        let m = foreground(&a, &Options::default());
        assert_eq!(m.bbox(), Some([40, 40, 60, 60]));
    }

    #[test]
    fn resize_averages_areas() {
        let a = card(4, 2, [0, 0, 2, 2], [0, 0, 0]);
        let r = resize(&a, 2, 1);
        assert_eq!(&r.data[..4], &[0, 0, 0, 255]);
        assert_eq!(&r.data[4..8], &[217, 217, 217, 255]);
    }

    #[test]
    fn palette_is_deterministic_and_weighted() {
        let mut a = card(100, 100, [10, 10, 90, 90], [200, 90, 40]);
        for y in 10..30u32 {
            for x in 10..90u32 {
                let i = ((y * 100 + x) * 4) as usize;
                a.data[i..i + 3].copy_from_slice(&[40, 40, 40]);
            }
        }
        let m = foreground(&a, &Options::default());
        let p = palette(&a, &m, 5);
        assert_eq!(p, palette(&a, &m, 5));
        assert_eq!(p.len(), 2, "{p:?}");
        assert!(
            (p[0].weight - 0.75).abs() < 0.02 && p[0].color == "#c85a28",
            "{p:?}"
        );
    }
}
