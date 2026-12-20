//! JSON Patch (RFC 6902) for streaming scenes, plus change classification
//! for incremental renderer updates.
//!
//! Agents stream a scene as a sequence of small patches:
//!
//! ```json
//! {"op": "add", "path": "/nodes/orb", "value": {"mesh": {"geometry": {"sphere": {}}}}}
//! {"op": "replace", "path": "/nodes/orb/transform/position", "value": [0, 1, 0]}
//! ```
//!
//! [`SceneStream`] applies each patch atomically, re-validates, and only
//! commits it if the result is still renderable, so a viewer always has a
//! valid scene to draw. Each committed patch reports a [`ChangeSet`] (what
//! kind of data changed, and which node/material ids) so the renderer can
//! update GPU state incrementally instead of rebuilding the scene.

use std::collections::BTreeSet;
use std::fmt;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::validate::{escape_pointer, validate_value, Issue, Mode, Report, Severity};
use crate::Scene;

/// One RFC 6902 operation.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
pub enum PatchOp {
    /// Add a member / insert into an array (`/-` appends). Replaces existing
    /// object members.
    Add {
        path: String,
        value: Value,
    },
    Remove {
        path: String,
    },
    Replace {
        path: String,
        value: Value,
    },
    Move {
        from: String,
        path: String,
    },
    Copy {
        from: String,
        path: String,
    },
    /// Assert a value (numbers compare numerically).
    Test {
        path: String,
        value: Value,
    },
}

impl PatchOp {
    pub fn path(&self) -> &str {
        match self {
            PatchOp::Add { path, .. }
            | PatchOp::Remove { path }
            | PatchOp::Replace { path, .. }
            | PatchOp::Move { path, .. }
            | PatchOp::Copy { path, .. }
            | PatchOp::Test { path, .. } => path,
        }
    }

    pub fn name(&self) -> &'static str {
        match self {
            PatchOp::Add { .. } => "add",
            PatchOp::Remove { .. } => "remove",
            PatchOp::Replace { .. } => "replace",
            PatchOp::Move { .. } => "move",
            PatchOp::Copy { .. } => "copy",
            PatchOp::Test { .. } => "test",
        }
    }
}

/// A patch document: an ordered list of operations.
pub type Patch = Vec<PatchOp>;

/// Why a patch could not be applied.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct PatchError {
    /// Index of the failing operation within the patch.
    pub op_index: usize,
    pub path: String,
    pub message: String,
    pub suggested_fix: String,
}

impl fmt::Display for PatchError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "patch op {} at {}: {} (fix: {})",
            self.op_index, self.path, self.message, self.suggested_fix
        )
    }
}

impl std::error::Error for PatchError {}

impl PatchError {
    pub fn to_issue(&self) -> Issue {
        Issue {
            severity: Severity::Error,
            code: "patch_failed".into(),
            path: self.path.clone(),
            message: format!("op {}: {}", self.op_index, self.message),
            suggested_fix: self.suggested_fix.clone(),
        }
    }
}

/// Parse a patch: a single operation object or an array of them.
pub fn parse_patch(json: &str) -> Result<Patch, PatchError> {
    let err = |message: String| {
        PatchError {
        op_index: 0,
        path: String::new(),
        message,
        suggested_fix: "send {\"op\":\"add\"|\"remove\"|\"replace\"|\"move\"|\"copy\"|\"test\",\"path\":\"/...\",...} or an array of them".into(),
    }
    };
    let v: Value = serde_json::from_str(json).map_err(|e| err(format!("not valid JSON: {e}")))?;
    match v {
        Value::Array(_) => serde_json::from_value(v).map_err(|e| err(e.to_string())),
        _ => serde_json::from_value::<PatchOp>(v)
            .map(|op| vec![op])
            .map_err(|e| err(e.to_string())),
    }
}

/// Split a JSON Pointer into unescaped tokens.
pub fn parse_pointer(ptr: &str) -> Result<Vec<String>, String> {
    if ptr.is_empty() {
        return Ok(Vec::new());
    }
    if !ptr.starts_with('/') {
        return Err(format!("JSON Pointer `{ptr}` must start with '/'"));
    }
    Ok(ptr[1..]
        .split('/')
        .map(|t| t.replace("~1", "/").replace("~0", "~"))
        .collect())
}

/// Apply a patch atomically: on error `doc` is left untouched.
pub fn apply_patch(doc: &mut Value, patch: &[PatchOp]) -> Result<(), PatchError> {
    let mut work = doc.clone();
    for (i, op) in patch.iter().enumerate() {
        apply_op(&mut work, op).map_err(|(message, suggested_fix)| PatchError {
            op_index: i,
            path: op.path().to_string(),
            message,
            suggested_fix,
        })?;
    }
    *doc = work;
    Ok(())
}

type OpResult<T> = Result<T, (String, String)>;

fn tokens(ptr: &str) -> OpResult<Vec<String>> {
    parse_pointer(ptr).map_err(|m| (m, format!("use \"/{}\"", ptr.trim_start_matches('/'))))
}

fn apply_op(doc: &mut Value, op: &PatchOp) -> OpResult<()> {
    match op {
        PatchOp::Add { path, value } => add(doc, &tokens(path)?, value.clone()),
        PatchOp::Remove { path } => remove(doc, &tokens(path)?).map(drop),
        PatchOp::Replace { path, value } => {
            let t = tokens(path)?;
            let slot = get_mut(doc, &t)?;
            *slot = value.clone();
            Ok(())
        }
        PatchOp::Move { from, path } => {
            if path.starts_with(&format!("{from}/")) {
                return Err((
                    format!("cannot move `{from}` into its own child `{path}`"),
                    "move it to a location outside itself".into(),
                ));
            }
            if from == path {
                return Ok(());
            }
            let v = remove(doc, &tokens(from)?)?;
            add(doc, &tokens(path)?, v)
        }
        PatchOp::Copy { from, path } => {
            let v = get_mut(doc, &tokens(from)?)?.clone();
            add(doc, &tokens(path)?, v)
        }
        PatchOp::Test { path, value } => {
            let actual = get_mut(doc, &tokens(path)?)?;
            if json_eq(actual, value) {
                Ok(())
            } else {
                // Not `{actual}`: `Value`'s `Display` also links serde_json's
                // pretty printer into every bundle.
                let json = |v: &Value| serde_json::to_string(v).unwrap_or_default();
                Err((
                    format!(
                        "test failed: value is {}, expected {}",
                        json(actual),
                        json(value)
                    ),
                    "re-read the current scene and rebase the patch on it".into(),
                ))
            }
        }
    }
}

