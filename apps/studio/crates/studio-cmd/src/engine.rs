//! The project session: branches, history, selection and transactional bot turns.

use crate::apply::{NOT_DRAGGABLE, apply, fixed_on_sample, range};
use crate::asset::AssetStep;
use crate::command::{Command, CommandError};
use crate::diff::{DiffLine, diff};
use crate::modifiers;
use crate::script::{self, Diagnostic, Value};
use crate::verify::{VerifyReport, verify};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Instant;
use studio_db::seeds::Seed;
use studio_db::{BindingTarget, Document, History, SceneStore};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TurnStatus {
    Applied,
    Reverted,
    Undone,
    Rejected,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Thread {
    pub id: String,
    pub title: String,
}

/// What the agent carries forward from a turn beyond its prompt and reply.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct TurnMemory {
    /// Notes the user added while the turn ran.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steers: Vec<String>,
    /// Review findings, failed edits and why the turn stopped early.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub findings: Vec<String>,
    /// Prompt tokens the provider reported over the estimate for that request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token_ratio: Option<f64>,
}

impl TurnMemory {
    pub fn is_empty(&self) -> bool {
        self == &Self::default()
    }
}

/// The model's reasoning while it worked, kept short.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Thinking {
    pub text: String,
    pub ms: u64,
}

/// Who looked at a rendered frame.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PreviewViewer {
    /// The editing model.
    Model,
    /// The vision reviewer, for an editing model that cannot read images.
    Reviewer,
    Nobody,
}

/// A frame the agent rendered to look at its work.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PreviewShot {
    /// The frame shown, or the first one of a contact sheet.
    pub frame: u32,
    /// Every frame of a contact sheet, in reading order. Empty for a single still.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub frames: Vec<u32>,
    pub view: String,
    pub width: u32,
    pub height: u32,
    /// A small `data:` URL of the frame.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail: Option<String>,
    /// Unset until a model answered after receiving it, and on older turns.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub viewer: Option<PreviewViewer>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Turn {
    pub id: String,
    pub thread: String,
    pub branch: String,
    pub label: String,
    pub prompt: String,
    pub reply: String,
    pub status: TurnStatus,
    pub ops: Vec<String>,
    pub duration_ms: u64,
    pub provider: String,
    pub verify_source: String,
    pub verify: VerifyReport,
    pub file: String,
    pub added: usize,
    pub removed: usize,
    pub diff: Vec<DiffLine>,
    pub inverse: Vec<Command>,
    #[serde(default)]
    pub cost_usd: f64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub assets: Vec<AssetStep>,
    #[serde(default, skip_serializing_if = "TurnMemory::is_empty")]
    pub memory: TurnMemory,
    /// Why no model answered, when the built-in rules did instead.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub no_model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thinking: Option<Thinking>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub previews: Vec<PreviewShot>,
    /// Why nothing looked at the scene as the agent's edits left it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unreviewed: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub project_skills: Vec<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TurnRequest {
    pub thread: String,
    pub prompt: String,
    pub reply: String,
    pub commands: Vec<Command>,
    /// Short summary used in the history label.
    #[serde(default)]
    pub title: Option<String>,
    pub provider: String,
    pub verify_source: String,
    #[serde(default)]
    pub cost_usd: f64,
    #[serde(default)]
    pub assets: Vec<AssetStep>,
    #[serde(default)]
    pub memory: TurnMemory,
    #[serde(default)]
    pub no_model: Option<String>,
    #[serde(default)]
    pub thinking: Option<Thinking>,
    #[serde(default)]
    pub previews: Vec<PreviewShot>,
    #[serde(default)]
    pub unreviewed: Option<String>,
    #[serde(default)]
    pub project_skills: Vec<String>,
}

#[derive(Debug, Clone, PartialEq)]
struct TurnMark {
    id: String,
    before: TurnStatus,
    after: TurnStatus,
}

type Snapshots = History<Arc<SceneStore>, Option<TurnMark>>;

#[derive(Debug, Clone)]
struct Branch {
    store: Arc<SceneStore>,
    history: Snapshots,
}

