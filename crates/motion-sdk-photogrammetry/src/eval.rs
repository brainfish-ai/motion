//! Quality checks over a run's input images and baked maps. Each check
//! measures one number, compares it with a threshold from the recipe's
//! `eval` section and names the image, expression or stage it is about,
//! so a judge (the built-in rules or an agent) can decide what to redo.
//! Same inputs, same report: fixed sampling grids, fixed loop order and
//! sorts with a total order.

use glam::DVec3;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::camera::Cam;
use crate::image::{luminance, to_srgb8, Rgb, Rgba8};
use crate::mesh::HeadMesh;
use crate::raster::{uv_surfaces, DepthMap};
use crate::recipe::EvalParams;
use crate::regions::{FaceFrame, Region, RegionMasks};

/// Format tag of `eval/report.json`.
pub const EVAL_FORMAT: &str = "motion-sdk-photogrammetry-eval/1";

/// UV grid the view checks sample the surface on, whatever the map size,
/// so view checks read the same numbers at 256 and at 4K.
const SAMPLE_RES: u32 = 256;
/// The bake checks that need region masks look at no more than this many
/// texels per side.
const GRID: u32 = 512;

/// What a check measures.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, JsonSchema,
)]
#[serde(rename_all = "snake_case")]
pub enum CheckKind {
    /// Share of the visible skin clipped white or crushed black.
    Clipping,
    /// Exposure difference from the reference view, in stops.
    Exposure,
    /// Red/green or blue/green difference from the reference view, in
    /// stops.
    WhiteBalance,
    /// Directional shading on the skin (lighting flatness), in stops per
    /// unit normal.
    Shading,
    /// Share of the skin a stop or more darker than the shading fit (cast
    /// shadows).
    Shadows,
    /// Sharpness relative to the median neutral view.
    Sharpness,
    /// Image pixels per map texel across the face.
    Resolution,
    /// How much an expression image differs from its neutral view inside
    /// the expression's regions.
    ExpressionDelta,
    /// Share of the front of the face some view sees.
    FaceCoverage,
    /// Share of the whole UV layout some view sees.
    Coverage,
    /// Black texels inside the UV layout plus non-finite bake statistics.
    Holes,
    /// Luminance step across view boundaries over the step inside views.
    SeamEnergy,
    /// High-frequency energy of the detail normal over the skin.
    PoreEnergy,
    /// Overlap of the lip mask with the landmark lip prior.
    LipMask,
    /// Relief change inside an expression's regions over the change
    /// outside them.
    WrinkleSnr,
}

impl CheckKind {
    pub fn name(self) -> &'static str {
        match self {
            CheckKind::Clipping => "clipping",
            CheckKind::Exposure => "exposure",
            CheckKind::WhiteBalance => "white_balance",
            CheckKind::Shading => "shading",
            CheckKind::Shadows => "shadows",
            CheckKind::Sharpness => "sharpness",
            CheckKind::Resolution => "resolution",
            CheckKind::ExpressionDelta => "expression_delta",
            CheckKind::FaceCoverage => "face_coverage",
            CheckKind::Coverage => "coverage",
            CheckKind::Holes => "holes",
            CheckKind::SeamEnergy => "seam_energy",
            CheckKind::PoreEnergy => "pore_energy",
            CheckKind::LipMask => "lip_mask",
            CheckKind::WrinkleSnr => "wrinkle_snr",
        }
    }
}

/// Which side of the threshold passes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Bound {
    AtLeast,
    AtMost,
}

/// One measured number against its threshold.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Check {
    /// `<check>:<subject>`, unique within a report (`clipping:front`,
    /// `seam_energy:albedo`, `wrinkle_snr:smile`).
    pub id: String,
    pub check: CheckKind,
    /// `views` for checks on input images, else the stage whose output was
    /// measured (`albedo`, `maps`, `wrinkle:<expression>`).
    pub stage: String,
    /// The neutral view the image belongs to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expression: Option<String>,
    /// The image's provider id: the view id, or `<expression>_<view>` for
    /// an expression image. `regenerate_views` takes these.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    pub value: f64,
    pub threshold: f64,
    pub bound: Bound,
    pub passed: bool,
    /// Not measured (the message says why); counts as passed.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub skipped: bool,
    /// Recipe parameters (`section.field`) a `tune_stage` can change to
    /// move this check; empty when only new images or landmarks help.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub params: Vec<String>,
    pub message: String,
}

/// A tile of the contact sheet.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Tile {
    pub label: String,
    /// The file shown, relative to the output directory (or `{out}/...`
    /// for generated images, like the manifest).
    pub source: String,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    /// A check on this image failed (drawn with a red border).
    pub failed: bool,
}

/// Every view, expression image and key map side by side in one PNG.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct ContactSheet {
    pub path: String,
    pub width: u32,
    pub height: u32,
    pub tiles: Vec<Tile>,
}

/// `eval/report.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct EvalReport {
    pub format: String,
    pub name: String,
    /// Every check passed.
    pub passed: bool,
    /// Ids of the failed checks, in report order.
    pub failed: Vec<String>,
    pub checks: Vec<Check>,
    pub contact_sheet: ContactSheet,
}