fn display(tokens: &[String]) -> String {
    tokens
        .iter()
        .map(|t| format!("/{}", escape_pointer(t)))
        .collect()
}

fn get_mut<'a>(doc: &'a mut Value, tokens: &[String]) -> OpResult<&'a mut Value> {
    let mut cur = doc;
    for (depth, t) in tokens.iter().enumerate() {
        let here = display(&tokens[..depth]);
        cur = match cur {
            Value::Object(map) => {
                if !map.contains_key(t) {
                    let keys: Vec<&str> = map.keys().map(String::as_str).collect();
                    let fix = match crate::did_you_mean(t, keys.iter().copied()) {
                        Some(s) => format!("did you mean `{here}/{}`?", escape_pointer(s)),
                        None => format!("add it first with {{\"op\":\"add\",\"path\":\"{here}/{}\",\"value\":...}}", escape_pointer(t)),
                    };
                    return Err((
                        format!("`{}` does not exist", display(&tokens[..=depth])),
                        fix,
                    ));
                }
                map.get_mut(t).expect("checked")
            }
            Value::Array(arr) => {
                let len = arr.len();
                let idx = array_index(t, len, false)?;
                &mut arr[idx]
            }
            other => {
                return Err((
                    format!("`{here}` is {}, not an object or array", kind(other)),
                    "patch the parent value instead".into(),
                ));
            }
        };
    }
    Ok(cur)
}

fn array_index(t: &str, len: usize, allow_end: bool) -> OpResult<usize> {
    if allow_end && t == "-" {
        return Ok(len);
    }
    let valid =
        !t.is_empty() && t.chars().all(|c| c.is_ascii_digit()) && (t == "0" || !t.starts_with('0'));
    let idx: usize = if valid {
        t.parse().unwrap_or(usize::MAX)
    } else {
        usize::MAX
    };
    let max = if allow_end {
        len
    } else {
        len.saturating_sub(1)
    };
    if idx == usize::MAX || idx > max || (!allow_end && len == 0) {
        let fix = if allow_end {
            format!("use an index 0..={len} or \"-\" to append")
        } else {
            format!("use an index 0..{len}")
        };
        return Err((
            format!("array index `{t}` is out of bounds (length {len})"),
            fix,
        ));
    }
    Ok(idx)
}

fn kind(v: &Value) -> &'static str {
    match v {
        Value::Null => "null",
        Value::Bool(_) => "a boolean",
        Value::Number(_) => "a number",
        Value::String(_) => "a string",
        Value::Array(_) => "an array",
        Value::Object(_) => "an object",
    }
}

fn add(doc: &mut Value, tokens: &[String], value: Value) -> OpResult<()> {
    let Some((last, parent)) = tokens.split_last() else {
        *doc = value;
        return Ok(());
    };
    match get_mut(doc, parent)? {
        Value::Object(map) => {
            map.insert(last.clone(), value);
            Ok(())
        }
        Value::Array(arr) => {
            let idx = array_index(last, arr.len(), true)?;
            arr.insert(idx, value);
            Ok(())
        }
        other => Err((
            format!(
                "cannot add into `{}`: it is {}",
                display(parent),
                kind(other)
            ),
            "add to an object or array".into(),
        )),
    }
}

fn remove(doc: &mut Value, tokens: &[String]) -> OpResult<Value> {
    let Some((last, parent)) = tokens.split_last() else {
        return Err((
            "cannot remove the document root".into(),
            "replace the root with {} instead".into(),
        ));
    };
    match get_mut(doc, parent)? {
        Value::Object(map) => map.remove(last).ok_or_else(|| {
            (
                format!("`{}` does not exist", display(tokens)),
                "nothing to remove; skip this op".into(),
            )
        }),
        Value::Array(arr) => {
            let idx = array_index(last, arr.len(), false)?;
            Ok(arr.remove(idx))
        }
        other => Err((
            format!("`{}` is {}", display(parent), kind(other)),
            "remove from an object or array".into(),
        )),
    }
}

/// JSON equality where numbers compare numerically (RFC 6902 `test`).
fn json_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(a, b)| json_eq(a, b))
        }
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len()
                && x.iter()
                    .all(|(k, v)| y.get(k).is_some_and(|w| json_eq(v, w)))
        }
        _ => a == b,
    }
}

// ---------------------------------------------------------------------------
// Change classification
// ---------------------------------------------------------------------------

/// Bit set of what a patch touched, so the renderer can do the minimum work.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize, JsonSchema)]
pub struct Dirty(pub u16);

impl Dirty {
    pub const NONE: Dirty = Dirty(0);
    /// Node transforms/visibility/opacity: update the instance/uniform buffer only.
    pub const TRANSFORM: Dirty = Dirty(1 << 0);
    /// Material parameters: update material uniforms (no pipeline rebuild).
    pub const MATERIAL: Dirty = Dirty(1 << 1);
    /// Geometry, instances, text glyphs or particles: rebuild those buffers.
    pub const GEOMETRY: Dirty = Dirty(1 << 2);
    /// Nodes added/removed/re-parented: update the scene graph and batches.
    pub const STRUCTURE: Dirty = Dirty(1 << 3);
    pub const CAMERA: Dirty = Dirty(1 << 4);
    pub const LIGHTING: Dirty = Dirty(1 << 5);
    /// Environment, background or post FX.
    pub const ENVIRONMENT: Dirty = Dirty(1 << 6);
    /// Main timeline or clips: recompile animation tracks.
    pub const TIMELINE: Dirty = Dirty(1 << 7);
    pub const STATE_MACHINE: Dirty = Dirty(1 << 8);
    /// Export targets only: nothing to redraw.
    pub const EXPORT: Dirty = Dirty(1 << 9);
    /// Canvas size/fps: resize render targets.
    pub const CANVAS: Dirty = Dirty(1 << 10);
    pub const ALL: Dirty = Dirty(u16::MAX);

