//! The agent skills in `skills/` and in each plugin's
//! `packages/plugin-*/skills/` must stay correct: each has `name` and
//! `description` frontmatter matching its folder, and every ```json block in
//! a focused skill (`motion-sdk-*`) is a complete scene that validates
//! with no issues in final mode. Fragments and broken examples use ```jsonc.
#![cfg(feature = "authoring")]

use std::path::{Path, PathBuf};

use motion_sdk_spec::{validate_str, Mode};

/// Every skill folder: `skills/*` and `packages/plugin-*/skills/*`.
fn skill_folders(root: &Path) -> Vec<PathBuf> {
    let list = |dir: PathBuf| -> Vec<PathBuf> {
        std::fs::read_dir(dir)
            .map(|d| d.map(|e| e.unwrap().path()).collect())
            .unwrap_or_default()
    };
    let mut out = list(root.join("skills"));
    for pkg in list(root.join("packages")) {
        let plugin = pkg
            .file_name()
            .and_then(|n| n.to_str())
            .is_some_and(|n| n.starts_with("plugin-"));
        if plugin {
            out.extend(list(pkg.join("skills")));
        }
    }
    out.sort();
    out
}

#[test]
fn skills_have_frontmatter_and_valid_examples() {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let dir = root.join("skills");
    let mut skills = 0;
    let mut scenes = 0;
    for path in skill_folders(&root) {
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
    assert!(skills >= 18, "expected the skills in {}", dir.display());
    assert!(scenes >= 14, "expected worked examples in the skills");
}
