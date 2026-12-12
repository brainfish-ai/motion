//! The stage runner: resolve images, copy the mesh, solve cameras, bake the
//! albedo, derive the skin maps, extract each expression's wrinkles and
//! write the pack. Every stage reads its inputs from disk (never from an
//! earlier stage's memory), so a cached stage and a fresh one feed the
//! next stage the same bytes.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use glam::DVec3;
use motion_sdk_spec::{Issue, Severity};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::bake::{bake, BakeConfig, View};
use crate::camera::{fit, Cam, CameraPose, Orbit};
use crate::eval::{self, EvalReport, ExpressionInput, ImageInput, MapsInput, TileSource};
use crate::image::{self, Channels, Rgb, Rgba8};
use crate::manifest::{hash_file, hash_json, stage_key, tidy, FileHash, Input, Manifest, Stage};
use crate::mesh::{resolve_landmarks, LandmarkSource, LoadedHead};
use crate::pack::{
    self, Cameras, ColorSpace, Driver, ExpressionCamera, FitStats, HeadPack, PackFile,
    PackLandmark, PackMap, PackMaps, PackWrinkle, ViewCamera,
};
use crate::provider::{self, expression_role, slash, view_role, Adjustment};
use crate::recipe::{self, BlendMode, Recipe};
use crate::regions::{FaceFrame, Region};
use crate::{arkit, io_err, maps, sha256_hex, wrinkle, Error};

/// How to run.
#[derive(Debug, Clone, Default)]
pub struct RunOptions {
    /// Output directory (default: the recipe's `output.dir`, relative to
    /// the recipe).
    pub out_dir: Option<PathBuf>,
    /// Ignore the previous manifest and run every stage.
    pub force: bool,
    /// Run the generator again even for cached images.
    pub regenerate: bool,
    /// Per image id (view id or `<expression>_<view>`): ask the generator
    /// again with a changed prompt. Only those images regenerate.
    pub adjustments: BTreeMap<String, Adjustment>,
}

/// A recipe's text and where it came from.
#[derive(Debug, Clone)]
pub struct Source {
    pub text: String,
    /// The recipe's path in the manifest.
    pub file: String,
    /// Relative paths in the recipe resolve against this directory.
    pub dir: PathBuf,
}

impl Source {
    pub fn read(path: &Path) -> Result<Self, Error> {
        let text = std::fs::read_to_string(path).map_err(|e| io_err(path, e))?;
        let dir = match path.parent() {
            Some(p) if !p.as_os_str().is_empty() => p.to_path_buf(),
            _ => PathBuf::from("."),
        };
        Ok(Self {
            text,
            file: path
                .file_name()
                .map(|f| f.to_string_lossy().into_owned())
                .unwrap_or_default(),
            dir,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum StageStatus {
    Ran,
    Cached,
}

/// What a run did.
#[derive(Debug, Clone)]
pub struct RunReport {
    pub out_dir: PathBuf,
    pub manifest: Manifest,
    pub stages: Vec<(String, StageStatus)>,
    /// Recipe warnings (errors stop the run).
    pub warnings: Vec<Issue>,
    /// The quality checks (`eval/report.json`).
    pub eval: EvalReport,
}

struct Runner {
    out: PathBuf,
    prev: Option<Manifest>,
    stages: Vec<Stage>,
    statuses: Vec<(String, StageStatus)>,
}

impl Runner {
    /// Run `f` unless the previous manifest has this stage with the same
    /// key and its outputs are intact. `f` writes `outputs` (relative to
    /// the output directory) and returns the stage's stats.
    fn stage(
        &mut self,
        name: &str,
        config: &impl Serialize,
        inputs: Vec<String>,
        outputs: Vec<String>,
        f: impl FnOnce(&Path) -> Result<Value, Error>,
    ) -> Result<Stage, Error> {
        let config_sha256 = hash_json(config);
        let key = stage_key(name, &config_sha256, &inputs);
        let cached = self
            .prev
            .as_ref()
            .and_then(|m| m.stage(name))
            .filter(|s| s.key == key && s.outputs.len() == outputs.len())
            .filter(|s| {
                s.outputs.iter().zip(&outputs).all(|(o, rel)| {
                    o.path == *rel && hash_file(&self.out.join(rel), rel).is_ok_and(|h| h == *o)
                })
            })
            .cloned();
        let stage = match cached {
            Some(s) => {
                self.statuses.push((name.to_string(), StageStatus::Cached));
                s
            }
            None => {
                let stats = tidy(f(&self.out)?);
                let outs = outputs
                    .iter()
                    .map(|rel| hash_file(&self.out.join(rel), rel))
                    .collect::<Result<Vec<_>, _>>()?;
                self.statuses.push((name.to_string(), StageStatus::Ran));
                Stage {
                    name: name.to_string(),
                    key,
                    config_sha256,
                    inputs,
                    outputs: outs,
                    stats,
                }
            }
        };
        self.stages.push(stage.clone());
        Ok(stage)
    }
}

/// The head, loaded once on first use.
struct Head<'a> {
    path: &'a Path,
    mesh: Option<&'a str>,
    loaded: Option<LoadedHead>,
}

impl Head<'_> {
    fn get(&mut self) -> Result<&LoadedHead, Error> {
        if self.loaded.is_none() {
            self.loaded = Some(LoadedHead::load(self.path, self.mesh)?);
        }
        Ok(self.loaded.as_ref().expect("loaded"))
    }
}

fn write_text(path: &Path, text: &str) -> Result<(), Error> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| io_err(dir, e))?;
    }
    std::fs::write(path, text).map_err(|e| io_err(path, e))
}