impl EvalReport {
    pub fn new(name: &str, checks: Vec<Check>, contact_sheet: ContactSheet) -> Self {
        let failed: Vec<String> = checks
            .iter()
            .filter(|c| !c.passed)
            .map(|c| c.id.clone())
            .collect();
        Self {
            format: EVAL_FORMAT.into(),
            name: name.into(),
            passed: failed.is_empty(),
            failed,
            checks,
            contact_sheet,
        }
    }

    pub fn failures(&self) -> impl Iterator<Item = &Check> {
        self.checks.iter().filter(|c| !c.passed)
    }
}

/// An input image and the camera solved for it.
pub struct ImageInput {
    /// Provider id: the view id or `<expression>_<view>`.
    pub image: String,
    pub view: String,
    pub expression: Option<String>,
    pub cam: Cam,
    pub img: Rgb,
}

/// An expression: its posed mesh, the regions it creases and its wrinkle
/// stage statistics.
pub struct ExpressionInput<'a> {
    pub name: String,
    pub regions: Vec<Region>,
    pub mesh: HeadMesh,
    pub stats: &'a Value,
}

/// The baked maps, as written.
pub struct MapsInput<'a> {
    pub res: u32,
    pub albedo: &'a Rgba8,
    pub coverage: &'a Rgba8,
    pub normal: &'a Rgba8,
    pub lip: &'a Rgba8,
    pub albedo_stats: &'a Value,
}

pub struct EvalInput<'a> {
    pub params: &'a EvalParams,
    pub exposure_match: bool,
    /// Index of the exposure reference in `views`.
    pub reference: usize,
    pub neutral: &'a HeadMesh,
    pub frame: &'a FaceFrame,
    /// Occlusion edge depth jump and depth test tolerance, model units.
    pub depth_jump: f64,
    pub depth_bias: f64,
    pub views: Vec<ImageInput>,
    pub expression_images: Vec<ImageInput>,
    pub expressions: Vec<ExpressionInput<'a>>,
    pub maps: MapsInput<'a>,
}

#[derive(Clone, Copy)]
struct Site {
    p: DVec3,
    n: DVec3,
    masks: RegionMasks,
    /// Front of the face.
    face: bool,
    /// Plain skin: forehead, cheeks, nose, chin; no lips, eyes or brows.
    skin: bool,
}

fn classify(frame: &FaceFrame, p: DVec3, n: DVec3) -> Site {
    let masks = frame.masks(p, n);
    let face = frame.local_dir(n).z > 0.3 && frame.local(p).z > -0.5;
    let plain = [
        Region::Forehead,
        Region::CheekLeft,
        Region::CheekRight,
        Region::Chin,
        Region::Nose,
    ]
    .iter()
    .map(|r| masks.get(*r))
    .fold(0.0, f32::max);
    Site {
        p,
        n,
        masks,
        face,
        skin: face && plain > 0.5 && masks.get(Region::Lips) < 0.1,
    }
}

/// Surface sites on the neutral mesh's UV grid, and the texel each sits in.
struct Sites {
    list: Vec<Site>,
    texel: Vec<usize>,
}

fn sites(mesh: &HeadMesh, frame: &FaceFrame) -> Sites {
    let mut list = Vec::new();
    let mut texel = Vec::new();
    uv_surfaces(mesh, SAMPLE_RES, |i, p, n| {
        list.push(classify(frame, p, n));
        texel.push(i);
    });
    Sites { list, texel }
}

/// Where each site sits on another pose of the same mesh (same UVs).
fn posed_points(mesh: &HeadMesh, sites: &Sites) -> Vec<Option<(DVec3, DVec3)>> {
    let mut by_texel = vec![None; (SAMPLE_RES * SAMPLE_RES) as usize];
    uv_surfaces(mesh, SAMPLE_RES, |i, p, n| by_texel[i] = Some((p, n)));
    sites.texel.iter().map(|t| by_texel[*t]).collect()
}

#[derive(Clone, Copy)]
struct Obs {
    c: [f32; 3],
}

impl Obs {
    fn lum(&self) -> f32 {
        luminance(self.c)
    }
    fn clipped(&self) -> bool {
        self.c.iter().any(|v| *v >= 0.99) || self.lum() <= 0.003
    }
}

/// What one camera sees of each site: well inside the silhouette, facing
/// the camera and not occluded.
fn observe(
    points: &[(DVec3, DVec3)],
    cam: &Cam,
    depth: &DepthMap,
    img: &Rgb,
    bias: f64,
    min_cos: f64,
) -> Vec<Option<Obs>> {
    points
        .iter()
        .map(|(p, n)| {
            let q = cam.project(*p)?;
            let i = depth.visible(q, bias)?;
            if depth.edge[i] <= 2.0 || n.dot(cam.to_eye(*p)) <= min_cos {
                return None;
            }
            Some(Obs {
                c: img.sample(q[0], q[1]),
            })
        })
        .collect()
}

fn median(mut v: Vec<f64>) -> Option<f64> {
    if v.is_empty() {
        return None;
    }
    v.sort_by(f64::total_cmp);
    let m = v.len() / 2;
    Some(if v.len() % 2 == 1 {
        v[m]
    } else {
        (v[m - 1] + v[m]) * 0.5
    })
}

