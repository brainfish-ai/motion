//! The per-frame message batch: NDJSON lines of patches and textual inputs.

use motion_sdk_spec::{Dirty, InputEvent, SceneStream};

use crate::input::Target;

/// What a batch did.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Outcome {
    pub applied: u32,
    pub rejected: u32,
    /// Union of the committed patches' dirty flags.
    pub dirty: Dirty,
    /// The first error of the batch, one line per issue (empty if none).
    pub error: String,
}

/// Apply a batch. Each non-empty line is one of:
///
/// * a JSON patch: an op object (`{"op": ...}`) or an array of ops;
/// * `{"key": "Escape"}`: a key press for `key` triggers;
/// * `{"event": "name"}`: a custom event for `event` triggers.
///
/// Patches commit atomically and in order; a rejected patch is skipped
/// (the scene stays renderable) and reported. `on_commit` runs after every
/// committed patch so the renderer can sync incrementally.
pub fn apply_batch<T: Target + ?Sized>(
    batch: &str,
    stream: &mut SceneStream,
    target: &mut T,
    t: f64,
    mut on_commit: impl FnMut(&SceneStream, &motion_sdk_spec::ChangeSet, &mut T),
) -> Outcome {
    let mut out = Outcome::default();
    for line in batch.lines().map(str::trim).filter(|l| !l.is_empty()) {
        if line.starts_with('{') && !line.contains("\"op\"") {
            match serde_json::from_str::<serde_json::Value>(line) {
                Ok(v) => {
                    if let Some(k) = v.get("key").and_then(|k| k.as_str()) {
                        target.send(&InputEvent::Key(k), t);
                        continue;
                    }
                    if let Some(e) = v.get("event").and_then(|e| e.as_str()) {
                        target.send(&InputEvent::Event(e), t);
                        continue;
                    }
                    reject(&mut out, format!("unknown message: {line}"));
                }
                Err(e) => reject(&mut out, format!("not valid JSON: {e}")),
            }
            continue;
        }
        match stream.apply_str(line) {
            Ok(applied) => {
                out.applied += 1;
                out.dirty |= applied.changes.dirty;
                on_commit(stream, &applied.changes, target);
            }
            Err(report) => {
                let msg = report
                    .issues
                    .iter()
                    .map(|i| i.to_string())
                    .collect::<Vec<_>>()
                    .join("\n");
                reject(&mut out, msg);
            }
        }
    }
    out
}

fn reject(out: &mut Outcome, msg: String) {
    out.rejected += 1;
    if out.error.is_empty() {
        out.error = msg;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use motion_sdk_core::graph::NodeIndex;

    #[derive(Default)]
    struct Log(Vec<String>);

    impl Target for Log {
        fn pick(&self, _: f32, _: f32) -> Option<NodeIndex> {
            None
        }
        fn parent(&self, _: NodeIndex) -> Option<NodeIndex> {
            None
        }
        fn id(&self, _: NodeIndex) -> &str {
            ""
        }
        fn send(&mut self, event: &InputEvent<'_>, _: f64) {
            self.0.push(format!("{event:?}"));
        }
        fn set_pointer(&mut self, _: f32, _: f32) {}
    }

    #[test]
    fn applies_patches_in_order_and_skips_bad_ones() {
        let mut stream = SceneStream::new();
        let mut log = Log::default();
        let mut commits = 0;
        let batch = r#"
            {"op": "add", "path": "/nodes/orb", "value": {"mesh": {"geometry": {"sphere": {}}}}}
            [{"op": "replace", "path": "/nodes/orb/transform/position", "value": [0, 1, 0]}]
            {"op": "add", "path": "/nodes/bad", "value": {"mesh": {"geometry": {"teapot": {}}}}}
            not json
            {"key": "Escape"}
            {"event": "launch"}
        "#;
        let out = apply_batch(batch, &mut stream, &mut log, 0.0, |_, _, _| commits += 1);
        assert_eq!((out.applied, out.rejected, commits), (2, 2, 2));
        assert!(out.dirty.contains(Dirty::STRUCTURE));
        assert!(!out.error.is_empty());
        assert!(stream.scene().nodes.contains_key("orb"));
        assert!(!stream.scene().nodes.contains_key("bad"));
        assert_eq!(log.0, ["Key(\"Escape\")", "Event(\"launch\")"]);
    }
}