    pub fn contains(self, other: Dirty) -> bool {
        self.0 & other.0 == other.0
    }

    /// True if any flag in `other` is set.
    pub fn intersects(self, other: Dirty) -> bool {
        self.0 & other.0 != 0
    }

    pub fn is_empty(self) -> bool {
        self.0 == 0
    }
}

impl std::ops::BitOr for Dirty {
    type Output = Dirty;
    fn bitor(self, rhs: Dirty) -> Dirty {
        Dirty(self.0 | rhs.0)
    }
}

impl std::ops::BitOrAssign for Dirty {
    fn bitor_assign(&mut self, rhs: Dirty) {
        self.0 |= rhs.0;
    }
}

/// What a committed patch changed. Ids are stable across patches, so the
/// renderer can keep GPU resources keyed by id and touch only these.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
pub struct ChangeSet {
    pub dirty: Dirty,
    pub nodes: BTreeSet<String>,
    pub materials: BTreeSet<String>,
}

impl ChangeSet {
    /// Classify a patch by the paths it touches.
    pub fn from_patch(patch: &[PatchOp]) -> ChangeSet {
        let mut cs = ChangeSet::default();
        for op in patch {
            if matches!(op, PatchOp::Test { .. }) {
                continue;
            }
            cs.touch(op.path());
            if let PatchOp::Move { from, .. } = op {
                cs.touch(from);
            }
        }
        cs
    }

    fn touch(&mut self, path: &str) {
        let Ok(t) = parse_pointer(path) else {
            self.dirty |= Dirty::ALL;
            return;
        };
        let t: Vec<&str> = t.iter().map(String::as_str).collect();
        let d = match t.as_slice() {
            [] => Dirty::ALL,
            ["nodes"] => Dirty::STRUCTURE | Dirty::GEOMETRY | Dirty::MATERIAL | Dirty::TRANSFORM,
            ["nodes", id, rest @ ..] => {
                self.nodes.insert(id.to_string());
                match rest {
                    [] | ["parent", ..] => {
                        Dirty::STRUCTURE | Dirty::GEOMETRY | Dirty::MATERIAL | Dirty::TRANSFORM
                    }
                    ["transform", ..]
                    | ["visible", ..]
                    | ["opacity", ..]
                    | ["interactive", ..]
                    | ["color", ..] => Dirty::TRANSFORM,
                    ["follow" | "show_when" | "plant", ..] => Dirty::TIMELINE | Dirty::TRANSFORM,
                    ["ik" | "constrain", ..] => Dirty::TRANSFORM,
                    ["mesh" | "text", "material", ..] => Dirty::MATERIAL,
                    ["use" | "params" | "with" | "repeat", ..] => {
                        Dirty::STRUCTURE | Dirty::GEOMETRY | Dirty::MATERIAL | Dirty::TRANSFORM
                    }
                    _ => Dirty::GEOMETRY,
                }
            }
            ["prefabs", ..] => {
                Dirty::STRUCTURE | Dirty::GEOMETRY | Dirty::MATERIAL | Dirty::TRANSFORM
            }
            ["paths" | "signals", ..] => Dirty::TIMELINE,
            ["materials", rest @ ..] => {
                if let Some(name) = rest.first() {
                    self.materials.insert(name.to_string());
                }
                Dirty::MATERIAL
            }
            ["textures", ..] => Dirty::MATERIAL,
            ["camera", ..] => Dirty::CAMERA,
            ["shots", ..] => Dirty::CAMERA,
            ["lighting", ..] => Dirty::LIGHTING,
            // Changes how every color is read: rebuild everything.
            ["post", "color_management", ..] => Dirty::ALL,
            ["environment", ..] | ["post", ..] => Dirty::ENVIRONMENT,
            ["timeline", ..] | ["clips", ..] => Dirty::TIMELINE,
            ["state_machines", ..] => Dirty::STATE_MACHINE,
            ["exports", ..] => Dirty::EXPORT,
            ["canvas", ..] => Dirty::CANVAS,
            ["seed", ..] => Dirty::GEOMETRY | Dirty::ENVIRONMENT,
            ["version", ..] | ["meta", ..] => Dirty::NONE,
            _ => Dirty::ALL,
        };
        self.dirty |= d;
    }
}

// ---------------------------------------------------------------------------
// Streaming
// ---------------------------------------------------------------------------

/// Canonical JSON for a scene. Goes through text so `f32` values keep their
/// shortest form (`0.1`, not `0.10000000149011612`).
fn canonical(scene: &Scene) -> Value {
    let text = serde_json::to_string(scene).expect("scene serializes");
    serde_json::from_str(&text).expect("serialized scene parses")
}

/// An `f32` as the canonical document writes it (shortest form).
fn canonical_f32(x: f32) -> Value {
    serde_json::from_str(&serde_json::to_string(&x).expect("finite"))
        .expect("serialized number parses")
}

const TRANSFORM_FIELDS: [&str; 3] = ["position", "rotation", "scale"];

