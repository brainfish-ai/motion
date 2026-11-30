//! JSON Schema generation (draft 2020-12).
//!
//! The committed files under `schema/` are generated from the Rust types and
//! checked in CI: run `UPDATE_SCHEMA=1 cargo test -p motion-sdk-spec schema`
//! after changing the spec.

use schemars::{generate::SchemaSettings, JsonSchema};
use serde_json::Value;

use crate::{Patch, Report, Scene, SPEC_VERSION};

/// Base URL for schema `$id`s.
pub const SCHEMA_BASE: &str = "https://github.com/brainfish-ai/motion/blob/main/schema";

fn generate<T: JsonSchema>(file: &str, title: &str, description: &str) -> Value {
    let generator = SchemaSettings::draft2020_12().into_generator();
    let schema = generator.into_root_schema_for::<T>();
    let mut v = schema.to_value();
    if let Value::Object(map) = &mut v {
        map.insert("$id".into(), Value::String(format!("{SCHEMA_BASE}/{file}")));
        map.insert("title".into(), Value::String(title.into()));
        map.insert(
            "description".into(),
            Value::String(format!("{description} (Motion SDK spec v{SPEC_VERSION})")),
        );
    }
    v
}

/// Schema for a full scene document.
pub fn scene_schema() -> Value {
    generate::<Scene>(
        "scene.schema.json",
        "Motion SDK Scene",
        "Declarative 3D scene + timeline + state machines + export targets for agents",
    )
}

/// Schema for a patch (array of RFC 6902 operations).
pub fn patch_schema() -> Value {
    generate::<Patch>(
        "patch.schema.json",
        "Motion SDK Scene Patch",
        "RFC 6902 JSON Patch applied to a Motion SDK scene",
    )
}

/// Schema for validation reports returned to agents.
pub fn report_schema() -> Value {
    generate::<Report>(
        "report.schema.json",
        "Motion SDK Validation Report",
        "Structured validation issues with JSON Pointer paths and suggested fixes",
    )
}

/// `(file name, schema)` for every committed schema.
pub fn all_schemas() -> Vec<(&'static str, Value)> {
    vec![
        ("scene.schema.json", scene_schema()),
        ("patch.schema.json", patch_schema()),
        ("report.schema.json", report_schema()),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn schema_dir() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../schema")
    }

    /// The committed schemas describe the full (authoring) spec; player
    /// builds leave authoring-only fields out.
    #[cfg(feature = "authoring")]
    #[test]
    fn schema_files_are_up_to_date() {
        let update = std::env::var_os("UPDATE_SCHEMA").is_some();
        for (name, schema) in all_schemas() {
            let path = schema_dir().join(name);
            let text = serde_json::to_string_pretty(&schema).unwrap() + "\n";
            if update {
                std::fs::create_dir_all(schema_dir()).unwrap();
                std::fs::write(&path, &text).unwrap();
            } else {
                let committed = std::fs::read_to_string(&path).unwrap_or_default();
                assert!(
                    committed == text,
                    "{name} is stale; run `UPDATE_SCHEMA=1 cargo test -p motion-sdk-spec schema`"
                );
            }
        }
    }

    #[test]
    fn scene_schema_has_expected_shape() {
        let s = scene_schema();
        assert_eq!(s["$schema"], "https://json-schema.org/draft/2020-12/schema");
        assert!(s["$id"].as_str().unwrap().ends_with("scene.schema.json"));
        for key in [
            "nodes",
            "materials",
            "timeline",
            "state_machines",
            "exports",
            "camera",
            "lighting",
        ] {
            assert!(s["properties"].get(key).is_some(), "missing {key}");
        }
        let defs = s["$defs"].as_object().unwrap();
        for def in [
            "Node",
            "Material",
            "MaterialPreset",
            "Easing",
            "Trigger",
            "ExportPreset",
            "Instances",
            "Color",
        ] {
            assert!(defs.contains_key(def), "missing $defs/{def}");
        }
        assert_eq!(s["additionalProperties"], false);
    }
}
