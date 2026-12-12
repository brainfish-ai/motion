//! Where view images come from: files on disk, or an external generator
//! command run once per missing image. The pipeline never holds keys or
//! talks to a network itself; a generator reads its own credentials.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Command;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::manifest::{hash_file, hash_json, stage_key, FileHash, Input, Manifest, Stage};
use crate::recipe::{Provider, Recipe};
use crate::{io_err, Error};

/// An image the pipeline will read.
#[derive(Debug, Clone)]
pub struct ImageRef {
    /// `view:<id>` or `expression:<name>:<view>`.
    pub role: String,
    pub path: PathBuf,
    pub sha256: String,
}

/// Every image of a run, by role, plus the generation stages that made any.
pub struct Images {
    pub refs: Vec<ImageRef>,
    pub inputs: Vec<Input>,
    pub stages: Vec<Stage>,
    /// `(stage name, cached)` for each generation stage.
    pub statuses: Vec<(String, bool)>,
}

impl Images {
    pub fn get(&self, role: &str) -> Option<&ImageRef> {
        self.refs.iter().find(|r| r.role == role)
    }
}

pub fn view_role(id: &str) -> String {
    format!("view:{id}")
}

pub fn expression_role(name: &str, view: &str) -> String {
    format!("expression:{name}:{view}")
}

/// A request to generate one image again (from the refine loop).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
pub struct Adjustment {
    /// Added to the recipe's prompt for this image (`{prompt}`), and
    /// available alone as `{adjustment}`.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub prompt: String,
    /// How many times this image was asked for again (`{attempt}`); also
    /// added to `{seed}`.
    pub attempt: u32,
}

/// What one generator call is asked for; hashed into its stage key.
#[derive(Serialize)]
struct Job {
    program: String,
    args: Vec<String>,
    prompt: String,
    id: String,
    angle: String,
    yaw: f64,
    pitch: f64,
    roll: f64,
    expression: String,
    weights: String,
    seed: u64,
    reference_sha256: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    adjustment: String,
    #[serde(skip_serializing_if = "is_zero")]
    attempt: u32,
}

fn is_zero(v: &u32) -> bool {
    *v == 0
}

/// Path with `/` separators, for manifests.
pub fn slash(p: &Path) -> String {
    p.components()
        .filter(|c| !matches!(c, std::path::Component::CurDir))
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join("/")
}

/// Resolve (and when needed generate) every image the recipe uses.
pub fn resolve(
    recipe: &Recipe,
    recipe_dir: &Path,
    out_dir: &Path,
    prev: Option<&Manifest>,
    regenerate: bool,
    adjustments: &BTreeMap<String, Adjustment>,
) -> Result<Images, Error> {
    let mut images = Images {
        refs: Vec::new(),
        inputs: Vec::new(),
        stages: Vec::new(),
        statuses: Vec::new(),
    };
    let reference = recipe.views.get(recipe.reference_view()).map(|v| v.key());
    let mut wanted: Vec<(String, Option<String>, Job)> = Vec::new();
    for v in &recipe.views {
        let (yaw, pitch) = v.yaw_pitch();
        wanted.push((
            view_role(&v.key()),
            v.image.clone(),
            Job {
                program: String::new(),
                args: Vec::new(),
                prompt: String::new(),
                id: v.key(),
                angle: v.angle.map(|a| a.name().to_string()).unwrap_or_default(),
                yaw,
                pitch,
                roll: v.roll.unwrap_or(0.0),
                expression: "neutral".into(),
                weights: "{}".into(),
                seed: recipe.seed,
                reference_sha256: String::new(),
                adjustment: String::new(),
                attempt: 0,
            },
        ));
    }
    for e in &recipe.expressions {
        for ev in e.all_views() {
            let spec = recipe.views.iter().find(|v| v.key() == ev.view);
            let (yaw, pitch) = spec.map(|v| v.yaw_pitch()).unwrap_or((0.0, 0.0));
            wanted.push((
                expression_role(&e.name, &ev.view),
                ev.image.clone(),
                Job {
                    program: String::new(),
                    args: Vec::new(),
                    prompt: String::new(),
                    id: format!("{}_{}", e.name, ev.view),
                    angle: spec
                        .and_then(|v| v.angle)
                        .map(|a| a.name().to_string())
                        .unwrap_or_default(),
                    yaw,
                    pitch,
                    roll: spec.and_then(|v| v.roll).unwrap_or(0.0),
                    expression: e.name.clone(),
                    weights: serde_json::to_string(&e.weights).unwrap_or_default(),
                    seed: recipe.seed,
                    reference_sha256: String::new(),
                    adjustment: String::new(),
                    attempt: 0,
                },
            ));
        }
    }
    for (role, image, mut job) in wanted {
        match (&recipe.provider, image) {
            (provider, Some(img)) => {
                let dir = dir_of(provider);
                let path = recipe_dir.join(dir).join(&img);
                let rel = slash(&Path::new(dir).join(&img));
                let h = hash_file(&path, &rel).map_err(|e| match e {
                    Error::Io { path, message } => {
                        Error::Input(format!("{role}: can't read the image {path}: {message}"))
                    }
                    other => other,
                })?;
                push_input(&mut images, role, path, h, false);
            }
            (
                Provider::Command {
                    program,
                    args,
                    prompt,
                    dir,
                },
                _,
            ) => {
                if let Some(r) = &reference {
                    if let Some(img) = images.get(&view_role(r)) {
                        job.reference_sha256 = img.sha256.clone();
                    }
                }
                job.program = program.clone();
                job.args = args.clone();
                job.prompt = prompt.clone();
                if let Some(a) = adjustments.get(&job.id) {
                    job.adjustment = a.prompt.clone();
                    job.attempt = a.attempt;
                }
                let rel = format!("{}/{}.png", dir.trim_end_matches('/'), job.id);
                let path = out_dir.join(&rel);
                let name = format!("generate:{}", job.id);
                let config = hash_json(&job);
                let key = stage_key(&name, &config, &[]);
                let cached = (!regenerate)
                    .then(|| prev.and_then(|m| m.stage(&name)))
                    .flatten()
                    .filter(|s| s.key == key)
                    .and_then(|s| {
                        let out = s.outputs.first()?;
                        let now = hash_file(&path, &rel).ok()?;
                        (now == *out).then(|| s.clone())
                    });
                let (stage, was_cached) = match cached {
                    Some(s) => (s, true),
                    None => {
                        let reference_path = reference
                            .as_ref()
                            .and_then(|r| images.get(&view_role(r)))
                            .map(|i| i.path.display().to_string())
                            .unwrap_or_default();
                        generate(program, args, prompt, &job, &path, &reference_path)?;
                        let out = hash_file(&path, &rel)?;
                        (
                            Stage {
                                name: name.clone(),
                                key,
                                config_sha256: config,
                                inputs: Vec::new(),
                                outputs: vec![out],
                                stats: serde_json::Value::Null,
                            },
                            false,
                        )
                    }
                };
                let out = stage.outputs[0].clone();
                images.statuses.push((name, was_cached));
                images.stages.push(stage);
                push_input(&mut images, role, path, out, true);
            }
            (Provider::Local { .. }, None) => {
                return Err(Error::Input(format!(
                    "{role} has no image and the provider is `local`"
                )));
            }
        }
    }
    Ok(images)
}

