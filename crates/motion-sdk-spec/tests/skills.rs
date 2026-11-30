//! The agent skills in `skills/` must stay correct: each has `name` and
//! `description` frontmatter matching its folder, and every ```json block in
//! a focused skill (`skills/motion-sdk-*`) is a complete scene that validates
//! with no issues in final mode. Fragments and broken examples use ```jsonc.
#![cfg(feature = "authoring")]

use std::path::PathBuf;

use motion_sdk_spec::{validate_str, Mode};

#[test]
fn skills_have_frontmatter_and_valid_examples() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../skills");
    let mut skills = 0;
    let mut scenes = 0;
    for entry in std::fs::read_dir(&dir).unwrap() {
        let path = entry.unwrap().path();
        let Some(folder) = path.file_name().and_then(|n| n.to_str()).map(str::to_owned) else {
            continue;
        };
        let file = path.join("SKILL.md");
        let Ok(text) = std::fs::read_to_string(&file) else {
            continue;
        };
        skills += 1;
        let front = text
            .strip_prefix("---\n")
            .and_then(|t| t.split_once("\n---\n"))
            .map(|(f, _)| f)
            .unwrap_or_else(|| panic!("{folder}: missing frontmatter"));
        assert!(
            front.lines().any(|l| l == format!("name: {folder}")),
            "{folder}: `name` must match the folder"
        );
        assert!(
            front
                .lines()
                .any(|l| l.starts_with("description: ") && l.len() > 60),
            "{folder}: needs a `description` saying what it does and when to use it"
        );
        if folder == "motion-sdk" {
            continue;
        }
        for (i, block) in text.split("```json\n").skip(1).enumerate() {
            let scene = block.split("```").next().unwrap();
            if scene.trim_start().starts_with("{\"op\"") {
                continue;
            }
            let v = validate_str(scene, Mode::Final);
            assert!(
                v.report.issues.is_empty(),
                "{folder} example {i} has issues:\n{}",
                v.report
            );
            scenes += 1;
        }
    }
    assert!(skills >= 10, "expected the skills in {}", dir.display());
    assert!(scenes >= 8, "expected worked examples in the skills");
}