#[derive(Debug, Clone, Serialize)]
pub struct Snapshot {
    pub document: Document,
    pub selection: Option<String>,
    pub branch: String,
    pub branches: Vec<String>,
    pub undo: Vec<String>,
    pub redo: Vec<String>,
    pub turns: Vec<Turn>,
    pub threads: Vec<Thread>,
    /// The main script on the `main` branch, used for editor gutters.
    pub base_script: String,
    pub hash: String,
    pub diagnostics: Vec<Diagnostic>,
}

pub struct Studio {
    branch: String,
    store: Arc<SceneStore>,
    history: Snapshots,
    others: BTreeMap<String, Branch>,
    branches: Vec<String>,
    base_script: String,
    selection: Option<String>,
    threads: Vec<Thread>,
    turns: Vec<Turn>,
    coalesce: Option<String>,
}

fn script_value_command(
    store: &mut SceneStore,
    target: &BindingTarget,
    value: &Value,
) -> Result<(), CommandError> {
    let number = |v: &Value| match v {
        Value::Num(n) => Ok(*n),
        _ => Err(CommandError::Invalid("expected a number".into())),
    };
    let param = |name: &str| serde_json::Value::String(name.to_string());
    let command = match target {
        BindingTarget::Material {
            material,
            param: name,
        } => Command::SetMaterialParam {
            material: material.clone(),
            param: serde_json::from_value(param(name))
                .map_err(|e| CommandError::Invalid(e.to_string()))?,
            value: match value {
                Value::Text(t) => serde_json::Value::String(t.clone()),
                other => number(other)?.into(),
            },
        },
        BindingTarget::Modifier {
            object,
            modifier,
            param,
        } => Command::SetModifierParam {
            object: object.clone(),
            modifier: modifier.clone(),
            param: param.clone(),
            value: number(value)?,
        },
        BindingTarget::Position { object } => {
            let Value::Vec3(position) = value else {
                return Err(CommandError::Invalid("expected [x, y, z]".into()));
            };
            Command::SetTransform {
                object: object.clone(),
                position: Some(*position),
                rotation: None,
                scale: None,
            }
        }
        BindingTarget::Light { light, param: name } => Command::SetLightParam {
            light: light.clone(),
            param: serde_json::from_value(param(name))
                .map_err(|e| CommandError::Invalid(e.to_string()))?,
            value: number(value)?,
        },
        BindingTarget::Camera {
            camera,
            param: name,
        } => Command::SetCameraParam {
            camera: camera.clone(),
            param: serde_json::from_value(param(name))
                .map_err(|e| CommandError::Invalid(e.to_string()))?,
            value: number(value)?,
        },
        BindingTarget::Post { param: name } => Command::SetPostParam {
            param: serde_json::from_value(param(name))
                .map_err(|e| CommandError::Invalid(e.to_string()))?,
            value: number(value)?.into(),
        },
        BindingTarget::Size { object, dim } => {
            let v = range(dim, number(value)?, 0.5, 5000.0)?;
            let size = store
                .object_mut(object)
                .and_then(|o| o.size_mm.as_mut())
                .ok_or_else(|| CommandError::UnknownObject(object.clone()))?;
            if dim == "radius" {
                size.diameter = v * 2.0;
            } else {
                size.height = v;
            }
            return Ok(());
        }
    };
    apply(store, &command).map(|_| ())
}

/// Stores a script and applies the bound values it now contains.
fn update_script(store: &mut SceneStore, file: &str, source: &str) -> Result<(), CommandError> {
    let before = store.clone();
    if !store.set_script(file, source.to_string()) {
        return Err(CommandError::UnknownScript(file.to_string()));
    }
    if !script::check_syntax(file, source).is_empty() {
        return Ok(());
    }
    if file == store.settings.main_script {
        modifiers::read(store, before.script(file).unwrap_or(""), source)?;
    }
    for binding in store.settings.bindings.clone() {
        if binding.script != file {
            continue;
        }
        let (Some(wanted), Some(now)) = (
            script::read(source, &binding),
            script::current(store, &binding.target),
        ) else {
            continue;
        };
        if !wanted.same(&now) {
            script_value_command(store, &binding.target, &wanted)?;
        }
    }
    script::sync(&before, store, Some(file));
    Ok(())
}