/// Solve the 4x4 system `a x = b` (partial pivoting); `None` if singular.
fn solve4(mut a: [[f64; 4]; 4], mut b: [f64; 4]) -> Option<[f64; 4]> {
    for col in 0..4 {
        let piv = (col..4).max_by(|&i, &j| a[i][col].abs().total_cmp(&a[j][col].abs()))?;
        if a[piv][col].abs() < 1e-12 {
            return None;
        }
        a.swap(col, piv);
        b.swap(col, piv);
        for r in col + 1..4 {
            let f = a[r][col] / a[col][col];
            for k in col..4 {
                a[r][k] -= f * a[col][k];
            }
            b[r] -= f * b[col];
        }
    }
    let mut x = [0.0; 4];
    for r in (0..4).rev() {
        let mut s = b[r];
        for k in r + 1..4 {
            s -= a[r][k] * x[k];
        }
        x[r] = s / a[r][r];
    }
    Some(x)
}

/// Least-squares fit of `log2(luminance) = a + b . normal` over the skin a
/// camera sees: `(|b|, share a stop or more below the fit, samples)`.
fn shading(sites: &Sites, seen: &[Option<Obs>]) -> Option<(f64, f64, usize)> {
    let mut rows = Vec::new();
    for (s, o) in sites.list.iter().zip(seen) {
        let Some(o) = o else { continue };
        if !s.skin || o.clipped() {
            continue;
        }
        rows.push((
            [1.0, s.n.x, s.n.y, s.n.z],
            libm::log2(o.lum().max(1e-4) as f64),
        ));
    }
    if rows.len() < 32 {
        return None;
    }
    let mut a = [[0.0; 4]; 4];
    let mut b = [0.0; 4];
    for (x, y) in &rows {
        for i in 0..4 {
            for j in 0..4 {
                a[i][j] += x[i] * x[j];
            }
            b[i] += x[i] * y;
        }
    }
    let f = solve4(a, b)?;
    let grad = (f[1] * f[1] + f[2] * f[2] + f[3] * f[3]).sqrt();
    let dark = rows
        .iter()
        .filter(|(x, y)| {
            let fit = f[0] + f[1] * x[1] + f[2] * x[2] + f[3] * x[3];
            y - fit < -1.0
        })
        .count();
    Some((grad, dark as f64 / rows.len() as f64, rows.len()))
}

/// Mean Laplacian over mean luminance, inside the silhouette and away from
/// occlusion edges.
fn sharpness(img: &Rgb, depth: &DepthMap) -> f64 {
    let (w, h) = (img.w as usize, img.h as usize);
    if depth.w as usize != w || depth.h as usize != h || w < 3 || h < 3 {
        return 0.0;
    }
    let l: Vec<f32> = img.px.iter().map(|c| luminance(*c)).collect();
    let (mut lap, mut sum) = (0.0f64, 0.0f64);
    for y in 1..h - 1 {
        for x in 1..w - 1 {
            let i = y * w + x;
            if !depth.depth[i].is_finite() || depth.edge[i] <= 4.0 {
                continue;
            }
            let d = 4.0 * l[i] - l[i - 1] - l[i + 1] - l[i - w] - l[i + w];
            lap += d.abs() as f64;
            sum += l[i] as f64;
        }
    }
    if sum > 0.0 {
        lap / sum
    } else {
        0.0
    }
}

/// `sqrt(projected pixel area / texel area)` over the front-facing,
/// visible triangles of the face.
fn pixels_per_texel(
    mesh: &HeadMesh,
    frame: &FaceFrame,
    cam: &Cam,
    depth: &DepthMap,
    res: u32,
    bias: f64,
) -> f64 {
    let (mut px, mut tex) = (0.0f64, 0.0f64);
    let r2 = (res as f64) * (res as f64);
    for t in &mesh.tris {
        let [a, b, c] = t.map(|i| i as usize);
        let p = (mesh.positions[a] + mesh.positions[b] + mesh.positions[c]) / 3.0;
        let n = (mesh.normals[a] + mesh.normals[b] + mesh.normals[c]).normalize_or_zero();
        if frame.local_dir(n).z <= 0.3 || frame.local(p).z <= -0.5 {
            continue;
        }
        if n.dot(cam.to_eye(p)) <= 0.5 {
            continue;
        }
        let Some(q) = cam.project(p) else { continue };
        if depth.visible(q, bias).is_none() {
            continue;
        }
        let [Some(qa), Some(qb), Some(qc)] = [a, b, c].map(|i| cam.project(mesh.positions[i]))
        else {
            continue;
        };
        let area = |u: [f64; 2], v: [f64; 2], w: [f64; 2]| {
            ((v[0] - u[0]) * (w[1] - u[1]) - (w[0] - u[0]) * (v[1] - u[1])).abs() * 0.5
        };
        px += area([qa[0], qa[1]], [qb[0], qb[1]], [qc[0], qc[1]]);
        tex += area(mesh.uvs[a], mesh.uvs[b], mesh.uvs[c]) * r2;
    }
    if tex > 0.0 {
        (px / tex).sqrt()
    } else {
        0.0
    }
}

struct Builder<'a> {
    checks: Vec<Check>,
    params: &'a EvalParams,
}