fn read_cameras(path: &Path) -> Result<Cameras, Error> {
    let text = std::fs::read_to_string(path).map_err(|e| io_err(path, e))?;
    serde_json::from_str(&text).map_err(|e| Error::Input(format!("{}: {e}", path.display())))
}

fn image_size(path: &Path) -> Result<(u32, u32), Error> {
    let img = image::load(path)?;
    Ok((img.width, img.height))
}

fn output_sha(stage: &Stage, rel: &str) -> String {
    stage
        .outputs
        .iter()
        .find(|o| o.path == rel)
        .map(|o| o.sha256.clone())
        .unwrap_or_default()
}

fn bake_config(recipe: &Recipe, iod: f64) -> BakeConfig {
    let b = &recipe.bake;
    BakeConfig {
        falloff_power: b.falloff_power,
        feather: b.feather,
        depth_bias: b.depth_bias * iod,
        poisson_iterations: match b.blend {
            BlendMode::Poisson => b.poisson_iterations,
            BlendMode::Feather => 0,
        },
        poisson_screen: b.poisson_screen,
        exposure_match: b.exposure_match,
        reference: recipe.reference_view(),
    }
}

/// Depth jumps over this many inter-ocular distances are occlusion edges.
const DEPTH_JUMP: f64 = 0.15;

/// The regions an expression's wrinkle maps keep.
pub fn expression_regions(e: &recipe::ExpressionSpec) -> Vec<Region> {
    if let Some(r) = &e.regions {
        let mut r = r.clone();
        r.sort();
        r.dedup();
        return r;
    }
    let mut out: Vec<Region> = e
        .weights
        .iter()
        .filter(|(_, w)| **w > 0.0)
        .flat_map(|(k, _)| arkit::regions(k))
        .collect();
    out.sort();
    out.dedup();
    out
}

/// Run a recipe.
pub fn run(recipe_path: &Path, opts: &RunOptions) -> Result<RunReport, Error> {
    run_source(&Source::read(recipe_path)?, opts)
}

