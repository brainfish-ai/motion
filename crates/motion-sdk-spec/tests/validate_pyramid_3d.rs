//! Validation test for pyramid-3d example.
//! Ensures the generated scene passes all validation rules.

use motion_sdk_spec::{Scene, validate::validate_scene, validate::Mode};

#[test]
fn pyramid_3d_validates_clean() {
    // Load the pyramid-3d scene JSON (from repo root)
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").unwrap();
    let repo_root = std::path::Path::new(&manifest_dir).parent().unwrap().parent().unwrap();
    let json_path = repo_root.join("examples/pyramid-3d.json");
    let json = std::fs::read_to_string(&json_path)
        .expect("pyramid-3d.json not found - run: node examples/ts/pyramid-3d/index.ts > examples/pyramid-3d.json");

    let scene: Scene = serde_json::from_str(&json).expect("Failed to parse pyramid-3d.json");

    // Validate
    let report = validate_scene(&scene, Mode::default());
    let issues = report.issues;

    // Report any issues
    if !issues.is_empty() {
        eprintln!("\nValidation issues in pyramid-3d:");
        for issue in &issues {
            eprintln!("  [{:?}] {}: {}", issue.severity, issue.path, issue.message);
            if !issue.suggested_fix.is_empty() {
                eprintln!("    Suggested fix: {}", issue.suggested_fix);
            }
        }
        panic!("pyramid-3d.json has {} validation issues", issues.len());
    }
}