impl Builder<'_> {
    #[allow(clippy::too_many_arguments)]
    fn push(
        &mut self,
        kind: CheckKind,
        subject: &str,
        stage: &str,
        img: Option<&ImageInput>,
        expression: Option<&str>,
        value: Option<f64>,
        threshold: f64,
        bound: Bound,
        params: &[&str],
        message: String,
    ) {
        let skipped = value.is_none();
        let value = match value {
            Some(v) if v.is_finite() => v,
            Some(_) => f64::MAX,
            None => 0.0,
        };
        let passed = skipped
            || match bound {
                Bound::AtLeast => value >= threshold,
                Bound::AtMost => value <= threshold,
            };
        self.checks.push(Check {
            id: format!("{}:{subject}", kind.name()),
            check: kind,
            stage: stage.into(),
            view_id: img.map(|i| i.view.clone()),
            expression: img
                .and_then(|i| i.expression.clone())
                .or(expression.map(str::to_string)),
            image: img.map(|i| i.image.clone()),
            value,
            threshold,
            bound,
            passed,
            skipped,
            params: params.iter().map(|s| s.to_string()).collect(),
            message,
        });
    }
}

fn pct(v: f64) -> String {
    format!("{:.1}%", v * 100.0)
}

/// Run every check.
pub fn evaluate(inp: &EvalInput) -> Vec<Check> {
    let p = inp.params;
    let mut out = Builder {
        checks: Vec::new(),
        params: p,
    };
    let sites = sites(inp.neutral, inp.frame);
    let neutral_points: Vec<(DVec3, DVec3)> = sites.list.iter().map(|s| (s.p, s.n)).collect();

    // Neutral views.
    let mut seen = Vec::new();
    let mut sharp = Vec::new();
    for v in &inp.views {
        let depth = DepthMap::render(inp.neutral, &v.cam, inp.depth_jump);
        seen.push(observe(
            &neutral_points,
            &v.cam,
            &depth,
            &v.img,
            inp.depth_bias,
            0.3,
        ));
        sharp.push((sharpness(&v.img, &depth), depth));
    }
    let median_sharp = median(sharp.iter().map(|s| s.0).collect()).unwrap_or(0.0);
    let tol = if inp.exposure_match {
        p.matched_tolerance
    } else {
        1.0
    };
    let match_params: &[&str] = if inp.exposure_match {
        &[]
    } else {
        &["bake.exposure_match"]
    };
    let reference = inp.views.get(inp.reference).map(|v| v.view.clone());
    for (vi, v) in inp.views.iter().enumerate() {
        image_checks(
            &mut out,
            &sites,
            v,
            &seen[vi],
            sharp[vi].0,
            median_sharp,
            "the median view",
        );
        if vi != inp.reference {
            if let Some(r) = &reference {
                exposure_checks(
                    &mut out,
                    &sites,
                    v,
                    &seen[vi],
                    &seen[inp.reference],
                    r,
                    tol,
                    match_params,
                );
            }
        }
        let ppt = pixels_per_texel(
            inp.neutral,
            inp.frame,
            &v.cam,
            &sharp[vi].1,
            inp.maps.res,
            inp.depth_bias,
        );
        out.push(
            CheckKind::Resolution,
            &v.image,
            "views",
            Some(v),
            None,
            Some(ppt),
            p.min_pixels_per_texel,
            Bound::AtLeast,
            &[],
            format!(
                "{ppt:.2} image pixels per texel across the face at {} texels",
                inp.maps.res
            ),
        );
    }

    // Expression images.
    for x in &inp.expression_images {
        let Some(e) = inp
            .expressions
            .iter()
            .find(|e| Some(&e.name) == x.expression.as_ref())
        else {
            continue;
        };
        let posed = posed_points(&e.mesh, &sites);
        let depth = DepthMap::render(&e.mesh, &x.cam, inp.depth_jump);
        let pts: Vec<(DVec3, DVec3)> = posed
            .iter()
            .zip(&neutral_points)
            .map(|(q, n)| q.unwrap_or(*n))
            .collect();
        let mut xs = observe(&pts, &x.cam, &depth, &x.img, inp.depth_bias, 0.3);
        for (o, q) in xs.iter_mut().zip(&posed) {
            if q.is_none() {
                *o = None;
            }
        }
        let vi = inp.views.iter().position(|v| v.view == x.view);
        let (ref_sharp, what) = match vi {
            Some(i) => (sharp[i].0, "its neutral view"),
            None => (median_sharp, "the median view"),
        };
        image_checks(
            &mut out,
            &sites,
            x,
            &xs,
            sharpness(&x.img, &depth),
            ref_sharp,
            what,
        );
        let Some(vi) = vi else { continue };
        let ns = &seen[vi];
        let neutral_clipped = out.checks.iter().any(|c| {
            c.check == CheckKind::Clipping && !c.passed && c.image.as_deref() == Some(&x.view)
        });
        let weight = |s: &Site| {
            e.regions
                .iter()
                .map(|r| s.masks.get(*r))
                .fold(0.0, f32::max)
        };
        let mut ratios = Vec::new();
        for ((s, a), b) in sites.list.iter().zip(ns).zip(&xs) {
            let (Some(a), Some(b)) = (a, b) else { continue };
            if s.face && weight(s) < 0.05 && !a.clipped() && !b.clipped() && b.lum() > 0.01 {
                ratios.push((a.lum() / b.lum()) as f64);
            }
        }
        let gain = if ratios.len() >= 32 {
            median(ratios).unwrap_or(1.0)
        } else {
            1.0
        };
        let (mut sum, mut count) = (0.0f64, 0usize);
        for ((s, a), b) in sites.list.iter().zip(ns).zip(&xs) {
            let (Some(a), Some(b)) = (a, b) else { continue };
            if weight(s) > 0.5 && !a.clipped() && !b.clipped() {
                let ln = a.lum() as f64;
                sum += (gain * b.lum() as f64 - ln).abs() / ln.max(0.02);
                count += 1;
            }
        }
        let (delta, msg) = if neutral_clipped {
            (
                None,
                format!("not measured: the neutral view {} is clipped", x.view),
            )
        } else if count == 0 {
            (
                Some(0.0),
                format!(
                    "{} and {} share no samples in the expression's regions",
                    x.image, x.view
                ),
            )
        } else {
            let delta = sum / count as f64;
            (
                Some(delta),
                format!(
                    "luminance changes {} on average in the regions {} moves ({count} samples)",
                    pct(delta),
                    e.name
                ),
            )
        };
        out.push(
            CheckKind::ExpressionDelta,
            &x.image,
            "views",
            Some(x),
            None,
            delta,
            p.min_expression_delta,
            Bound::AtLeast,
            &[],
            msg,
        );
    }

    bake_checks(&mut out, inp);
    out.checks
}

