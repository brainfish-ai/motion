//! `schema/checks.schema.json`, `schema/trace.schema.json` and
//! `schema/verify-report.schema.json` are
//! generated from the Rust types (and from them, the TypeScript types in
//! `@motion-sdk/scene`). Regenerate with
//! `UPDATE_SCHEMA=1 cargo test -p motion-sdk-verify --test schema && npm run gen:types`.

use std::path::PathBuf;

#[test]
fn schema_files_are_up_to_date() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../schema");
    let update = std::env::var_os("UPDATE_SCHEMA").is_some();
    for (name, schema) in motion_sdk_verify::schemas() {
        let path = dir.join(name);
        let text = serde_json::to_string_pretty(&schema).unwrap() + "\n";
        if update {
            std::fs::write(&path, &text).unwrap();
        } else {
            let committed = std::fs::read_to_string(&path).unwrap_or_default();
            assert!(
                committed == text,
                "{name} is stale; run `UPDATE_SCHEMA=1 cargo test -p motion-sdk-verify --test schema && npm run gen:types`"
            );
        }
    }
}

#[test]
fn every_failure_code_has_a_description() {
    let schemas = motion_sdk_verify::schemas();
    let (_, report) = schemas
        .iter()
        .find(|(n, _)| *n == "verify-report.schema.json")
        .unwrap();
    let codes = report["$defs"]["FailureCode"]["oneOf"].as_array().unwrap();
    assert!(codes.len() >= 20);
    for c in codes {
        assert!(
            c["const"].is_string() && c["description"].is_string(),
            "{c}"
        );
    }
}