/// A patch op that sets a node's position, rotation or scale: `replace` /
/// `add` of `/nodes/<id>/transform/<field>` with 3 numbers, or `replace` of
/// component `/0`..`/2`. Returns the node id, field index, first component
/// (0 for a whole vector), the values and how many of them to write.
fn transform_edit(op: &PatchOp) -> Option<(&str, usize, usize, [f32; 3], usize)> {
    let (path, value, add) = match op {
        PatchOp::Replace { path, value } => (path, value, false),
        PatchOp::Add { path, value } => (path, value, true),
        _ => return None,
    };
    let (id, rest) = path.strip_prefix("/nodes/")?.split_once("/transform/")?;
    // Escaped ids (`~0`, `~1`) take the full path.
    if id.is_empty() || id.contains(['~', '/']) {
        return None;
    }
    let (field, comp) = rest.split_once('/').unwrap_or((rest, ""));
    let field = TRANSFORM_FIELDS.iter().position(|n| *n == field)?;
    // Finite and well inside f32 range, so validation could not object.
    let num = |v: &Value| v.as_f64().filter(|x| x.abs() < 1e30).map(|x| x as f32);
    let (first, values, n) = match comp {
        "" => {
            let a = value.as_array()?;
            (a.len() == 3).then_some(())?;
            (0, [num(&a[0])?, num(&a[1])?, num(&a[2])?], 3)
        }
        // `add` at an array index inserts (RFC 6902): full path.
        _ if add => return None,
        "0" | "1" | "2" => (comp.parse().ok()?, [num(value)?, 0.0, 0.0], 1),
        _ => return None,
    };
    Some((id, field, first, values, n))
}

/// A part of the scene that parses on its own, for [`SceneStream`]'s local
/// fast path.
#[derive(Debug, Clone, PartialEq)]
enum Unit {
    Node(String),
    Material(String),
    Section(&'static str),
}

/// Top-level fields that are plain structs (always serialized).
const SECTIONS: [&str; 6] = [
    "camera",
    "lighting",
    "environment",
    "post",
    "canvas",
    "timeline",
];

impl Unit {
    fn pointer(&self) -> String {
        match self {
            Unit::Node(id) => format!("/nodes/{}", escape_pointer(id)),
            Unit::Material(id) => format!("/materials/{}", escape_pointer(id)),
            Unit::Section(key) => format!("/{key}"),
        }
    }

    fn canonical(&self, scene: &Scene) -> Value {
        fn text<T: Serialize>(v: &T) -> Value {
            let text = serde_json::to_string(v).expect("scene part serializes");
            serde_json::from_str(&text).expect("serialized part parses")
        }
        match self {
            Unit::Node(id) => text(&scene.nodes[id]),
            Unit::Material(id) => text(&scene.materials[id]),
            Unit::Section("camera") => text(&scene.camera),
            Unit::Section("lighting") => text(&scene.lighting),
            Unit::Section("environment") => text(&scene.environment),
            Unit::Section("post") => text(&scene.post),
            Unit::Section("canvas") => text(&scene.canvas),
            Unit::Section(_) => text(&scene.timeline),
        }
    }
}

/// A parsed [`Unit`], swapped in and out of the typed scene.
enum Part {
    Node(String, Box<crate::Node>),
    Material(String, Box<crate::Material>),
    Camera(Box<crate::Camera>),
    Lighting(Box<crate::Lighting>),
    Environment(Box<crate::Environment>),
    Post(Box<crate::PostFx>),
    Canvas(Box<crate::Canvas>),
    Timeline(Box<crate::Timeline>),
}

impl Part {
    fn parse(unit: &Unit, v: &Value) -> Option<Part> {
        fn de<T: serde::de::DeserializeOwned>(v: &Value) -> Option<Box<T>> {
            crate::value_de::from_value(v).ok().map(Box::new)
        }
        Some(match unit {
            Unit::Node(id) => Part::Node(id.clone(), de(v)?),
            Unit::Material(id) => Part::Material(id.clone(), de(v)?),
            Unit::Section("camera") => Part::Camera(de(v)?),
            Unit::Section("lighting") => Part::Lighting(de(v)?),
            Unit::Section("environment") => Part::Environment(de(v)?),
            Unit::Section("post") => Part::Post(de(v)?),
            Unit::Section("canvas") => Part::Canvas(de(v)?),
            Unit::Section(_) => Part::Timeline(de(v)?),
        })
    }

    /// Exchange with the scene's copy (twice restores it).
    fn swap(&mut self, scene: &mut Scene) {
        use std::mem::swap;
        match self {
            Part::Node(id, n) => swap(scene.nodes.get_mut(id).expect("checked"), n),
            Part::Material(id, m) => swap(scene.materials.get_mut(id).expect("checked"), m),
            Part::Camera(c) => swap(&mut scene.camera, c),
            Part::Lighting(l) => swap(&mut scene.lighting, l),
            Part::Environment(e) => swap(&mut scene.environment, e),
            Part::Post(p) => swap(&mut scene.post, p),
            Part::Canvas(c) => swap(&mut scene.canvas, c),
            Part::Timeline(t) => swap(&mut scene.timeline, t),
        }
    }
}

/// The unit an op stays inside, and the op relative to that unit. Ops that
/// add, remove or replace a whole unit, or reach outside one, are `None`.
fn local_op(op: &PatchOp, scene: &Scene) -> Option<(Unit, PatchOp)> {
    let split = |path: &str| -> Option<(Unit, String)> {
        let rest = path.strip_prefix('/')?;
        let (head, rest) = rest.split_once('/')?;
        let (unit, rest) = match head {
            "nodes" | "materials" => {
                let (id, rest) = rest.split_once('/')?;
                let id = id.replace("~1", "/").replace("~0", "~");
                let unit = if head == "nodes" {
                    scene.nodes.contains_key(&id).then_some(Unit::Node(id))?
                } else {
                    scene
                        .materials
                        .contains_key(&id)
                        .then_some(Unit::Material(id))?
                };
                (unit, rest)
            }
            _ => (Unit::Section(SECTIONS.iter().find(|k| **k == head)?), rest),
        };
        Some((unit, format!("/{rest}")))
    };
    let (unit, path) = split(op.path())?;
    let local = match op {
        PatchOp::Add { value, .. } => PatchOp::Add {
            path,
            value: value.clone(),
        },
        PatchOp::Remove { .. } => PatchOp::Remove { path },
        PatchOp::Replace { value, .. } => PatchOp::Replace {
            path,
            value: value.clone(),
        },
        PatchOp::Test { value, .. } => PatchOp::Test {
            path,
            value: value.clone(),
        },
        PatchOp::Move { from, .. } | PatchOp::Copy { from, .. } => {
            let (from_unit, from) = split(from)?;
            (from_unit == unit).then_some(())?;
            match op {
                PatchOp::Move { .. } => PatchOp::Move { from, path },
                _ => PatchOp::Copy { from, path },
            }
        }
    };
    Some((unit, local))
}

/// Result of a committed patch.
#[derive(Debug, Clone, PartialEq)]
pub struct Applied {
    /// Incremented on every committed patch.
    pub revision: u64,
    pub changes: ChangeSet,
    /// Non-fatal issues in the new scene (e.g. references not yet written).
    pub report: Report,
}

/// Holds the current document and the last renderable scene while an agent
/// streams patches.
///
/// After every committed patch the document is re-serialized from the typed
/// scene, so defaults are materialized: an agent can `replace`
/// `/nodes/<id>/transform/position` right after adding an empty node.
#[derive(Debug, Clone)]
pub struct SceneStream {
    doc: Value,
    scene: Scene,
    mode: Mode,
    revision: u64,
    /// Report of the last full validation (reused by transform-only patches,
    /// which cannot change it).
    report: Report,
}

impl Default for SceneStream {
    fn default() -> Self {
        Self::new()
    }
}

impl SceneStream {
    /// Start from an empty scene. The document is normalized (all top-level
    /// maps present) so patches like `add /nodes/<id>` work immediately.
    pub fn new() -> Self {
        let scene = Scene::default();
        Self {
            doc: canonical(&scene),
            report: crate::validate_scene(&scene, Mode::Streaming),
            scene,
            mode: Mode::Streaming,
            revision: 0,
        }
    }