fn image_checks(
    out: &mut Builder,
    sites: &Sites,
    img: &ImageInput,
    seen: &[Option<Obs>],
    sharp: f64,
    ref_sharp: f64,
    against: &str,
) {
    let p = out.params;
    let (mut skin, mut clipped) = (0usize, 0usize);
    for (s, o) in sites.list.iter().zip(seen) {
        if let (true, Some(o)) = (s.skin, o) {
            skin += 1;
            clipped += o.clipped() as usize;
        }
    }
    let frac = (skin > 0).then(|| clipped as f64 / skin as f64);
    out.push(
        CheckKind::Clipping,
        &img.image,
        "views",
        Some(img),
        None,
        frac,
        p.max_clipped,
        Bound::AtMost,
        &[],
        if skin == 0 {
            "no plain skin visible; nothing to measure".into()
        } else {
            format!(
                "{} of {skin} visible skin samples are clipped or crushed",
                pct(frac.unwrap_or(0.0))
            )
        },
    );
    let (grad, dark, msg) = match shading(sites, seen) {
        Some((g, d, n)) => (
            Some(g),
            Some(d),
            format!(
                "{g:.2} stops per unit normal, {} of {n} skin samples in shadow",
                pct(d)
            ),
        ),
        None => (
            None,
            None,
            "not measured: too little unclipped skin to fit the shading".into(),
        ),
    };
    out.push(
        CheckKind::Shading,
        &img.image,
        "views",
        Some(img),
        None,
        grad,
        p.max_shading_stops,
        Bound::AtMost,
        &[],
        msg.clone(),
    );
    out.push(
        CheckKind::Shadows,
        &img.image,
        "views",
        Some(img),
        None,
        dark,
        p.max_shadowed,
        Bound::AtMost,
        &[],
        msg,
    );
    let rel = if ref_sharp > 0.0 {
        sharp / ref_sharp
    } else {
        1.0
    };
    out.push(
        CheckKind::Sharpness,
        &img.image,
        "views",
        Some(img),
        None,
        Some(rel),
        p.min_relative_sharpness,
        Bound::AtLeast,
        &[],
        format!("{:.0}% as sharp as {against}", rel * 100.0),
    );
}

#[allow(clippy::too_many_arguments)]
fn exposure_checks(
    out: &mut Builder,
    sites: &Sites,
    v: &ImageInput,
    seen: &[Option<Obs>],
    reference: &[Option<Obs>],
    reference_id: &str,
    tol: f64,
    params: &[&str],
) {
    let p = out.params;
    let (mut ev, mut rg, mut bg) = (Vec::new(), Vec::new(), Vec::new());
    for ((s, a), b) in sites.list.iter().zip(seen).zip(reference) {
        let (Some(a), Some(b)) = (a, b) else { continue };
        if !s.skin || a.clipped() || b.clipped() {
            continue;
        }
        let ratio = |x: f32, y: f32| libm::log2((x.max(1e-4) / y.max(1e-4)) as f64);
        ev.push(ratio(a.lum(), b.lum()));
        rg.push(ratio(a.c[0] / a.c[1].max(1e-4), b.c[0] / b.c[1].max(1e-4)));
        bg.push(ratio(a.c[2] / a.c[1].max(1e-4), b.c[2] / b.c[1].max(1e-4)));
    }
    let n = ev.len();
    let enough = n >= 64;
    let stops = median(ev).unwrap_or(0.0);
    let (r, b) = (median(rg).unwrap_or(0.0), median(bg).unwrap_or(0.0));
    let few = format!("not measured: only {n} unclipped skin samples shared with {reference_id}");
    out.push(
        CheckKind::Exposure,
        &v.image,
        "views",
        Some(v),
        None,
        enough.then_some(stops.abs()),
        p.max_exposure_stops * tol,
        Bound::AtMost,
        params,
        if enough {
            format!(
                "{} {:.2} stops against {reference_id} over {n} shared skin samples",
                if stops >= 0.0 {
                    "brighter by"
                } else {
                    "darker by"
                },
                stops.abs()
            )
        } else {
            few.clone()
        },
    );
    let wb = r.abs().max(b.abs());
    out.push(
        CheckKind::WhiteBalance,
        &v.image,
        "views",
        Some(v),
        None,
        enough.then_some(wb),
        p.max_white_balance_stops * tol,
        Bound::AtMost,
        params,
        if enough {
            format!("red/green {r:+.2} and blue/green {b:+.2} stops against {reference_id}")
        } else {
            few
        },
    );
}