/// Applies one scene edit and keeps the scripts in step. Returns label and inverse.
fn edit(store: &mut SceneStore, command: &Command) -> Result<(String, Command), CommandError> {
    let before = store.clone();
    if let Command::UpdateSceneScript { file, source } = command {
        let previous = before
            .script(file)
            .ok_or_else(|| CommandError::UnknownScript(file.clone()))?
            .to_string();
        update_script(store, file, source)?;
        return Ok((
            format!("Edit {file}"),
            Command::UpdateSceneScript {
                file: file.clone(),
                source: previous,
            },
        ));
    }
    let applied = apply(store, command)?;
    script::sync(&before, store, None);
    modifiers::sync(&before, store);
    Ok((applied.label, applied.inverse))
}

fn valid_branch_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || "-_/".contains(c))
}

impl Studio {
    pub fn open(seed: Seed) -> Result<Self, CommandError> {
        let store = SceneStore::from_document(seed.document);
        let threads = seed
            .threads
            .into_iter()
            .map(serde_json::from_value)
            .collect::<Result<Vec<Thread>, _>>()
            .map_err(|e| CommandError::Invalid(e.to_string()))?;
        let turns = seed
            .turns
            .into_iter()
            .map(serde_json::from_value)
            .collect::<Result<Vec<Turn>, _>>()
            .map_err(|e| CommandError::Invalid(e.to_string()))?;

        let mut history = Snapshots::default();
        let mut oldest = store.clone();
        for turn in turns.iter().rev() {
            if turn.status != TurnStatus::Applied {
                continue;
            }
            for command in &turn.inverse {
                edit(&mut oldest, command)?;
            }
            let mark = TurnMark {
                id: turn.id.clone(),
                before: TurnStatus::Undone,
                after: TurnStatus::Applied,
            };
            history.record(turn.label.clone(), Arc::new(oldest.clone()), Some(mark));
        }

        let main_script_name = store.settings.main_script.clone();
        let mut branches = vec!["main".to_string()];
        let mut others = BTreeMap::new();
        let mut base_script = store
            .script(&main_script_name)
            .unwrap_or_default()
            .to_string();
        if seed.branch != "main" {
            branches.push(seed.branch.clone());
            let mut main = oldest.clone();
            if let Some(source) = seed.main_branch_script {
                base_script = source.clone();
                update_script(&mut main, &main_script_name, &source)?;
            }
            others.insert(
                "main".to_string(),
                Branch {
                    store: Arc::new(main),
                    history: Snapshots::default(),
                },
            );
        }

        Ok(Self {
            branch: seed.branch,
            selection: store.settings.default_selection.clone(),
            store: Arc::new(store),
            history,
            others,
            branches,
            base_script,
            threads,
            turns,
            coalesce: None,
        })
    }

    pub fn store(&self) -> &SceneStore {
        &self.store
    }

    pub fn branch(&self) -> &str {
        &self.branch
    }

    pub fn selection(&self) -> Option<&str> {
        self.selection.as_deref()
    }

    pub fn turns(&self) -> &[Turn] {
        &self.turns
    }

    fn prune_selection(&mut self) {
        if let Some(id) = &self.selection
            && self.store.object(id).is_none()
        {
            self.selection = None;
        }
    }

    pub fn snapshot(&self) -> Snapshot {
        let document = self.store.to_document();
        let diagnostics = document
            .scripts
            .iter()
            .flat_map(|s| script::check_syntax(&s.name, &s.source))
            .collect();
        Snapshot {
            document,
            selection: self.selection.clone(),
            branch: self.branch.clone(),
            branches: self.branches.clone(),
            undo: self.history.undo_labels(),
            redo: self.history.redo_labels(),
            turns: self.turns.clone(),
            threads: self.threads.clone(),
            base_script: self.base_script.clone(),
            hash: self.store.hash(),
            diagnostics,
        }
    }

