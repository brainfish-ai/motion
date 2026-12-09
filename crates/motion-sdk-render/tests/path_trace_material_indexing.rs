//! Test that material names are correctly mapped to indices during extraction.

use motion_sdk_render::path_trace_scene;
use motion_sdk_spec::{Material, MaterialPreset};
use std::collections::BTreeMap;

#[cfg(feature = "path-trace")]
#[test]
fn material_name_to_index_mapping() {
    // Create materials in the order: chrome_cube, floor, glass_sphere
    let mut materials = BTreeMap::new();
    materials.insert(
        "chrome_cube".to_string(),
        Material {
            preset: Some(MaterialPreset::Chrome),
            ..Default::default()
        },
    );
    materials.insert(
        "floor".to_string(),
        Material {
            preset: Some(MaterialPreset::MatteClay),
            ..Default::default()
        },
    );
    materials.insert(
        "glass_sphere".to_string(),
        Material {
            preset: Some(MaterialPreset::Glass),
            ..Default::default()
        },
    );

    let (extracted_mats, names) = path_trace_scene::extract_materials(&materials);

    assert_eq!(names.len(), 3);
    assert_eq!(extracted_mats.len(), 3);

    // BTreeMap iterates in sorted order: chrome_cube < floor < glass_sphere
    assert_eq!(names[0], "chrome_cube");
    assert_eq!(names[1], "floor");
    assert_eq!(names[2], "glass_sphere");

    // Verify material properties match presets
    // Chrome: high metallic, low roughness
    assert!(extracted_mats[0].metallic > 0.9);
    assert!(extracted_mats[0].roughness < 0.1);

    // Matte clay: low metallic, high roughness
    assert!(extracted_mats[1].metallic < 0.1);
    assert!(extracted_mats[1].roughness > 0.9);

    // Glass: low metallic, low roughness, high transmission
    assert!(extracted_mats[2].metallic < 0.1);
    assert!(extracted_mats[2].roughness < 0.1);
    assert!(extracted_mats[2].transmission > 0.9);
}
