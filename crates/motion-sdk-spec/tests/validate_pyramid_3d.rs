//! Validation test for pyramid-3d example.
//! Ensures the generated scene passes all validation rules.

use motion_sdk_spec::{validate, Scene};

#[test]
fn pyramid_3d_validates_clean() {
    // Load the pyramid-3d scene JSON
    let json = std::fs::read_to_string("examples/pyramid-3d.json")
        .expect("pyramid-3d.json not found - run: node examples/ts/pyramid-3d/index.ts > examples/pyramid-3d.json");

    let scene: Scene = serde_json::from_str(&json).expect("Failed to parse pyramid-3d.json");

    // Validate
    let issues = validate(&scene, Default::default());

    // Report any issues
    if !issues.is_empty() {
        eprintln!("\nValidation issues in pyramid-3d:");
        for issue in &issues {
            eprintln!("  [{:?}] {}: {}", issue.severity, issue.path, issue.message);
            if let Some(fix) = &issue.suggested_fix {
                eprintln!("    Suggested fix: {}", fix);
            }
        }
        panic!("pyramid-3d.json has {} validation issues", issues.len());
    }
}
