//! The open project: the shared scene, where it lives on disk, and the model routing.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use studio_agent::{AssetDirs, Routing};
use studio_cmd::{Snapshot, Studio, templates};
use studio_db::seeds::{self, Seed};

pub struct Session {
    /// Shared with the MCP server, so opening a project swaps the contents, not the handle.
    pub studio: Arc<Mutex<Studio>>,
    pub routing: Mutex<Routing>,
    folder: Mutex<Option<PathBuf>>,
    /// Bumped whenever another project is opened, so late model replies are dropped.
    generation: Mutex<u64>,
    routing_file: PathBuf,
}

pub type Result<T> = std::result::Result<T, String>;

pub fn lock<T>(mutex: &Mutex<T>) -> Result<MutexGuard<'_, T>> {
    mutex
        .lock()
        .map_err(|_| "internal state is poisoned; restart the app".to_string())
}

fn text(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn load_routing(file: &Path) -> Routing {
    std::fs::read_to_string(file)
        .ok()
        .and_then(|json| serde_json::from_str::<Routing>(&json).ok())
        .map(Routing::migrate)
        .map(Routing::sanitize)
        .filter(|routing| routing.validate().is_ok())
        .unwrap_or_default()
}

/// Reads a project folder written by [`studio_db::project::save`].
fn read_folder(dir: &Path) -> Result<Seed> {
    let (file, document) = studio_db::project::load(dir).map_err(text)?;
    Ok(Seed {
        branch: file.branch,
        threads: vec![serde_json::json!({ "id": "thread_main", "title": file.name })],
        document,
        main_branch_script: None,
        turns: Vec::new(),
    })
}

/// The first of `name`, `name-2`, `name-3`… that does not exist under `parent`.
fn free_folder(parent: &Path, name: &str) -> PathBuf {
    let mut candidate = parent.join(name);
    let mut n = 2;
    while candidate.exists() {
        candidate = parent.join(format!("{name}-{n}"));
        n += 1;
    }
    candidate
}

impl Session {
    pub fn new(config_dir: &Path) -> Result<Self> {
        let seed = seeds::load("architectural-desk-lamp").ok_or("missing sample project")?;
        let routing_file = config_dir.join("routing.json");
        Ok(Self {
            studio: Arc::new(Mutex::new(Studio::open(seed).map_err(text)?)),
            routing: Mutex::new(load_routing(&routing_file)),
            folder: Mutex::new(None),
            generation: Mutex::new(0),
            routing_file,
        })
    }

    pub fn snapshot(&self) -> Result<Snapshot> {
        Ok(lock(&self.studio)?.snapshot())
    }

    pub fn generation(&self) -> Result<u64> {
        Ok(*lock(&self.generation)?)
    }

    fn replace(&self, seed: Seed, folder: Option<PathBuf>) -> Result<Snapshot> {
        let studio = Studio::open(seed).map_err(text)?;
        *lock(&self.folder)? = folder;
        *lock(&self.generation)? += 1;
        let mut current = lock(&self.studio)?;
        *current = studio;
        Ok(current.snapshot())
    }

    /// Samples stay in memory; nothing is written until the user creates a project.
    pub fn open_sample(&self, id: &str) -> Result<Snapshot> {
        let seed = seeds::load(id).ok_or_else(|| format!("unknown sample {id}"))?;
        self.replace(seed, None)
    }

    pub fn open_folder(&self, dir: PathBuf) -> Result<Snapshot> {
        if !dir.join("project.motion.json").is_file() {
            return Err("That folder has no Motion Studio project".into());
        }
        let seed = read_folder(&dir)?;
        self.replace(seed, Some(dir))
    }

    pub fn create(
        &self,
        template: &str,
        prompt: &str,
        name: &str,
        parent: &Path,
    ) -> Result<Snapshot> {
        let seed = templates::from_template(template, prompt, name)
            .ok_or_else(|| format!("unknown template {template}"))?;
        std::fs::create_dir_all(parent).map_err(text)?;
        let dir = free_folder(parent, &templates::slug(name));
        let snapshot = self.replace(seed, Some(dir))?;
        self.persist()?;
        Ok(snapshot)
    }

    /// The folder of the open project, which samples do not have.
    pub fn project_dir(&self) -> Result<Option<PathBuf>> {
        Ok(lock(&self.folder)?.clone())
    }

    /// Projects keep their images in the folder. Samples have none, so theirs go
    /// under the app's own directories.
    pub fn asset_dirs(&self, cache_root: &Path, data_root: &Path) -> Result<AssetDirs> {
        if let Some(dir) = lock(&self.folder)?.clone() {
            return Ok(AssetDirs {
                cache: dir.join(".motion/cache/assets"),
                assets: dir.join("assets"),
            });
        }
        let sample = templates::slug(&self.snapshot()?.document.id);
        Ok(AssetDirs {
            cache: cache_root.join("assets"),
            assets: data_root.join("sample-assets").join(sample),
        })
    }

    /// Writes the project to its folder, if it has one.
    pub fn persist(&self) -> Result<()> {
        let Some(dir) = lock(&self.folder)?.clone() else {
            return Ok(());
        };
        let roles: BTreeMap<String, String> = {
            let routing = lock(&self.routing)?;
            routing
                .roles
                .keys()
                .filter_map(|role| {
                    let target = routing.chain(*role).into_iter().next()?;
                    let name = serde_json::to_value(role).ok()?.as_str()?.to_string();
                    Some((name, format!("{}/{}", target.provider, target.model)))
                })
                .collect()
        };
        let snapshot = self.snapshot()?;
        studio_db::project::save(&dir, &snapshot.document, &snapshot.branch, roles)
            .map_err(|e| format!("could not save the project: {e}"))
    }

    pub fn save_routing(&self, routing: Routing) -> Result<()> {
        routing.validate()?;
        let json = serde_json::to_string_pretty(&routing).map_err(text)?;
        if let Some(dir) = self.routing_file.parent() {
            std::fs::create_dir_all(dir).map_err(text)?;
        }
        std::fs::write(&self.routing_file, json + "\n").map_err(text)?;
        *lock(&self.routing)? = routing;
        self.persist()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use studio_cmd::Command;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("motion-studio-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn created_projects_round_trip_and_never_overwrite() {
        let root = scratch("create");
        let session = Session::new(&root.join("config")).unwrap();
        let projects = root.join("projects");
        session
            .create("product", "", "Desk Study", &projects)
            .unwrap();
        session
            .create("product", "", "Desk Study", &projects)
            .unwrap();
        assert!(projects.join("desk-study/project.motion.json").is_file());
        assert!(projects.join("desk-study-2/project.motion.json").is_file());

        lock(&session.studio)
            .unwrap()
            .dispatch(
                Command::SetPostParam {
                    param: serde_json::from_str("\"exposure_ev\"").unwrap(),
                    value: serde_json::json!(0.5),
                },
                None,
            )
            .unwrap();
        session.persist().unwrap();
        let reopened = session.open_folder(projects.join("desk-study-2")).unwrap();
        assert_eq!(reopened.document.post.exposure_ev, 0.5);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn saved_routing_from_an_older_release_gains_asset_generation() {
        let root = scratch("migrate");
        std::fs::create_dir_all(&root).unwrap();
        let mut old = serde_json::to_value(Routing::default()).unwrap();
        old.as_object_mut().unwrap().remove("version");
        old["providers"]
            .as_array_mut()
            .unwrap()
            .retain(|p| p["id"] != "vercel_gateway");
        old["roles"]["asset_gen"]["provider"] = "".into();
        old["roles"]["asset_gen"]["model"] = "".into();
        old["roles"]["asset_gen"]["fallback"] = serde_json::json!([]);
        std::fs::write(root.join("routing.json"), old.to_string()).unwrap();

        let session = Session::new(&root).unwrap();
        let routing = lock(&session.routing).unwrap().clone();
        assert_eq!(routing.roles, Routing::default().roles);
        assert!(routing.provider("vercel_gateway").is_some());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn the_active_provider_is_saved_and_a_removed_one_keeps_the_rest() {
        let root = scratch("active");
        std::fs::create_dir_all(&root).unwrap();
        let session = Session::new(&root.join("config")).unwrap();
        let routing = Routing {
            active_provider: Some("openrouter".into()),
            ..Routing::default()
        };
        session.save_routing(routing).unwrap();
        session
            .create("product", "", "Routed", &root.join("projects"))
            .unwrap();
        let project =
            std::fs::read_to_string(root.join("projects/routed/project.motion.json")).unwrap();
        assert!(
            project.contains("openrouter/anthropic/claude-opus-5.6"),
            "{project}"
        );

        let file = root.join("config/routing.json");
        let saved = std::fs::read_to_string(&file).unwrap();
        assert!(saved.contains("\"active_provider\": \"openrouter\""));
        let mut stale: serde_json::Value = serde_json::from_str(&saved).unwrap();
        stale["active_provider"] = "gone".into();
        stale["roles"]["planner"]["model"] = "claude-sonnet-5-6".into();
        std::fs::write(&file, stale.to_string()).unwrap();

        let reopened = Session::new(&root.join("config")).unwrap();
        let routing = lock(&reopened.routing).unwrap().clone();
        assert_eq!(routing.active_provider, None);
        assert_eq!(
            routing.roles[&studio_agent::Role::Planner].model,
            "claude-sonnet-5-6"
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn routing_is_validated_and_holds_no_secrets() {
        let root = scratch("routing");
        let session = Session::new(&root).unwrap();
        let mut routing = Routing::default();
        routing.providers[2].base_url = "http://example.com/v1".into();
        assert!(session.save_routing(routing).is_err());

        session.save_routing(Routing::default()).unwrap();
        let saved = std::fs::read_to_string(root.join("routing.json")).unwrap();
        assert!(!saved.contains("api_key"));
        assert!(session.open_folder(root.clone()).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}