    /// Start from an existing document (validated in streaming mode and
    /// normalized).
    pub fn from_value(value: &Value) -> Result<Self, Report> {
        let v = validate_value(value, Mode::Streaming);
        match (v.scene, v.report.is_ok()) {
            (Some(scene), true) => Ok(Self {
                doc: canonical(&scene),
                scene,
                mode: Mode::Streaming,
                revision: 0,
                report: v.report,
            }),
            _ => Err(v.report),
        }
    }

    /// Validate committed states with this mode (default: streaming).
    pub fn with_mode(mut self, mode: Mode) -> Self {
        self.mode = mode;
        self.report = crate::validate_scene(&self.scene, mode);
        self
    }

    pub fn scene(&self) -> &Scene {
        &self.scene
    }

    pub fn document(&self) -> &Value {
        &self.doc
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    /// Apply a patch atomically. If it fails to apply or would make the scene
    /// unrenderable, nothing changes and the report explains why (with fixes).
    pub fn apply(&mut self, patch: &[PatchOp]) -> Result<Applied, Report> {
        if let Some(applied) = self.apply_transforms(patch) {
            return Ok(applied);
        }
        if let Some(result) = self.apply_local(patch) {
            return result;
        }
        self.apply_full(patch)
    }

    /// Apply to a copy of the document, re-validate and re-normalize.
    fn apply_full(&mut self, patch: &[PatchOp]) -> Result<Applied, Report> {
        let mut next = self.doc.clone();
        if let Err(e) = apply_patch(&mut next, patch) {
            return Err(Report {
                issues: vec![e.to_issue()],
            });
        }
        let v = validate_value(&next, self.mode);
        match v.scene {
            Some(scene) if v.report.is_ok() => {
                self.doc = canonical(&scene);
                self.scene = scene;
                self.revision += 1;
                self.report = v.report.clone();
                Ok(Applied {
                    revision: self.revision,
                    changes: ChangeSet::from_patch(patch),
                    report: v.report,
                })
            }
            _ => Err(v.report),
        }
    }

    /// Fast path for patches that only set node positions, rotations or
    /// scales (`replace` / `add` of `/nodes/<id>/transform/<field>`, or
    /// `replace` of one component): no document clone, re-parse or
    /// re-validation, since finite values there cannot change the report
    /// (a zero scale, which warns, takes the full path). Returns `None`, with
    /// nothing changed, for anything else.
    fn apply_transforms(&mut self, patch: &[PatchOp]) -> Option<Applied> {
        if patch.is_empty() {
            return None;
        }
        // Check every op before touching anything, so a patch applies whole.
        for op in patch {
            let (id, field, _, values, n) = transform_edit(op)?;
            let t = &self.scene.nodes.get(id)?.transform;
            if field == 2 && (t.scale.contains(&0.0) || values[..n].contains(&0.0)) {
                return None;
            }
        }
        for op in patch {
            let (id, field, first, values, n) = transform_edit(op)?;
            let t = &mut self.scene.nodes.get_mut(id)?.transform;
            let v = match field {
                0 => &mut t.position,
                1 => &mut t.rotation,
                _ => &mut t.scale,
            };
            v[first..first + n].copy_from_slice(&values[..n]);
            // Keep the document canonical (the f32 values' shortest form).
            self.doc["nodes"][id]["transform"][TRANSFORM_FIELDS[field]] =
                Value::Array(v.iter().map(|&x| canonical_f32(x)).collect());
        }
        self.revision += 1;
        Some(Applied {
            revision: self.revision,
            changes: ChangeSet::from_patch(patch),
            report: self.report.clone(),
        })
    }

    /// Fast path for patches that stay inside existing parts of the scene
    /// (one node's fields, one material, or a field of the camera, lighting,
    /// environment, post, canvas or timeline): only those parts are cloned,
    /// patched, parsed and re-serialized. The whole scene is still
    /// validated, so the result and report match the full path. Returns
    /// `None`, with nothing changed, when the full path must decide (other
    /// paths, or a patch that fails to apply or parse).
    fn apply_local(&mut self, patch: &[PatchOp]) -> Option<Result<Applied, Report>> {
        let mut units: Vec<(Unit, Vec<PatchOp>)> = Vec::new();
        for op in patch {
            let (unit, local) = local_op(op, &self.scene)?;
            match units.iter_mut().find(|(u, _)| *u == unit) {
                Some((_, ops)) => ops.push(local),
                None => units.push((unit, vec![local])),
            }
        }
        if units.is_empty() {
            return None;
        }
        let mut parts = Vec::with_capacity(units.len());
        for (unit, ops) in &units {
            let mut doc = self.doc.pointer(&unit.pointer())?.clone();
            apply_patch(&mut doc, ops).ok()?;
            parts.push(Part::parse(unit, &doc)?);
        }
        for part in &mut parts {
            part.swap(&mut self.scene);
        }
        let report = crate::validate_scene(&self.scene, self.mode);
        if !report.is_ok() {
            for part in &mut parts {
                part.swap(&mut self.scene);
            }
            return Some(Err(report));
        }
        for (unit, _) in &units {
            if let Some(slot) = self.doc.pointer_mut(&unit.pointer()) {
                *slot = unit.canonical(&self.scene);
            }
        }
        self.revision += 1;
        self.report = report.clone();
        Some(Ok(Applied {
            revision: self.revision,
            changes: ChangeSet::from_patch(patch),
            report,
        }))
    }

    /// Parse and apply one patch given as JSON text (e.g. one NDJSON line).
    pub fn apply_str(&mut self, json: &str) -> Result<Applied, Report> {
        let patch = parse_patch(json).map_err(|e| Report {
            issues: vec![e.to_issue()],
        })?;
        self.apply(&patch)
    }

    /// Strict validation of the current scene, for when the agent says it is
    /// done.
    pub fn finalize(&self) -> Report {
        crate::validate_scene(&self.scene, Mode::Final)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn ops(v: Value) -> Patch {
        serde_json::from_value(v).unwrap()
    }

    #[test]
    fn transform_patches_match_the_full_path() {
        let scene = json!({"nodes": {
            "a": {"mesh": {"geometry": {"box": {}}}},
            "b": {"parent": "a", "transform": {"position": [1, 2, 3], "scale": [2, 2, 2]}}
        }});
        let patches = [
            json!([{"op": "replace", "path": "/nodes/a/transform/position", "value": [0.1, -2, 3.25]}]),
            json!([
                {"op": "replace", "path": "/nodes/b/transform/rotation/1", "value": 45.5},
                {"op": "add", "path": "/nodes/a/transform/scale", "value": [1.5, 1, 0.3]},
                {"op": "replace", "path": "/nodes/b/transform/position/2", "value": 7}
            ]),
        ];
        let mut fast = SceneStream::from_value(&scene).unwrap();
        let mut full = fast.clone();
        for p in &patches {
            let p = ops(p.clone());
            assert!(fast.apply_transforms(&p).is_some(), "fast path taken");
            let b = full.apply_full(&p).unwrap();
            assert_eq!(fast.revision(), b.revision);
            assert_eq!(fast.document(), full.document());
            assert_eq!(fast.scene(), full.scene());
            assert_eq!(ChangeSet::from_patch(&p).dirty, Dirty::TRANSFORM);
        }
    }

    /// Every kind of unit: nodes, materials, sections and a track.
    fn mixed_scene() -> Value {
        json!({
            "materials": {"red": {"color": "#ff0000"}, "steel": {"preset": "chrome"}},
            "camera": {"position": [0, 2, 8]},
            "nodes": {
                "a": {"mesh": {"geometry": {"box": {}}, "material": "red"}},
                "b": {"parent": "a", "text": {"content": "hi"}}
            },
            "timeline": {"duration": 2, "tracks": {"t": {"target": "a", "property": "opacity",
                "keyframes": [{"t": 0, "value": 0}, {"t": 1, "value": 1}]}}}
        })
    }

    #[test]
    fn local_patches_match_the_full_path() {
        let scene = mixed_scene();
        let patches = [
            json!([{"op": "replace", "path": "/camera/position", "value": [1, 2.5, 9]}]),
            json!([{"op": "replace", "path": "/materials/red/color", "value": "#00ff00"}]),
            json!([{"op": "add", "path": "/materials/steel/roughness", "value": 0.25}]),
            json!([{"op": "replace", "path": "/nodes/a/mesh/geometry", "value": {"torus": {"tube": 0.1}}}]),
            json!([
                {"op": "test", "path": "/nodes/b/text/content", "value": "hi"},
                {"op": "replace", "path": "/nodes/b/text/content", "value": "there"},
                {"op": "add", "path": "/nodes/a/opacity", "value": 0.5},
                {"op": "replace", "path": "/timeline/tracks/t/keyframes/1/value", "value": 0.75}
            ]),
            json!([{"op": "replace", "path": "/lighting/rig", "value": "studio_soft"}]),
            json!([{"op": "copy", "from": "/nodes/a/transform/position", "path": "/nodes/a/transform/scale"}]),
            json!([{"op": "remove", "path": "/nodes/b/parent"}]),
        ];
        let mut fast = SceneStream::from_value(&scene).unwrap();
        let mut full = fast.clone();
        for p in &patches {
            let p = ops(p.clone());
            let a = fast.apply_local(&p).expect("local path taken").unwrap();
            let b = full.apply_full(&p).unwrap();
            assert_eq!(a, b, "{p:?}");
            assert_eq!(fast.document(), full.document(), "{p:?}");
            assert_eq!(fast.scene(), full.scene(), "{p:?}");
        }
    }

    /// A semantic error is reported the same way and changes nothing. The
    /// lean player's validator doesn't range-check opacity.
    #[cfg(feature = "authoring")]
    #[test]
    fn local_semantic_errors_match_the_full_path() {
        let mut fast = SceneStream::from_value(&mixed_scene()).unwrap();
        let mut full = fast.clone();
        let bad = ops(json!([{"op": "add", "path": "/nodes/a/opacity", "value": 3}]));
        let before = fast.clone();
        let a = fast
            .apply_local(&bad)
            .expect("local path taken")
            .unwrap_err();
        assert_eq!(a, full.apply_full(&bad).unwrap_err());
        assert_eq!(fast.document(), before.document());
        assert_eq!(fast.scene(), before.scene());
        assert_eq!(fast.revision(), before.revision());
    }

    /// Every part of every example parses on its own the way it does inside
    /// the whole document.
    #[test]
    fn example_parts_round_trip_through_the_local_path() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples");
        let mut files: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| Some(e.ok()?.path()))
            .filter(|p| p.extension().is_some_and(|e| e == "json"))
            .collect();
        files.sort();
        let mut checked = 0;
        for file in files {
            let doc: Value =
                serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
            let Ok(stream) = SceneStream::from_value(&doc) else {
                continue;
            };
            let d = stream.document();
            let mut paths: Vec<String> = SECTIONS
                .iter()
                .flat_map(|k| {
                    d[k].as_object()
                        .into_iter()
                        .flat_map(move |o| o.keys().map(move |f| format!("/{k}/{f}")))
                })
                .collect();
            for (kind, map) in [("nodes", &d["nodes"]), ("materials", &d["materials"])] {
                for (id, v) in map.as_object().into_iter().flatten() {
                    for f in v.as_object().into_iter().flat_map(|o| o.keys()) {
                        paths.push(format!("/{kind}/{id}/{f}"));
                    }
                }
            }
            // A deterministic sample keeps the big films quick.
            let step = paths.len().div_ceil(24).max(1);
            for path in paths.iter().step_by(step) {
                let value = d.pointer(path).unwrap().clone();
                let p = vec![PatchOp::Replace {
                    path: path.clone(),
                    value,
                }];
                let (mut fast, mut full) = (stream.clone(), stream.clone());
                let a = fast
                    .apply_local(&p)
                    .unwrap_or_else(|| panic!("{}: {path}", file.display()));
                assert_eq!(a, full.apply_full(&p), "{}: {path}", file.display());
                assert_eq!(
                    fast.document(),
                    full.document(),
                    "{}: {path}",
                    file.display()
                );
                assert_eq!(fast.scene(), full.scene(), "{}: {path}", file.display());
                checked += 1;
            }
        }
        // Without the optional features fewer examples load.
        let floor = if cfg!(feature = "authoring") { 300 } else { 50 };
        assert!(checked > floor, "checked {checked}");
    }