/// Run a recipe held in memory.
pub fn run_source(src: &Source, opts: &RunOptions) -> Result<RunReport, Error> {
    let text = &src.text;
    let recipe = recipe::parse(text).map_err(Error::Recipe)?;
    let issues = recipe.check();
    let (errors, warnings): (Vec<Issue>, Vec<Issue>) = issues
        .into_iter()
        .partition(|i| i.severity == Severity::Error);
    if !errors.is_empty() {
        return Err(Error::Recipe(errors));
    }
    let recipe_dir = src.dir.clone();
    let out_dir = opts
        .out_dir
        .clone()
        .unwrap_or_else(|| recipe_dir.join(&recipe.output.dir));
    std::fs::create_dir_all(&out_dir).map_err(|e| io_err(&out_dir, e))?;
    let manifest_path = out_dir.join("manifest.json");
    let prev = if opts.force {
        None
    } else {
        Manifest::read(&manifest_path).ok()
    };
    let recipe_hash = FileHash {
        path: src.file.clone(),
        sha256: sha256_hex(text.as_bytes()),
        bytes: text.len() as u64,
    };

    let images = provider::resolve(
        &recipe,
        &recipe_dir,
        &out_dir,
        prev.as_ref(),
        opts.regenerate,
        &opts.adjustments,
    )?;
    let mesh_path = recipe_dir.join(&recipe.mesh.src);
    let mesh_rel = slash(Path::new(&recipe.mesh.src));
    let mesh_hash = hash_file(&mesh_path, &mesh_rel).map_err(|e| match e {
        Error::Io { path, message } => {
            Error::Input(format!("can't read the head mesh {path}: {message}"))
        }
        other => other,
    })?;
    let mut inputs = vec![Input {
        role: "mesh".into(),
        path: mesh_hash.path.clone(),
        sha256: mesh_hash.sha256.clone(),
        bytes: mesh_hash.bytes,
    }];
    inputs.extend(images.inputs.iter().cloned());
    let image_sha = |role: &str| {
        images
            .get(role)
            .map(|r| r.sha256.clone())
            .unwrap_or_default()
    };
    let image_path = |role: &str| -> Result<PathBuf, Error> {
        images
            .get(role)
            .map(|r| r.path.clone())
            .ok_or_else(|| Error::Input(format!("no image for {role}")))
    };
    let input_path = |role: &str| {
        images
            .inputs
            .iter()
            .find(|i| i.role == role)
            .map(|i| i.path.clone())
            .unwrap_or_default()
    };

    let mut runner = Runner {
        out: out_dir.clone(),
        prev,
        stages: images.stages.clone(),
        statuses: images
            .statuses
            .iter()
            .map(|(n, c)| {
                (
                    n.clone(),
                    if *c {
                        StageStatus::Cached
                    } else {
                        StageStatus::Ran
                    },
                )
            })
            .collect(),
    };
    let mut head = Head {
        path: &mesh_path,
        mesh: recipe.mesh.mesh.as_deref(),
        loaded: None,
    };
    let name = recipe.name.clone();
    let res = recipe.resolution.0;

    // Mesh: copied into the pack under the pack's name.
    let ext = if std::fs::read(&mesh_path)
        .map(|b| b.starts_with(b"glTF"))
        .unwrap_or(false)
    {
        "glb"
    } else {
        "gltf"
    };
    let mesh_out = format!("{name}.{ext}");
    let mesh_stage = runner.stage(
        "mesh",
        &json!({ "mesh": recipe.mesh.mesh }),
        vec![mesh_hash.sha256.clone()],
        vec![mesh_out.clone()],
        |out| {
            let h = head.get()?;
            let stats = json!({
                "vertices": h.neutral.positions.len(),
                "triangles": h.neutral.tris.len(),
                "morph_targets": h.morph_names,
            });
            let bytes = std::fs::read(&mesh_path).map_err(|e| io_err(&mesh_path, e))?;
            write_bytes(&out.join(&mesh_out), &bytes)?;
            Ok(stats)
        },
    )?;

    // Cameras: landmarks, nominal orbits, landmark fits.
    let mut cam_inputs = vec![mesh_hash.sha256.clone()];
    for v in &recipe.views {
        cam_inputs.push(image_sha(&view_role(&v.key())));
    }
    for e in &recipe.expressions {
        for ev in e.all_views() {
            cam_inputs.push(image_sha(&expression_role(&e.name, &ev.view)));
        }
    }
    let cam_config = json!({
        "views": recipe.views,
        "expressions": recipe.expressions.iter().map(|e| json!({
            "name": e.name,
            "views": e.all_views().iter().map(|v| json!({ "view": v.view, "landmarks": v.landmarks })).collect::<Vec<_>>(),
        })).collect::<Vec<_>>(),
        "landmarks": recipe.mesh.landmarks,
        "mesh": recipe.mesh.mesh,
    });
    let cam_stage = runner.stage(
        "cameras",
        &cam_config,
        cam_inputs,
        vec!["cameras.json".into()],
        |out| {
            let h = head.get()?;
            let lm = resolve_landmarks(&h.neutral, &recipe.mesh.landmarks)?;
            let points: BTreeMap<String, [f64; 3]> =
                lm.iter().map(|(k, (p, _))| (k.clone(), *p)).collect();
            let frame = FaceFrame::new(&points).ok_or_else(|| {
                Error::Input(
                    "the landmarks don't form a face frame (eyes on top of each other?)".into(),
                )
            })?;
            let (lo, hi) = h.neutral.bounds();
            let height = hi.y - lo.y;
            let eyes = (DVec3::from_array(points["eye_left"])
                + DVec3::from_array(points["eye_right"]))
                * 0.5;
            let mouth = (DVec3::from_array(points["mouth_left"])
                + DVec3::from_array(points["mouth_right"]))
                * 0.5;
            let default_target = (eyes + mouth) * 0.5;
            let solve = |spec: &recipe::ViewSpec,
                         landmarks: &BTreeMap<String, [f64; 2]>,
                         size: (u32, u32)|
             -> (Orbit, CameraPose, Option<FitStats>) {
                let nominal = spec.orbit(default_target, height);
                let fov = spec.fov();
                let ortho = spec.ortho();
                let obs: Vec<(DVec3, [f64; 2])> = landmarks
                    .iter()
                    .filter_map(|(k, px)| points.get(k).map(|p| (DVec3::from_array(*p), *px)))
                    .collect();
                if obs.len() >= 4 {
                    let f = fit(nominal, fov, ortho, size, &obs);
                    let pose = f.orbit.pose(fov, ortho, size.0, size.1);
                    (
                        f.orbit,
                        pose,
                        Some(FitStats {
                            landmarks: obs.len() as u32,
                            rms_before_px: f.rms_before,
                            rms_after_px: f.rms_after,
                        }),
                    )
                } else {
                    (nominal, nominal.pose(fov, ortho, size.0, size.1), None)
                }
            };
            let mut views = Vec::new();
            for v in &recipe.views {
                let role = view_role(&v.key());
                let size = image_size(&image_path(&role)?)?;
                let (orbit, pose, fit) = solve(v, &v.landmarks, size);
                views.push(ViewCamera {
                    id: v.key(),
                    image: input_path(&role),
                    yaw: orbit.yaw,
                    pitch: orbit.pitch,
                    roll: orbit.roll,
                    distance: orbit.distance,
                    pose,
                    fit,
                });
            }
            let mut expressions = Vec::new();
            for e in &recipe.expressions {
                for ev in e.all_views() {
                    let role = expression_role(&e.name, &ev.view);
                    let size = image_size(&image_path(&role)?)?;
                    let spec = recipe
                        .views
                        .iter()
                        .find(|v| v.key() == ev.view)
                        .ok_or_else(|| Error::Input(format!("no view {:?}", ev.view)))?;
                    let neutral = views.iter().find(|c| c.id == ev.view).expect("view solved");
                    let (pose, fit) = if ev.landmarks.len() >= 4 {
                        let (_, pose, fit) = solve(spec, &ev.landmarks, size);
                        (pose, fit)
                    } else {
                        let o = Orbit {
                            yaw: neutral.yaw,
                            pitch: neutral.pitch,
                            roll: neutral.roll,
                            distance: neutral.distance,
                            target: DVec3::from_array(neutral.pose.target),
                        };
                        (o.pose(spec.fov(), spec.ortho(), size.0, size.1), None)
                    };
                    expressions.push(ExpressionCamera {
                        expression: e.name.clone(),
                        view: ev.view.clone(),
                        image: input_path(&role),
                        pose,
                        fit,
                    });
                }
            }
            let cams = Cameras {
                landmarks: lm
                    .iter()
                    .map(|(k, (p, s))| {
                        (
                            k.clone(),
                            PackLandmark {
                                position: *p,
                                estimated: *s == LandmarkSource::Estimated,
                            },
                        )
                    })
                    .collect(),
                iod: frame.iod,
                views,
                expressions,
            };
            write_text(&out.join("cameras.json"), &pack::pretty(&cams))?;
            let fits: Vec<Value> = cams
                .views
                .iter()
                .map(|v| json!({ "id": v.id, "fit": v.fit }))
                .collect();
            let estimated: Vec<&String> = cams
                .landmarks
                .iter()
                .filter(|(_, l)| l.estimated)
                .map(|(k, _)| k)
                .collect();
            Ok(json!({ "iod": cams.iod, "views": fits, "estimated_landmarks": estimated }))
        },
    )?;
    let cams = read_cameras(&out_dir.join("cameras.json"))?;
    let cams_sha = cam_stage.outputs[0].sha256.clone();
    let points = cams.points();
    let frame = FaceFrame::new(&points)
        .ok_or_else(|| Error::Input("cameras.json landmarks don't form a face frame".into()))?;
    let cfg = bake_config(&recipe, cams.iod);

    // Albedo.
    let mut albedo_inputs = vec![mesh_hash.sha256.clone(), cams_sha.clone()];
    for v in &recipe.views {
        albedo_inputs.push(image_sha(&view_role(&v.key())));
    }
    let trust: Vec<f64> = recipe
        .views
        .iter()
        .map(|v| v.weight.unwrap_or(1.0))
        .collect();
    let albedo_stage = runner.stage(
        "albedo",
        &json!({ "resolution": res, "bake": recipe.bake, "trust": trust, "reference": cfg.reference }),
        albedo_inputs,
        vec!["maps/albedo.png".into(), "maps/coverage.png".into()],
        |out| {
            let h = head.get()?;
            let mut views = Vec::new();
            for (v, t) in recipe.views.iter().zip(&trust) {
                let cam = cams.view(&v.key()).expect("camera solved");
                let img = Rgb::from_srgb8(&image::load(&image_path(&view_role(&v.key()))?)?);
                views.push(View::new(&h.neutral, Cam::new(&cam.pose), img, *t, DEPTH_JUMP * cams.iod));
            }
            let comp = bake(&h.neutral, &views, res, &cfg);
            image::write_srgb(&out.join("maps/albedo.png"), &comp.albedo)?;
            let n = (res * res) as usize;
            let mut cov = vec![0u8; n * 3];
            for i in 0..n {
                let wgt = comp.weight[i];
                cov[i * 3] = if comp.in_uv[i] { 255 } else { 0 };
                cov[i * 3 + 1] = if wgt > 0.0 {
                    image::to_u8(wgt.min(1.0)).max(1)
                } else {
                    0
                };
                cov[i * 3 + 2] = comp.label[i];
            }
            image::write_png(&out.join("maps/coverage.png"), res, res, Channels::Rgb, &cov)?;
            Ok(serde_json::to_value(&comp.stats).unwrap_or(Value::Null))
        },
    )?;
    let albedo_sha = output_sha(&albedo_stage, "maps/albedo.png");
    let coverage_sha = output_sha(&albedo_stage, "maps/coverage.png");

    // Skin maps.
    let sides = !recipe.expressions.is_empty();
    let mut map_outputs: Vec<String> = [
        "maps/normal_detail.png",
        "maps/roughness.png",
        "maps/metallic_roughness.png",
        "maps/thickness.png",
        "maps/lip_mask.png",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    if sides {
        map_outputs.push("maps/wrinkle_sides.png".into());
    }
    let maps_stage = runner.stage(
        "maps",
        &json!({ "resolution": res, "maps": recipe.maps, "seed": recipe.seed, "sides": sides }),
        vec![
            mesh_hash.sha256.clone(),
            cams_sha.clone(),
            albedo_sha.clone(),
            coverage_sha.clone(),
        ],
        map_outputs,
        |out| {
            let h = head.get()?;
            let albedo = Rgb::from_srgb8(&image::load(&out.join("maps/albedo.png"))?);
            let coverage = image::load(&out.join("maps/coverage.png"))?;
            let o = maps::bake(&maps::Input {
                mesh: &h.neutral,
                frame: &frame,
                albedo: &albedo,
                coverage: &coverage.data,
                res,
                params: &recipe.maps,
                seed: recipe.seed,
                sides,
            });
            image::write_png(
                &out.join("maps/normal_detail.png"),
                res,
                res,
                Channels::Rgb,
                &o.normal,
            )?;
            image::write_png(
                &out.join("maps/roughness.png"),
                res,
                res,
                Channels::Gray,
                &o.roughness,
            )?;
            image::write_png(
                &out.join("maps/metallic_roughness.png"),
                res,
                res,
                Channels::Rgb,
                &o.metallic_roughness,
            )?;
            image::write_png(
                &out.join("maps/thickness.png"),
                res,
                res,
                Channels::Gray,
                &o.thickness,
            )?;
            image::write_png(
                &out.join("maps/lip_mask.png"),
                res,
                res,
                Channels::Gray,
                &o.lip_mask,
            )?;
            if let Some(s) = &o.sides {
                image::write_png(
                    &out.join("maps/wrinkle_sides.png"),
                    res,
                    res,
                    Channels::Gray,
                    s,
                )?;
            }
            Ok(o.stats)
        },
    )?;
    let normal_sha = output_sha(&maps_stage, "maps/normal_detail.png");

    // Wrinkles.
    let preview = recipe.output.preview;
    let mut wrinkle_stages = Vec::new();
    for e in &recipe.expressions {
        let regions = expression_regions(e);
        let evs = e.all_views();
        let mut inputs = vec![mesh_hash.sha256.clone(), cams_sha.clone()];
        for ev in &evs {
            inputs.push(image_sha(&view_role(&ev.view)));
            inputs.push(image_sha(&expression_role(&e.name, &ev.view)));
        }
        let mut outputs = vec![
            format!("maps/wrinkle_{}_normal.png", e.name),
            format!("maps/wrinkle_{}_albedo.png", e.name),
        ];
        if preview {
            inputs.push(albedo_sha.clone());
            inputs.push(normal_sha.clone());
            outputs.push(format!("maps/preview/{}_albedo.png", e.name));
            outputs.push(format!("maps/preview/{}_normal.png", e.name));
        }
        let stage = runner.stage(
            &format!("wrinkle:{}", e.name),
            &json!({
                "expression": e,
                "regions": regions,
                "wrinkles": recipe.wrinkles,
                "bake": recipe.bake,
                "resolution": res,
                "preview": preview,
            }),
            inputs,
            outputs.clone(),
            |out| {
                let h = head.get()?;
                let posed = h.morphed(&e.weights)?;
                let jump = DEPTH_JUMP * cams.iod;
                let mut nv = Vec::new();
                let mut xv = Vec::new();
                for ev in &evs {
                    let ncam = cams.view(&ev.view).expect("camera solved");
                    let xcam = cams.expression(&e.name, &ev.view).expect("camera solved");
                    let nimg = Rgb::from_srgb8(&image::load(&image_path(&view_role(&ev.view))?)?);
                    let ximg = Rgb::from_srgb8(&image::load(&image_path(&expression_role(
                        &e.name, &ev.view,
                    ))?)?);
                    nv.push(View::new(&h.neutral, Cam::new(&ncam.pose), nimg, 1.0, jump));
                    xv.push(View::new(&posed, Cam::new(&xcam.pose), ximg, 1.0, jump));
                }
                let o = wrinkle::extract(&wrinkle::Input {
                    neutral_mesh: &h.neutral,
                    expression_mesh: &posed,
                    frame: &frame,
                    neutral_views: &nv,
                    expression_views: &xv,
                    regions: &regions,
                    res,
                    bake: &cfg,
                    params: &recipe.wrinkles,
                });
                image::write_png(&out.join(&outputs[0]), res, res, Channels::Rgb, &o.normal)?;
                image::write_png(&out.join(&outputs[1]), res, res, Channels::Rgb, &o.albedo)?;
                if preview {
                    let base = Rgb::from_srgb8(&image::load(&out.join("maps/albedo.png"))?);
                    let detail = image::load(&out.join("maps/normal_detail.png"))?;
                    let range = recipe.wrinkles.albedo_range;
                    let mut col = Rgb::new(res, res);
                    let mut nrm = vec![0u8; (res * res * 3) as usize];
                    for i in 0..(res * res) as usize {
                        for k in 0..3 {
                            let d = (o.albedo[i * 3 + k] as f32 - 128.0) / 127.0 * range;
                            col.px[i][k] = base.px[i][k] + d;
                        }
                        let dn = [
                            detail.data[i * 4],
                            detail.data[i * 4 + 1],
                            detail.data[i * 4 + 2],
                        ];
                        let wn = [o.normal[i * 3], o.normal[i * 3 + 1], o.normal[i * 3 + 2]];
                        let b = image::blend_normals(
                            image::decode_normal(dn),
                            image::decode_normal(wn),
                        );
                        for k in 0..3 {
                            nrm[i * 3 + k] = image::to_u8(b[k] * 0.5 + 0.5);
                        }
                    }
                    image::write_srgb(&out.join(&outputs[2]), &col)?;
                    image::write_png(&out.join(&outputs[3]), res, res, Channels::Rgb, &nrm)?;
                }
                Ok(o.stats)
            },
        )?;
        wrinkle_stages.push((e, regions, stage));
    }

    // Pack.
    let srgb = |p: &str, stage: &Stage, ch: &str| PackMap {
        path: p.to_string(),
        sha256: output_sha(stage, p),
        color_space: ColorSpace::Srgb,
        channels: ch.to_string(),
    };
    let linear = |p: &str, stage: &Stage, ch: &str| PackMap {
        color_space: ColorSpace::Linear,
        ..srgb(p, stage, ch)
    };
    let morph_targets: Vec<String> = mesh_stage.stats["morph_targets"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    let wrinkles: Vec<PackWrinkle> = wrinkle_stages
        .iter()
        .map(|(e, regions, st)| {
            let n = &e.name;
            PackWrinkle {
                name: n.clone(),
                weights: e.weights.clone(),
                regions: regions.clone(),
                drivers: e
                    .weights
                    .iter()
                    .filter(|(_, w)| **w > 0.0)
                    .map(|(k, w)| Driver {
                        blendshape: k.clone(),
                        peak: *w,
                        side: arkit::side(k),
                    })
                    .collect(),
                normal: linear(
                    &format!("maps/wrinkle_{n}_normal.png"),
                    st,
                    "RGB tangent-space normal delta",
                ),
                albedo: linear(
                    &format!("maps/wrinkle_{n}_albedo.png"),
                    st,
                    "RGB linear albedo delta, 128 = none",
                ),
                albedo_range: recipe.wrinkles.albedo_range,
                preview_albedo: preview.then(|| {
                    srgb(
                        &format!("maps/preview/{n}_albedo.png"),
                        st,
                        "RGB albedo at full weight",
                    )
                }),
                preview_normal: preview.then(|| {
                    linear(
                        &format!("maps/preview/{n}_normal.png"),
                        st,
                        "RGB normal at full weight",
                    )
                }),
            }
        })
        .collect();
    let pack = HeadPack {
        format: crate::PACK_FORMAT.into(),
        name: name.clone(),
        resolution: res,
        mesh: PackFile {
            path: mesh_out.clone(),
            sha256: mesh_stage.outputs[0].sha256.clone(),
        },
        morph_targets,
        maps: PackMaps {
            albedo: srgb("maps/albedo.png", &albedo_stage, "RGB albedo"),
            normal_detail: linear(
                "maps/normal_detail.png",
                &maps_stage,
                "RGB tangent-space normal, +Y green",
            ),
            roughness: linear("maps/roughness.png", &maps_stage, "grey roughness"),
            metallic_roughness: linear(
                "maps/metallic_roughness.png",
                &maps_stage,
                "G roughness, B metalness (glTF)",
            ),
            thickness: linear(
                "maps/thickness.png",
                &maps_stage,
                "grey, white = thin (subsurface)",
            ),
            lip_mask: linear("maps/lip_mask.png", &maps_stage, "grey, white = lips"),
            coverage: linear(
                "maps/coverage.png",
                &albedo_stage,
                "R inside the UV layout, G view weight, B best view index",
            ),
            wrinkle_sides: sides.then(|| {
                linear(
                    "maps/wrinkle_sides.png",
                    &maps_stage,
                    "grey, white = subject's left",
                )
            }),
        },
        wrinkles,
        landmarks: cams.landmarks.clone(),
        iod: cams.iod,
        views: cams.views.clone(),
        scene: format!("{name}.scene.json"),
        material: format!("{name}.material.json"),
        preview: (preview && !recipe.expressions.is_empty())
            .then(|| format!("{name}.preview.json")),
    };
    let mut pack_inputs = vec![pack.mesh.sha256.clone(), cams_sha.clone()];
    for st in [&albedo_stage, &maps_stage] {
        pack_inputs.extend(st.outputs.iter().map(|o| o.sha256.clone()));
    }
    for (_, _, st) in &wrinkle_stages {
        pack_inputs.extend(st.outputs.iter().map(|o| o.sha256.clone()));
    }
    let mut pack_outputs = vec![
        format!("{name}.pack.json"),
        pack.scene.clone(),
        pack.material.clone(),
    ];
    if let Some(p) = &pack.preview {
        pack_outputs.push(p.clone());
    }
    let (head_w, head_h) = {
        let lo_hi = |axis: usize| {
            let v: Vec<f64> = points.values().map(|p| p[axis]).collect();
            v.iter().fold(f64::INFINITY, |a, b| a.min(*b))
                ..v.iter().fold(f64::NEG_INFINITY, |a, b| a.max(*b))
        };
        let x = lo_hi(0);
        let y = lo_hi(1);
        (
            (x.end - x.start).max(cams.iod * 2.0),
            (y.end - y.start).max(cams.iod) * 2.0,
        )
    };
    runner.stage(
        "pack",
        &json!({ "name": name, "resolution": res, "preview": preview, "head": [head_w, head_h] }),
        pack_inputs,
        pack_outputs,
        |out| {
            write_text(&out.join(format!("{name}.pack.json")), &pack::pretty(&pack))?;
            write_text(&out.join(&pack.scene), &pack::pretty(&pack::scene(&pack)))?;
            write_text(
                &out.join(&pack.material),
                &pack::pretty(&pack::material_scene(&pack)),
            )?;
            if let Some(p) = &pack.preview {
                write_text(
                    &out.join(p),
                    &pack::pretty(&pack::preview_scene(&pack, head_w, head_h)),
                )?;
            }
            Ok(json!({ "wrinkles": pack.wrinkles.len() }))
        },
    )?;

    // Quality checks.
    let mut eval_inputs = vec![
        mesh_hash.sha256.clone(),
        cams_sha.clone(),
        albedo_stage.key.clone(),
        maps_stage.key.clone(),
    ];
    eval_inputs.extend(albedo_stage.outputs.iter().map(|o| o.sha256.clone()));
    eval_inputs.extend(maps_stage.outputs.iter().map(|o| o.sha256.clone()));
    for v in &recipe.views {
        eval_inputs.push(image_sha(&view_role(&v.key())));
    }
    for (e, _, st) in &wrinkle_stages {
        for ev in e.all_views() {
            eval_inputs.push(image_sha(&expression_role(&e.name, &ev.view)));
        }
        eval_inputs.push(st.key.clone());
        eval_inputs.extend(st.outputs.iter().map(|o| o.sha256.clone()));
    }
    let eval_config = json!({
        "eval": recipe.eval,
        "exposure_match": recipe.bake.exposure_match,
        "reference": cfg.reference,
        "depth_bias": recipe.bake.depth_bias,
        "resolution": res,
        "expressions": wrinkle_stages.iter().map(|(e, regions, _)| json!({
            "name": e.name, "weights": e.weights, "regions": regions,
        })).collect::<Vec<_>>(),
    });
    runner.stage(
        "eval",
        &eval_config,
        eval_inputs,
        vec!["eval/report.json".into(), "eval/contact_sheet.png".into()],
        |out| {
            let h = head.get()?;
            let load = |role: &str| -> Result<Rgba8, Error> { image::load(&image_path(role)?) };
            let mut raw: Vec<(String, String, Rgba8)> = Vec::new();
            let mut views = Vec::new();
            for v in &recipe.views {
                let role = view_role(&v.key());
                let img = load(&role)?;
                let cam = cams.view(&v.key()).expect("camera solved");
                views.push(ImageInput {
                    image: v.key(),
                    view: v.key(),
                    expression: None,
                    cam: Cam::new(&cam.pose),
                    img: Rgb::from_srgb8(&img),
                });
                raw.push((v.key(), input_path(&role), img));
            }
            let mut expression_images = Vec::new();
            let mut expressions = Vec::new();
            for (e, regions, st) in &wrinkle_stages {
                for ev in e.all_views() {
                    let role = expression_role(&e.name, &ev.view);
                    let img = load(&role)?;
                    let cam = cams.expression(&e.name, &ev.view).expect("camera solved");
                    let id = format!("{}_{}", e.name, ev.view);
                    expression_images.push(ImageInput {
                        image: id.clone(),
                        view: ev.view.clone(),
                        expression: Some(e.name.clone()),
                        cam: Cam::new(&cam.pose),
                        img: Rgb::from_srgb8(&img),
                    });
                    raw.push((id, input_path(&role), img));
                }
                expressions.push(ExpressionInput {
                    name: e.name.clone(),
                    regions: regions.clone(),
                    mesh: h.morphed(&e.weights)?,
                    stats: &st.stats,
                });
            }
            let albedo = image::load(&out.join("maps/albedo.png"))?;
            let coverage = image::load(&out.join("maps/coverage.png"))?;
            let normal = image::load(&out.join("maps/normal_detail.png"))?;
            let lip = image::load(&out.join("maps/lip_mask.png"))?;
            let checks = eval::evaluate(&eval::EvalInput {
                params: &recipe.eval,
                exposure_match: recipe.bake.exposure_match,
                reference: cfg.reference,
                neutral: &h.neutral,
                frame: &frame,
                depth_jump: DEPTH_JUMP * cams.iod,
                depth_bias: cfg.depth_bias,
                views,
                expression_images,
                expressions,
                maps: MapsInput {
                    res,
                    albedo: &albedo,
                    coverage: &coverage,
                    normal: &normal,
                    lip: &lip,
                    albedo_stats: &albedo_stage.stats,
                },
            });
            let failed_image = |id: &str| {
                checks
                    .iter()
                    .any(|c| !c.passed && c.image.as_deref() == Some(id))
            };
            let failed_stage = |stage: &str, kinds: &[eval::CheckKind]| {
                checks
                    .iter()
                    .any(|c| !c.passed && (c.stage == stage || kinds.contains(&c.check)))
            };
            let weight = Rgba8 {
                width: coverage.width,
                height: coverage.height,
                data: coverage
                    .data
                    .chunks_exact(4)
                    .flat_map(|p| [p[1], p[1], p[1], 255])
                    .collect(),
            };
            let mut wrinkle_maps = Vec::new();
            for (e, _, _) in &wrinkle_stages {
                let rel = format!("maps/wrinkle_{}_normal.png", e.name);
                wrinkle_maps.push((e.name.clone(), rel.clone(), image::load(&out.join(&rel))?));
            }
            let mut tiles: Vec<TileSource> = raw
                .iter()
                .map(|(id, source, img)| TileSource {
                    label: id.clone(),
                    source: source.clone(),
                    img,
                    failed: failed_image(id),
                })
                .collect();
            let maps_tiles = [
                (
                    "albedo",
                    "maps/albedo.png",
                    &albedo,
                    failed_stage("albedo", &[]),
                ),
                ("coverage", "maps/coverage.png", &weight, false),
                (
                    "normal_detail",
                    "maps/normal_detail.png",
                    &normal,
                    failed_stage("", &[eval::CheckKind::PoreEnergy]),
                ),
                (
                    "lip_mask",
                    "maps/lip_mask.png",
                    &lip,
                    failed_stage("", &[eval::CheckKind::LipMask]),
                ),
            ];
            for (label, source, img, failed) in maps_tiles {
                tiles.push(TileSource {
                    label: label.into(),
                    source: source.into(),
                    img,
                    failed,
                });
            }
            for (name, rel, img) in &wrinkle_maps {
                tiles.push(TileSource {
                    label: format!("wrinkle {name}"),
                    source: rel.clone(),
                    img,
                    failed: failed_stage(&format!("wrinkle:{name}"), &[]),
                });
            }
            let (px, sheet) = eval::contact_sheet(&tiles, "eval/contact_sheet.png");
            image::write_png(
                &out.join("eval/contact_sheet.png"),
                sheet.width,
                sheet.height,
                Channels::Rgb,
                &px,
            )?;
            let report = EvalReport::new(&name, checks, sheet);
            write_text(&out.join("eval/report.json"), &pack::pretty(&report))?;
            Ok(json!({ "passed": report.passed, "failed": report.failed }))
        },
    )?;
    let eval_report = read_eval(&out_dir.join("eval/report.json"))?;

    let mut outputs: Vec<FileHash> = runner
        .stages
        .iter()
        .flat_map(|s| s.outputs.iter().cloned())
        .collect();
    outputs.sort();
    outputs.dedup();
    let manifest = Manifest {
        format: crate::MANIFEST_FORMAT.into(),
        algorithm: crate::ALGORITHM,
        name,
        recipe: recipe_hash,
        inputs,
        stages: runner.stages,
        outputs,
    };
    write_text(&manifest_path, &manifest.to_json())?;
    Ok(RunReport {
        out_dir,
        manifest,
        stages: runner.statuses,
        warnings,
        eval: eval_report,
    })
}

/// Read `eval/report.json`.
pub fn read_eval(path: &Path) -> Result<EvalReport, Error> {
    let text = std::fs::read_to_string(path).map_err(|e| io_err(path, e))?;
    serde_json::from_str(&text).map_err(|e| Error::Input(format!("{}: {e}", path.display())))
}

fn write_bytes(path: &Path, bytes: &[u8]) -> Result<(), Error> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| io_err(dir, e))?;
    }
    std::fs::write(path, bytes).map_err(|e| io_err(path, e))
}