fn bake_checks(out: &mut Builder, inp: &EvalInput) {
    let p = out.params;
    let m = &inp.maps;
    let res = m.res as usize;
    let n = res * res;
    let px = |img: &Rgba8, i: usize| -> [u8; 4] {
        let d = &img.data[i * 4..i * 4 + 4];
        [d[0], d[1], d[2], d[3]]
    };
    let sized = |img: &Rgba8| img.width as usize == res && img.height as usize == res;
    if ![m.albedo, m.coverage, m.normal, m.lip]
        .iter()
        .all(|i| sized(i))
    {
        out.push(
            CheckKind::Holes,
            "albedo",
            "albedo",
            None,
            None,
            Some(f64::MAX),
            p.max_holes as f64,
            Bound::AtMost,
            &[],
            format!("a baked map is not {res}x{res}"),
        );
        return;
    }
    let in_uv: Vec<bool> = (0..n).map(|i| px(m.coverage, i)[0] > 127).collect();
    let seen: Vec<bool> = (0..n).map(|i| px(m.coverage, i)[1] > 0).collect();
    let label: Vec<u8> = (0..n).map(|i| px(m.coverage, i)[2]).collect();

    let uv = in_uv.iter().filter(|b| **b).count();
    let covered = (0..n).filter(|i| in_uv[*i] && seen[*i]).count();
    let total = if uv > 0 {
        covered as f64 / uv as f64
    } else {
        0.0
    };

    // Face coverage, pore energy and lip overlap on a grid of at most
    // GRID x GRID texels.
    let step = (m.res / GRID).max(1) as usize;
    let mut face = (0usize, 0usize);
    let mut pores = (0.0f64, 0usize);
    let mut lips = (0usize, 0usize);
    let tilt = |i: usize| {
        let c = px(m.normal, i);
        [c[0] as f64 / 127.5 - 1.0, c[1] as f64 / 127.5 - 1.0]
    };
    uv_surfaces(inp.neutral, m.res, |i, pos, nrm| {
        let (x, y) = (i % res, i / res);
        if x % step != 0 || y % step != 0 {
            return;
        }
        let s = classify(inp.frame, pos, nrm);
        if !s.face {
            return;
        }
        face.0 += 1;
        face.1 += seen[i] as usize;
        let lip = px(m.lip, i)[0] > 127;
        let prior = s.masks.get(Region::Lips) > 0.5;
        lips.0 += (lip && prior) as usize;
        lips.1 += (lip || prior) as usize;
        if s.skin && seen[i] && x > 0 && y > 0 && x + 1 < res && y + 1 < res {
            let nb = [i - 1, i + 1, i - res, i + res];
            if nb.iter().all(|j| in_uv[*j] && seen[*j]) {
                let c = tilt(i);
                let mut avg = [0.0; 2];
                for j in nb {
                    let t = tilt(j);
                    avg[0] += t[0] * 0.25;
                    avg[1] += t[1] * 0.25;
                }
                let (dx, dy) = (c[0] - avg[0], c[1] - avg[1]);
                pores.0 += dx * dx + dy * dy;
                pores.1 += 1;
            }
        }
    });
    let face_cov = if face.0 > 0 {
        face.1 as f64 / face.0 as f64
    } else {
        0.0
    };
    out.push(
        CheckKind::FaceCoverage,
        "albedo",
        "albedo",
        None,
        None,
        Some(face_cov),
        p.min_face_coverage,
        Bound::AtLeast,
        &[],
        format!(
            "{} of the front of the face is seen by some view; add views where coverage.png is black",
            pct(face_cov)
        ),
    );
    out.push(
        CheckKind::Coverage,
        "albedo",
        "albedo",
        None,
        None,
        Some(total),
        p.min_coverage,
        Bound::AtLeast,
        &[],
        format!("{} of the UV layout is seen by some view", pct(total)),
    );

    let black = (0..n)
        .filter(|i| in_uv[*i] && px(m.albedo, *i)[..3].iter().all(|v| *v <= 1))
        .count();
    let nulls = count_nulls(m.albedo_stats);
    out.push(
        CheckKind::Holes,
        "albedo",
        "albedo",
        None,
        None,
        Some((black + nulls) as f64),
        p.max_holes as f64,
        Bound::AtMost,
        &[],
        format!("{black} black texels inside the UV layout, {nulls} non-finite bake statistics"),
    );

    // Seams: luminance steps between neighbours from different best views
    // against steps between neighbours from the same view.
    let luma: Vec<f32> = (0..n)
        .map(|i| {
            let c = px(m.albedo, i);
            (0.2126 * c[0] as f32 + 0.7152 * c[1] as f32 + 0.0722 * c[2] as f32) / 255.0
        })
        .collect();
    let ok = |i: usize| in_uv[i] && seen[i] && label[i] != u8::MAX;
    let (mut seam, mut inner) = ((0.0f64, 0usize), (0.0f64, 0usize));
    for y in 0..res {
        for x in 0..res {
            let i = y * res + x;
            if !ok(i) {
                continue;
            }
            let mut pair = |j: usize| {
                if !ok(j) {
                    return;
                }
                let d = (luma[i] - luma[j]).abs() as f64;
                let b = if label[i] == label[j] {
                    &mut inner
                } else {
                    &mut seam
                };
                b.0 += d;
                b.1 += 1;
            };
            if x + 1 < res {
                pair(i + 1);
            }
            if y + 1 < res {
                pair(i + res);
            }
        }
    }
    let (ratio, msg) = if seam.1 >= 16 && inner.1 > 0 {
        let s = seam.0 / seam.1 as f64;
        let i = (inner.0 / inner.1 as f64).max(1e-4);
        (
            Some(s / i),
            format!(
                "mean luminance step {s:.4} across {} view-boundary texel pairs against {i:.4} inside views",
                seam.1
            ),
        )
    } else {
        (
            None,
            "not measured: fewer than 16 view-boundary texel pairs".into(),
        )
    };
    out.push(
        CheckKind::SeamEnergy,
        "albedo",
        "albedo",
        None,
        None,
        ratio,
        p.max_seam_ratio,
        Bound::AtMost,
        &[
            "bake.exposure_match",
            "bake.blend",
            "bake.poisson_iterations",
            "bake.feather",
        ],
        msg,
    );

    let energy = if pores.1 > 0 {
        (pores.0 / pores.1 as f64).sqrt()
    } else {
        0.0
    };
    out.push(
        CheckKind::PoreEnergy,
        "normal_detail",
        "maps",
        None,
        None,
        Some(energy),
        p.min_pore_energy,
        Bound::AtLeast,
        &[
            "maps.normal_strength",
            "maps.pore_strength",
            "maps.detail_strength",
        ],
        format!(
            "high-passed normal tilt RMS {energy:.4} over {} skin texels",
            pores.1
        ),
    );
    let iou = if lips.1 > 0 {
        lips.0 as f64 / lips.1 as f64
    } else {
        0.0
    };
    out.push(
        CheckKind::LipMask,
        "lip_mask",
        "maps",
        None,
        None,
        Some(iou),
        p.min_lip_overlap,
        Bound::AtLeast,
        &[],
        format!(
            "the lip mask overlaps the landmark lip prior by {} (intersection over union); check mouth_left and mouth_right",
            pct(iou)
        ),
    );

    for e in &inp.expressions {
        let get = |k: &str| e.stats.get(k).and_then(Value::as_f64).unwrap_or(0.0);
        let (inside, outside) = (get("inside_relief_delta"), get("outside_relief_delta"));
        let snr = if inside > 0.0 {
            inside / outside.max(1e-6)
        } else {
            0.0
        };
        out.push(
            CheckKind::WrinkleSnr,
            &e.name,
            &format!("wrinkle:{}", e.name),
            None,
            Some(&e.name),
            Some(snr),
            p.min_wrinkle_snr,
            Bound::AtLeast,
            &[],
            format!(
                "relief change {inside:.4} inside the regions against {outside:.4} outside; a low ratio means the expression images don't line up with their neutral views"
            ),
        );
    }
}

