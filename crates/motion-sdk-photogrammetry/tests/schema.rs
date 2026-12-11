//! `schema/photogrammetry-recipe.schema.json`,
//! `schema/photogrammetry-manifest.schema.json` and
//! `schema/head-pack.schema.json` are generated from the Rust types.
//! Regenerate with
//! `UPDATE_SCHEMA=1 cargo test -p motion-sdk-photogrammetry --test schema`.

use std::path::PathBuf;

#[test]
fn schema_files_are_up_to_date() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../schema");
    let update = std::env::var_os("UPDATE_SCHEMA").is_some();
    for (name, schema) in motion_sdk_photogrammetry::schemas() {
        let path = dir.join(name);
        let text = serde_json::to_string_pretty(&schema).unwrap() + "\n";
        if update {
            std::fs::write(&path, &text).unwrap();
        } else {
            let committed = std::fs::read_to_string(&path).unwrap_or_default();
            assert!(
                committed == text,
                "{name} is stale; run `UPDATE_SCHEMA=1 cargo test -p motion-sdk-photogrammetry --test schema`"
            );
        }
    }
}

#[test]
fn the_recipe_schema_lists_the_view_presets() {
    let schemas = motion_sdk_photogrammetry::schemas();
    let (_, recipe) = schemas
        .iter()
        .find(|(n, _)| *n == "photogrammetry-recipe.schema.json")
        .unwrap();
    let text = recipe.to_string();
    for preset in [
        "front",
        "three_quarter_left",
        "three_quarter_right",
        "profile_left",
        "profile_right",
        "chin_up",
    ] {
        assert!(text.contains(&format!("\"{preset}\"")), "{preset}");
    }
    assert!(recipe["properties"]["expressions"].is_object());
    assert!(recipe["properties"]["resolution"].is_object());
}
