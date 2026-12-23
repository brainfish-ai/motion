//! Git-friendly on-disk layout. Only profile ids are written, never credentials.
//!
//! ```text
//! <dir>/project.motion.json   metadata and role profile ids
//! <dir>/scene/scene.json      typed scene document (scripts stripped)
//! <dir>/scene/*.ts            scene scripts
//! <dir>/.motion/.gitignore    ignores local caches and chat threads
//! ```

use crate::model::{Document, Script};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Component, Path};

pub const FORMAT_VERSION: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectFile {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub branch: String,
    /// Role name to model profile id, such as `"planner": "anthropic/claude-opus-5-6"`.
    pub roles: BTreeMap<String, String>,
    pub scripts: Vec<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum ProjectError {
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Json(#[from] serde_json::Error),
    #[error("unsupported project schema version {0}")]
    Version(u32),
    #[error("script path {0:?} leaves the project folder")]
    UnsafePath(String),
}

fn check_script_name(name: &str) -> Result<(), ProjectError> {
    let mut parts = Path::new(name).components();
    match (parts.next(), parts.next()) {
        (Some(Component::Normal(_)), None) => Ok(()),
        _ => Err(ProjectError::UnsafePath(name.to_string())),
    }
}

pub fn save(
    dir: &Path,
    doc: &Document,
    branch: &str,
    roles: BTreeMap<String, String>,
) -> Result<(), ProjectError> {
    for script in &doc.scripts {
        check_script_name(&script.name)?;
    }
    let scene_dir = dir.join("scene");
    std::fs::create_dir_all(&scene_dir)?;
    std::fs::create_dir_all(dir.join(".motion"))?;
    let project = ProjectFile {
        schema_version: FORMAT_VERSION,
        id: doc.id.clone(),
        name: doc.name.clone(),
        branch: branch.to_string(),
        roles,
        scripts: doc.scripts.iter().map(|s| s.name.clone()).collect(),
    };
    std::fs::write(
        dir.join("project.motion.json"),
        serde_json::to_string_pretty(&project)? + "\n",
    )?;
    let mut scene = doc.clone();
    scene.scripts.clear();
    std::fs::write(
        scene_dir.join("scene.json"),
        serde_json::to_string_pretty(&scene)? + "\n",
    )?;
    for script in &doc.scripts {
        std::fs::write(scene_dir.join(&script.name), &script.source)?;
    }
    std::fs::write(dir.join(".motion/.gitignore"), "threads/\ncache/\n")?;
    Ok(())
}

pub fn load(dir: &Path) -> Result<(ProjectFile, Document), ProjectError> {
    let project: ProjectFile =
        serde_json::from_str(&std::fs::read_to_string(dir.join("project.motion.json"))?)?;
    if project.schema_version != FORMAT_VERSION {
        return Err(ProjectError::Version(project.schema_version));
    }
    let scene_dir = dir.join("scene");
    let mut doc: Document =
        serde_json::from_str(&std::fs::read_to_string(scene_dir.join("scene.json"))?)?;
    doc.scripts = project
        .scripts
        .iter()
        .map(|name| {
            check_script_name(name)?;
            Ok(Script {
                name: name.clone(),
                source: std::fs::read_to_string(scene_dir.join(name))?,
            })
        })
        .collect::<Result<_, ProjectError>>()?;
    Ok((project, doc))
}