fn count_nulls(v: &Value) -> usize {
    match v {
        Value::Null => 1,
        Value::Array(a) => a.iter().map(count_nulls).sum(),
        Value::Object(o) => o.values().map(count_nulls).sum(),
        _ => 0,
    }
}

/// An image to show on the contact sheet.
pub struct TileSource<'a> {
    pub label: String,
    pub source: String,
    pub img: &'a Rgba8,
    pub failed: bool,
}

const TILE: u32 = 192;
const GAP: u32 = 4;
const COLUMNS: u32 = 6;

/// Lay the tiles out in rows of six, each scaled to fit 192 pixels with an
/// area filter; failed images get a red border. Returns RGB8 pixels.
pub fn contact_sheet(tiles: &[TileSource], path: &str) -> (Vec<u8>, ContactSheet) {
    let cols = COLUMNS.min(tiles.len().max(1) as u32);
    let rows = (tiles.len() as u32).div_ceil(COLUMNS).max(1);
    let (w, h) = (cols * (TILE + GAP) + GAP, rows * (TILE + GAP) + GAP);
    let mut out = vec![24u8; (w * h * 3) as usize];
    let mut placed = Vec::new();
    for (k, t) in tiles.iter().enumerate() {
        let (cx, cy) = (k as u32 % COLUMNS, k as u32 / COLUMNS);
        let (sw, sh) = (t.img.width.max(1), t.img.height.max(1));
        let s = TILE as f64 / sw.max(sh) as f64;
        let tw = ((sw as f64 * s).round() as u32).clamp(1, TILE);
        let th = ((sh as f64 * s).round() as u32).clamp(1, TILE);
        let ox = GAP + cx * (TILE + GAP) + (TILE - tw) / 2;
        let oy = GAP + cy * (TILE + GAP) + (TILE - th) / 2;
        for y in 0..th {
            let y0 = (y as u64 * sh as u64 / th as u64) as u32;
            let y1 = (((y + 1) as u64 * sh as u64).div_ceil(th as u64) as u32).max(y0 + 1);
            for x in 0..tw {
                let x0 = (x as u64 * sw as u64 / tw as u64) as u32;
                let x1 = (((x + 1) as u64 * sw as u64).div_ceil(tw as u64) as u32).max(x0 + 1);
                let mut acc = [0u64; 3];
                for yy in y0..y1.min(sh) {
                    for xx in x0..x1.min(sw) {
                        let i = ((yy * sw + xx) * 4) as usize;
                        for c in 0..3 {
                            acc[c] += t.img.data[i + c] as u64;
                        }
                    }
                }
                let count = ((y1.min(sh) - y0) * (x1.min(sw) - x0)).max(1) as u64;
                let o = (((oy + y) * w + ox + x) * 3) as usize;
                for c in 0..3 {
                    out[o + c] = ((acc[c] + count / 2) / count) as u8;
                }
            }
        }
        if t.failed {
            let (bx, by) = (GAP + cx * (TILE + GAP), GAP + cy * (TILE + GAP));
            for y in by..by + TILE {
                for x in bx..bx + TILE {
                    let edge = x < bx + 3 || y < by + 3 || x >= bx + TILE - 3 || y >= by + TILE - 3;
                    if edge {
                        let o = ((y * w + x) * 3) as usize;
                        out[o..o + 3].copy_from_slice(&[220, 40, 40]);
                    }
                }
            }
        }
        placed.push(Tile {
            label: t.label.clone(),
            source: t.source.clone(),
            x: ox,
            y: oy,
            width: tw,
            height: th,
            failed: t.failed,
        });
    }
    (
        out,
        ContactSheet {
            path: path.into(),
            width: w,
            height: h,
            tiles: placed,
        },
    )
}