/// The result of checking an output directory.
#[derive(Debug, Clone, Default, Serialize)]
pub struct CheckReport {
    /// Outputs listed in the manifest.
    pub files: usize,
    /// Outputs whose bytes no longer match the manifest.
    pub changed: Vec<String>,
    pub missing: Vec<String>,
    /// Issues in the written scenes (`<file>: issue`).
    pub scene_issues: Vec<String>,
    /// The pack didn't parse.
    pub pack_error: Option<String>,
}

impl CheckReport {
    pub fn ok(&self) -> bool {
        self.changed.is_empty()
            && self.missing.is_empty()
            && self.scene_issues.is_empty()
            && self.pack_error.is_none()
    }
}

/// Re-hash every output against `manifest.json` and validate the written
/// scenes and pack.
pub fn check(out_dir: &Path) -> Result<CheckReport, Error> {
    let manifest = Manifest::read(&out_dir.join("manifest.json"))?;
    let mut report = CheckReport {
        files: manifest.outputs.len(),
        ..Default::default()
    };
    for o in &manifest.outputs {
        let p = out_dir.join(&o.path);
        match hash_file(&p, &o.path) {
            Ok(h) if h == *o => {}
            Ok(_) => report.changed.push(o.path.clone()),
            Err(_) => report.missing.push(o.path.clone()),
        }
    }
    for o in &manifest.outputs {
        if !o.path.ends_with(".json") || o.path.contains('/') {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(out_dir.join(&o.path)) else {
            continue;
        };
        if o.path.ends_with(".pack.json") {
            if let Err(e) = serde_json::from_str::<HeadPack>(&text) {
                report.pack_error = Some(format!("{}: {e}", o.path));
            }
            continue;
        }
        if o.path == "cameras.json" {
            continue;
        }
        let v = motion_sdk_spec::validate_str(&text, motion_sdk_spec::Mode::Final);
        // The material file is a fragment to merge: nothing in it uses the
        // material yet.
        let fragment = o.path.ends_with(".material.json");
        for i in v
            .report
            .issues
            .iter()
            .filter(|i| !(fragment && i.code == "unused"))
        {
            report.scene_issues.push(format!("{}: {i}", o.path));
        }
    }
    Ok(report)
}
