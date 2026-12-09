#![cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]

//! Test that material names are correctly mapped to indices during extraction.

use motion_sdk_render::path_trace_scene;
use std::collections::BTreeMap;

#[test]
fn material_name_to_index_mapping() {
    // Create materials in the order: chrome_cube, floor, glass_sphere
    let mut materials = BTreeMap::new();
    materials.insert(
        "chrome_cube".to_string(),
        motion_sdk_spec::Material {
            preset: Some(motion_sdk_spec::MaterialPreset::Chrome),
            ..Default::default()
        },
    );
    materials.insert(
        "floor".to_string(),
        motion_sdk_spec::Material {
            base: Some([0.9, 0.9, 0.9, 1.0]),
            ..Default::default()
        },
    );
    materials.insert(
        "glass_sphere".to_string(),
        motion_sdk_spec::Material {
            preset: Some(motion_sdk_spec::MaterialPreset::Glass),
            ..Default::default()
        },
    );

    // Extract should return them ordered and indexed 0, 1, 2
    let extracted = path_trace_scene::extract_materials(&materials);

    assert_eq!(extracted.len(), 3);
    // Check that chrome_cube is at index 0
    assert_eq!(extracted[0].base[0], 0.78); // Chrome has base color ~0.78
                                            // floor at index 1
    assert_eq!(extracted[1].base[0], 0.9);
    // glass_sphere at index 2
    assert_eq!(extracted[2].base[3], 0.1); // Glass is transparent
}