    #[test]
    fn other_patches_skip_the_local_fast_path() {
        let mut s = SceneStream::from_value(&json!({
            "materials": {"red": {}}, "nodes": {"a": {}, "b": {}}
        }))
        .unwrap();
        for p in [
            // Whole units, unknown ids and other sections.
            json!([{"op": "add", "path": "/nodes/c", "value": {}}]),
            json!([{"op": "remove", "path": "/nodes/a"}]),
            json!([{"op": "replace", "path": "/camera", "value": {}}]),
            json!([{"op": "replace", "path": "/nodes/zz/opacity", "value": 1}]),
            json!([{"op": "add", "path": "/materials/blue/color", "value": "#00f"}]),
            json!([{"op": "replace", "path": "/seed", "value": 3}]),
            json!([{"op": "add", "path": "/prefabs/p", "value": {}}]),
            // Across units, failing tests, values that do not parse.
            json!([{"op": "move", "from": "/nodes/a/transform", "path": "/nodes/b/transform"}]),
            json!([{"op": "test", "path": "/nodes/a/opacity", "value": 0.2}]),
            json!([{"op": "replace", "path": "/nodes/a/opacity", "value": "half"}]),
            json!([{"op": "add", "path": "/nodes/a/bogus", "value": 1}]),
        ] {
            assert!(s.apply_local(&ops(p.clone())).is_none(), "{p}");
        }
        let full = s.apply(&ops(
            json!([{"op": "add", "path": "/nodes/a/bogus", "value": 1}]),
        ));
        // The lean player reports structural errors without a path.
        #[cfg(feature = "authoring")]
        assert!(full.unwrap_err().issues[0].path.contains("bogus"));
        #[cfg(not(feature = "authoring"))]
        assert!(full.is_err());
    }