    pub fn create_thread(&mut self, title: &str) -> String {
        let id = format!("thread_{}", self.threads.len() + 1);
        self.threads.push(Thread {
            id: id.clone(),
            title: title.to_string(),
        });
        id
    }

    fn set_status(&mut self, id: &str, status: TurnStatus) {
        if let Some(turn) = self.turns.iter_mut().find(|t| t.id == id) {
            turn.status = status;
        }
    }

    fn switch_to(&mut self, name: &str) -> Result<(), CommandError> {
        if name == self.branch {
            return Ok(());
        }
        let next = self
            .others
            .remove(name)
            .ok_or_else(|| CommandError::UnknownBranch(name.to_string()))?;
        let previous = Branch {
            store: std::mem::replace(&mut self.store, next.store),
            history: std::mem::replace(&mut self.history, next.history),
        };
        self.others.insert(
            std::mem::replace(&mut self.branch, name.to_string()),
            previous,
        );
        Ok(())
    }

    /// Runs one command. Consecutive calls sharing `coalesce` form one undo step.
    pub fn dispatch(
        &mut self,
        command: Command,
        coalesce: Option<&str>,
    ) -> Result<(), CommandError> {
        let key = coalesce.map(str::to_string);
        match &command {
            Command::SelectNode { object } => {
                if let Some(id) = object
                    && self.store.object(id).is_none()
                {
                    return Err(CommandError::UnknownObject(id.clone()));
                }
                self.selection = object.clone();
                return Ok(());
            }
            Command::SwitchBranch { name } => self.switch_to(name)?,
            Command::CreateBranch { name } => {
                if !valid_branch_name(name) {
                    return Err(CommandError::Invalid(
                        "branch names use a-z, 0-9, `-`, `_` and `/`".into(),
                    ));
                }
                if self.branches.contains(name) {
                    return Err(CommandError::Invalid(format!("branch {name} exists")));
                }
                self.others.insert(
                    name.clone(),
                    Branch {
                        store: self.store.clone(),
                        history: Snapshots::default(),
                    },
                );
                self.branches.push(name.clone());
                self.switch_to(name)?;
            }
            Command::RevertTurn { turn_id } => self.revert(turn_id)?,
            _ => {
                let mut fork = (*self.store).clone();
                let (label, _) = edit(&mut fork, &command)?;
                if fork.hash() == self.store.hash() {
                    return Ok(());
                }
                let merge =
                    key.is_some() && key == self.coalesce && self.history.last_label().is_some();
                let previous = std::mem::replace(&mut self.store, Arc::new(fork));
                if !merge {
                    self.history.record(label, previous, None);
                }
                self.coalesce = key;
                self.prune_selection();
                return Ok(());
            }
        }
        self.coalesce = None;
        self.prune_selection();
        Ok(())
    }

    fn revert(&mut self, turn_id: &str) -> Result<(), CommandError> {
        let turn = self
            .turns
            .iter()
            .find(|t| t.id == turn_id)
            .ok_or_else(|| CommandError::UnknownTurn(turn_id.to_string()))?;
        if turn.status != TurnStatus::Applied || turn.branch != self.branch {
            return Err(CommandError::Invalid(
                "only an applied turn on this branch can be reverted".into(),
            ));
        }
        let label = format!("Revert {}", turn.label);
        let inverse = turn.inverse.clone();
        let mut fork = (*self.store).clone();
        for command in &inverse {
            edit(&mut fork, command)?;
        }
        let previous = std::mem::replace(&mut self.store, Arc::new(fork));
        self.history.record(
            label,
            previous,
            Some(TurnMark {
                id: turn_id.to_string(),
                before: TurnStatus::Applied,
                after: TurnStatus::Reverted,
            }),
        );
        self.set_status(turn_id, TurnStatus::Reverted);
        Ok(())
    }

    pub fn undo(&mut self) -> Option<String> {
        let entry = self.history.undo(self.store.clone())?;
        self.store = entry.snapshot;
        if let Some(mark) = entry.meta {
            self.set_status(&mark.id, mark.before);
        }
        self.coalesce = None;
        self.prune_selection();
        Some(entry.label)
    }

