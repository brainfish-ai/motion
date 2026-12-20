//! [`SceneStream`]'s local fast path: patches that stay inside existing
//! parts of the scene parse and re-serialize only those parts. Native only.

use serde::Serialize;
use serde_json::Value;

use super::{apply_patch, Applied, ChangeSet, PatchOp, Report, SceneStream};
use crate::validate::escape_pointer;
use crate::Scene;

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

impl SceneStream {
    /// Fast path for patches that stay inside existing parts of the scene
    /// (one node's fields, one material, or a field of the camera, lighting,
    /// environment, post, canvas or timeline): only those parts are cloned,
    /// patched, parsed and re-serialized. The whole scene is still
    /// validated, so the result and report match the full path. Returns
    /// `None`, with nothing changed, when the full path must decide (other
    /// paths, or a patch that fails to apply or parse).
    pub(super) fn apply_local(&mut self, patch: &[PatchOp]) -> Option<Result<Applied, Report>> {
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
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::patch::Patch;
    use serde_json::json;

    fn ops(v: Value) -> Patch {
        serde_json::from_value(v).unwrap()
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
}
