//! Validation test for pyramid-3d example.
//! Ensures the generated scene passes all validation rules.
#![cfg(feature = "authoring")]

use motion_sdk_spec::{validate::validate_scene, validate::Mode, Scene};

#[test]
fn pyramid_3d_validates_clean() {
    // Load the pyramid-3d scene JSON (from repo root)
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").unwrap();
    let repo_root = std::path::Path::new(&manifest_dir)
        .parent()
        .unwrap()
        .parent()
        .unwrap();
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

    // Additional check: ensure all material texture references are declared in textures section
    let texture_ids: std::collections::HashSet<_> = scene.textures.keys().collect();
    let mut missing_textures = Vec::new();

    for (mat_name, mat) in &scene.materials {
        // Check map
        if let Some(ref map) = mat.map {
            if !texture_ids.contains(&map.texture) {
                missing_textures.push(format!(
                    "Material '{}' map references undeclared texture '{}'",
                    mat_name, map.texture
                ));
            }
        }
        // Check normal_map
        if let Some(ref nmap) = mat.normal_map {
            if !texture_ids.contains(&nmap.texture) {
                missing_textures.push(format!(
                    "Material '{}' normal_map references undeclared texture '{}'",
                    mat_name, nmap.texture
                ));
            }
        }
        // Check metallic_roughness_map
        if let Some(ref mrmap) = mat.metallic_roughness_map {
            if !texture_ids.contains(&mrmap.texture) {
                missing_textures.push(format!(
                    "Material '{}' metallic_roughness_map references undeclared texture '{}'",
                    mat_name, mrmap.texture
                ));
            }
        }
        // Check emissive_map
        if let Some(ref emap) = mat.emissive_map {
            if !texture_ids.contains(&emap.texture) {
                missing_textures.push(format!(
                    "Material '{}' emissive_map references undeclared texture '{}'",
                    mat_name, emap.texture
                ));
            }
        }
    }

    // Check that all textures have size set
    let mut missing_sizes = Vec::new();
    for (tex_id, tex) in &scene.textures {
        if tex.size.is_none() {
            missing_sizes.push(format!(
                "Texture '{}' missing required 'size' field",
                tex_id
            ));
        }
    }

    if !missing_textures.is_empty() || !missing_sizes.is_empty() {
        eprintln!("\nMaterial-texture mapping errors:");
        for err in &missing_textures {
            eprintln!("  ✗ {}", err);
        }
        for err in &missing_sizes {
            eprintln!("  ✗ {}", err);
        }
        panic!(
            "{} material-texture errors found",
            missing_textures.len() + missing_sizes.len()
        );
    }

    // Check that reflections is not "night" (causes per-face red/green tint - renderer bug)
    use motion_sdk_spec::light::EnvironmentMap;
    if scene.environment.reflections == EnvironmentMap::Night {
        panic!(
            "environment.reflections must not be 'night' (causes per-face color tint renderer bug)"
        );
    }

    eprintln!("✓ All materials reference declared textures with size set");
    eprintln!("✓ environment.reflections is not 'night'");
}