    pub fn redo(&mut self) -> Option<String> {
        let entry = self.history.redo(self.store.clone())?;
        self.store = entry.snapshot;
        if let Some(mark) = entry.meta {
            self.set_status(&mark.id, mark.after);
        }
        self.coalesce = None;
        self.prune_selection();
        Some(entry.label)
    }

    /// Applies every command or none, verifies, and records a single undo step.
    pub fn run_turn(&mut self, request: TurnRequest) -> Turn {
        let started = Instant::now();
        let mut fork = (*self.store).clone();
        let mut ops = Vec::new();
        let mut inverse = Vec::new();
        let mut failure = None;
        for command in &request.commands {
            if !command.is_scene_edit() {
                failure = Some("only scene edits can run inside a turn".to_string());
                break;
            }
            if let Command::SetTransform { object, .. } = command
                && let Some(object) = fork.object(object)
                && !object.locked
                && fixed_on_sample(&fork, object)
            {
                failure = Some(format!("`{}` {NOT_DRAGGABLE}", object.name));
                break;
            }
            match edit(&mut fork, command) {
                Ok((label, undo)) => {
                    ops.push(label);
                    inverse.push(undo);
                }
                Err(error) => {
                    failure = Some(error.to_string());
                    break;
                }
            }
        }
        inverse.reverse();

        let report = verify(&fork);
        let changes = diff(&self.store, &fork);
        let changed = fork.hash() != self.store.hash();
        let status = if failure.is_some() || (changed && !report.passed) {
            TurnStatus::Rejected
        } else {
            TurnStatus::Applied
        };
        let summary = request
            .title
            .or_else(|| ops.first().cloned())
            .unwrap_or_else(|| "No scene changes".to_string());
        let reply = match (&failure, status) {
            (Some(error), _) => format!("Nothing was changed: {error}."),
            (None, TurnStatus::Rejected) => {
                "Nothing was changed: the edit failed scene checks.".to_string()
            }
            _ => request.reply,
        };
        let turn = Turn {
            id: format!("turn_{}", self.turns.len() + 1),
            thread: request.thread,
            branch: self.branch.clone(),
            label: format!("Bot: {summary}"),
            prompt: request.prompt,
            reply,
            status,
            ops,
            duration_ms: started.elapsed().as_millis() as u64,
            provider: request.provider,
            verify_source: request.verify_source,
            verify: report,
            file: self.store.settings.main_script.clone(),
            added: changes.added,
            removed: changes.removed,
            diff: changes.lines,
            inverse,
            cost_usd: request.cost_usd,
            assets: request.assets,
            memory: request.memory,
            no_model: request.no_model,
            thinking: request.thinking,
            previews: request.previews,
            unreviewed: request.unreviewed,
            project_skills: request.project_skills,
        };
        if status == TurnStatus::Applied && changed {
            let previous = std::mem::replace(&mut self.store, Arc::new(fork));
            self.history.record(
                turn.label.clone(),
                previous,
                Some(TurnMark {
                    id: turn.id.clone(),
                    before: TurnStatus::Undone,
                    after: TurnStatus::Applied,
                }),
            );
            self.coalesce = None;
            self.prune_selection();
        }
        self.turns.push(turn.clone());
        turn
    }

    /// Runs the checks on the current scene without changing it.
    pub fn verify(&self) -> VerifyReport {
        verify(&self.store)
    }
}

/// A copy of `store` with the commands applied.
pub fn fork(store: &SceneStore, commands: &[Command]) -> Result<SceneStore, CommandError> {
    let mut fork = store.clone();
    for command in commands {
        if !command.is_scene_edit() {
            return Err(CommandError::Invalid(
                "only scene edits can run inside a turn".into(),
            ));
        }
        edit(&mut fork, command)?;
    }
    Ok(fork)
}

/// Applies commands to a copy of `store` and runs the scene checks on the result.
pub fn preview(store: &SceneStore, commands: &[Command]) -> Result<VerifyReport, CommandError> {
    Ok(verify(&fork(store, commands)?))
}