    #[test]
    fn other_patches_skip_the_transform_fast_path() {
        let mut s = SceneStream::from_value(&json!({"nodes": {"a": {}}})).unwrap();
        for p in [
            // Unknown node: the full path reports it.
            json!([{"op": "replace", "path": "/nodes/zz/transform/position", "value": [0, 0, 0]}]),
            // Zero scale warns, so it is validated.
            json!([{"op": "replace", "path": "/nodes/a/transform/scale", "value": [0, 1, 1]}]),
            // Wrong shape, array insert, other fields.
            json!([{"op": "replace", "path": "/nodes/a/transform/position", "value": [0, 0]}]),
            json!([{"op": "add", "path": "/nodes/a/transform/position/1", "value": 2}]),
            json!([{"op": "replace", "path": "/nodes/a/transform/position", "value": "up"}]),
            json!([{"op": "replace", "path": "/nodes/a/opacity", "value": 0.5}]),
            json!([{"op": "replace", "path": "/nodes/a/transform/position/3", "value": 1}]),
        ] {
            assert!(s.apply_transforms(&ops(p.clone())).is_none(), "{p}");
        }
        assert!(s.apply(&ops(json!([{"op": "replace", "path": "/nodes/zz/transform/position", "value": [0, 0, 0]}]))).is_err());
        // The semantic validator (authoring) warns about it.
        #[cfg(feature = "authoring")]
        let warned = s
            .apply(&ops(
                json!([{"op": "replace", "path": "/nodes/a/transform/scale", "value": [0, 1, 1]}]),
            ))
            .unwrap();
        #[cfg(feature = "authoring")]
        assert!(warned.report.issues.iter().any(|i| i.code == "zero_scale"));
    }

    #[test]
    fn rfc6902_operations() {
        let mut doc = json!({"a": {"b": [1, 2]}, "c": 1});
        apply_patch(
            &mut doc,
            &ops(json!([
                {"op": "add", "path": "/a/b/1", "value": 9},
                {"op": "add", "path": "/a/b/-", "value": 3},
                {"op": "replace", "path": "/c", "value": 2},
                {"op": "copy", "from": "/c", "path": "/d"},
                {"op": "move", "from": "/d", "path": "/a/e"},
                {"op": "remove", "path": "/a/b/0"},
                {"op": "test", "path": "/c", "value": 2.0},
                {"op": "add", "path": "/k~1x", "value": true}
            ])),
        )
        .unwrap();
        assert_eq!(
            doc,
            json!({"a": {"b": [9, 2, 3], "e": 2}, "c": 2, "k/x": true})
        );
    }