fn dir_of(p: &Provider) -> &str {
    match p {
        Provider::Local { dir } => dir,
        Provider::Command { .. } => ".",
    }
}

fn push_input(images: &mut Images, role: String, path: PathBuf, h: FileHash, generated: bool) {
    images.refs.push(ImageRef {
        role: role.clone(),
        path,
        sha256: h.sha256.clone(),
    });
    images.inputs.push(Input {
        role,
        path: if generated {
            format!("{{out}}/{}", h.path)
        } else {
            h.path
        },
        sha256: h.sha256,
        bytes: h.bytes,
    });
}

fn generate(
    program: &str,
    args: &[String],
    prompt: &str,
    job: &Job,
    out: &Path,
    reference: &str,
) -> Result<(), Error> {
    if let Some(dir) = out.parent() {
        std::fs::create_dir_all(dir).map_err(|e| io_err(dir, e))?;
    }
    let full_prompt = match (prompt.is_empty(), job.adjustment.is_empty()) {
        (_, true) => prompt.to_string(),
        (true, false) => job.adjustment.clone(),
        (false, false) => format!("{prompt} {}", job.adjustment),
    };
    let seed = job.seed.wrapping_add(job.attempt as u64);
    let subst = |a: &str| {
        a.replace("{id}", &job.id)
            .replace("{angle}", &job.angle)
            .replace("{yaw}", &job.yaw.to_string())
            .replace("{pitch}", &job.pitch.to_string())
            .replace("{roll}", &job.roll.to_string())
            .replace("{expression}", &job.expression)
            .replace("{weights}", &job.weights)
            .replace("{prompt}", &full_prompt)
            .replace("{adjustment}", &job.adjustment)
            .replace("{attempt}", &job.attempt.to_string())
            .replace("{seed}", &seed.to_string())
            .replace("{out}", &out.display().to_string())
            .replace("{reference}", reference)
    };
    let argv: Vec<String> = args.iter().map(|a| subst(a)).collect();
    let status = Command::new(program)
        .args(&argv)
        .status()
        .map_err(|e| Error::Input(format!("can't run the generator {program:?}: {e}")))?;
    if !status.success() {
        return Err(Error::Input(format!(
            "the generator {program:?} failed ({status}) for {}",
            job.id
        )));
    }
    if !out.exists() {
        return Err(Error::Input(format!(
            "the generator {program:?} exited without writing {}",
            out.display()
        )));
    }
    Ok(())
}