/// A linear image as 8-bit sRGB RGBA, for the contact sheet.
pub fn rgba8(img: &Rgb) -> Rgba8 {
    let mut data = Vec::with_capacity(img.px.len() * 4);
    for c in &img.px {
        data.extend_from_slice(&[to_srgb8(c[0]), to_srgb8(c[1]), to_srgb8(c[2]), 255]);
    }
    Rgba8 {
        width: img.w,
        height: img.h,
        data,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solve4_recovers_a_plane() {
        let truth = [0.5, -1.0, 2.0, 0.25];
        let mut a = [[0.0; 4]; 4];
        let mut b = [0.0; 4];
        for k in 0..20 {
            let x = [
                1.0,
                (k as f64 * 0.37).sin(),
                (k as f64 * 0.71).cos(),
                k as f64 * 0.05,
            ];
            let y: f64 = (0..4).map(|i| truth[i] * x[i]).sum();
            for i in 0..4 {
                for j in 0..4 {
                    a[i][j] += x[i] * x[j];
                }
                b[i] += x[i] * y;
            }
        }
        let f = solve4(a, b).unwrap();
        for i in 0..4 {
            assert!((f[i] - truth[i]).abs() < 1e-9, "{f:?}");
        }
    }

    #[test]
    fn median_of_even_and_odd() {
        assert_eq!(median(vec![3.0, 1.0, 2.0]), Some(2.0));
        assert_eq!(median(vec![4.0, 1.0, 2.0, 3.0]), Some(2.5));
        assert_eq!(median(vec![]), None);
    }

    #[test]
    fn contact_sheet_marks_failed_tiles() {
        let img = Rgba8 {
            width: 4,
            height: 2,
            data: vec![200; 4 * 2 * 4],
        };
        let tiles = [
            TileSource {
                label: "a".into(),
                source: "a.png".into(),
                img: &img,
                failed: false,
            },
            TileSource {
                label: "b".into(),
                source: "b.png".into(),
                img: &img,
                failed: true,
            },
        ];
        let (px, sheet) = contact_sheet(&tiles, "eval/contact_sheet.png");
        assert_eq!(sheet.tiles.len(), 2);
        assert_eq!((sheet.tiles[0].width, sheet.tiles[0].height), (192, 96));
        let at = |x: u32, y: u32| {
            let o = ((y * sheet.width + x) * 3) as usize;
            [px[o], px[o + 1], px[o + 2]]
        };
        let (t0, t1) = (&sheet.tiles[0], &sheet.tiles[1]);
        assert_eq!(at(t0.x + 10, t0.y + 10), [200, 200, 200]);
        assert_eq!(at(GAP + TILE + GAP, GAP), [220, 40, 40]);
        assert_eq!(at(t1.x + 10, t1.y + 10), [200, 200, 200]);
    }
}