    #[test]
    fn patches_are_atomic() {
        let mut doc = json!({"a": 1});
        let err = apply_patch(&mut doc, &ops(json!([{"op": "replace", "path": "/a", "value": 2}, {"op": "remove", "path": "/zz"}]))).unwrap_err();
        assert_eq!(err.op_index, 1);
        assert_eq!(doc, json!({"a": 1}));
    }

    #[test]
    fn error_cases_have_fixes() {
        let mut doc = json!({"nodes": {"orb": {}}});
        let e = apply_patch(
            &mut doc,
            &ops(json!([{"op": "replace", "path": "/nodes/obr/opacity", "value": 1}])),
        )
        .unwrap_err();
        assert!(e.suggested_fix.contains("/nodes/orb"), "{e}");
        let e = apply_patch(
            &mut doc,
            &ops(json!([{"op": "move", "from": "/nodes", "path": "/nodes/x"}])),
        )
        .unwrap_err();
        assert!(e.message.contains("own child"));
        let e = apply_patch(
            &mut doc,
            &ops(json!([{"op": "test", "path": "/nodes/orb", "value": 1}])),
        )
        .unwrap_err();
        assert_eq!(e.message, "test failed: value is {}, expected 1");
        assert!(parse_pointer("nodes").is_err());
        let mut arr = json!([1]);
        assert!(apply_patch(
            &mut arr,
            &ops(json!([{"op": "add", "path": "/01", "value": 1}]))
        )
        .is_err());
        assert!(apply_patch(
            &mut arr,
            &ops(json!([{"op": "add", "path": "/2", "value": 1}]))
        )
        .is_err());
    }

    #[test]
    fn parse_single_or_array() {
        assert_eq!(
            parse_patch(r#"{"op":"remove","path":"/a"}"#).unwrap().len(),
            1
        );
        assert_eq!(
            parse_patch(r#"[{"op":"remove","path":"/a"},{"op":"remove","path":"/b"}]"#)
                .unwrap()
                .len(),
            2
        );
        assert!(parse_patch(r#"{"op":"delete","path":"/a"}"#).is_err());
    }

    #[test]
    fn change_classification() {
        let cs = ChangeSet::from_patch(&ops(
            json!([{"op": "replace", "path": "/nodes/orb/transform/position", "value": [0, 1, 0]}]),
        ));
        assert_eq!(cs.dirty, Dirty::TRANSFORM);
        assert!(cs.nodes.contains("orb"));
        let cs = ChangeSet::from_patch(&ops(
            json!([{"op": "replace", "path": "/materials/glow/roughness", "value": 0.2}]),
        ));
        assert_eq!(cs.dirty, Dirty::MATERIAL);
        assert!(cs.materials.contains("glow"));
        let cs = ChangeSet::from_patch(&ops(
            json!([{"op": "add", "path": "/nodes/new", "value": {}}, {"op": "add", "path": "/timeline/tracks/t", "value": {}}]),
        ));
        assert!(cs.dirty.contains(Dirty::STRUCTURE) && cs.dirty.contains(Dirty::TIMELINE));
        assert!(!cs.dirty.contains(Dirty::CAMERA));
        let cs = ChangeSet::from_patch(&ops(
            json!([{"op": "replace", "path": "/exports/x/fps", "value": 60}]),
        ));
        assert_eq!(cs.dirty, Dirty::EXPORT);
    }

    #[test]
    #[cfg(feature = "authoring")]
    fn stream_stays_renderable_and_rejects_bad_patches() {
        let mut s = SceneStream::new();
        // Node references a material that doesn't exist yet: accepted with a warning.
        let a = s.apply_str(r#"{"op":"add","path":"/nodes/orb","value":{"mesh":{"geometry":{"sphere":{}},"material":"glow"}}}"#).unwrap();
        assert_eq!(a.revision, 1);
        assert_eq!(a.report.warnings().count(), 1);
        assert!(!s.finalize().is_ok());
        // A broken patch is rejected and the scene is unchanged.
        let err = s
            .apply_str(r#"{"op":"replace","path":"/nodes/orb/opacity","value":"half"}"#)
            .unwrap_err();
        assert_eq!(err.issues[0].path, "/nodes/orb/opacity");
        assert_eq!(s.revision(), 1);
        assert_eq!(s.scene().nodes["orb"].opacity, 1.0);
        // Writing the material resolves the warning.
        let a = s
            .apply_str(r#"{"op":"add","path":"/materials/glow","value":{"preset":"neon"}}"#)
            .unwrap();
        assert!(a.report.is_clean(), "{}", a.report);
        assert!(s.finalize().is_clean());
    }

    #[test]
    fn defaults_are_patchable_after_commit() {
        let mut s = SceneStream::new();
        s.apply_str(r#"{"op":"add","path":"/nodes/a","value":{}}"#)
            .unwrap();
        let a = s
            .apply_str(r#"{"op":"replace","path":"/nodes/a/transform/scale","value":[2,2,2]}"#)
            .unwrap();
        assert_eq!(a.changes.dirty, Dirty::TRANSFORM);
        assert_eq!(s.scene().nodes["a"].transform.scale, [2.0; 3]);
        s.apply_str(r#"{"op":"replace","path":"/post/bloom","value":0.1}"#)
            .unwrap();
        assert_eq!(s.document()["post"]["bloom"], json!(0.1));
    }

    #[test]
    #[cfg(feature = "authoring")]
    fn final_mode_stream_rejects_dangling_refs() {
        let mut s = SceneStream::new().with_mode(Mode::Final);
        assert!(s
            .apply_str(r#"{"op":"add","path":"/nodes/orb","value":{"parent":"ghost"}}"#)
            .is_err());
        assert_eq!(s.revision(), 0);
    }
}
