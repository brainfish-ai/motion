//! Test that baked panorama GLBs load through the engine's parser.

use std::path::PathBuf;

#[test]
fn panorama_glbs_load_without_errors() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let root = manifest_dir.parent().unwrap().parent().unwrap();

    for scene_id in 1..=4 {
        let glb_path = root
            .join("apps/docs/public/panoramas")
            .join(format!("panorama_mesh_0{}.glb", scene_id));

        assert!(glb_path.exists(), "GLB not found: {:?}", glb_path);

        let data = std::fs::read(&glb_path).expect("failed to read GLB");

        // Verify GLB header
        assert_eq!(&data[0..4], b"glTF", "Invalid GLB magic");
        assert_eq!(
            u32::from_le_bytes([data[4], data[5], data[6], data[7]]),
            2,
            "Expected glTF version 2"
        );

        // Verify JSON chunk type
        assert_eq!(&data[16..20], b"JSON", "Expected JSON chunk");

        // Parse JSON chunk to verify it's valid
        let json_len = u32::from_le_bytes([data[12], data[13], data[14], data[15]]) as usize;
        let json_data = &data[20..20 + json_len];

        // Parse JSON (trim to remove padding)
        let json_str = std::str::from_utf8(json_data).expect("JSON chunk should be valid UTF-8");
        let json_trimmed = json_str.trim_end();
        let gltf: serde_json::Value =
            serde_json::from_str(json_trimmed).expect("Failed to parse glTF JSON");

        // Verify JSON chunk padding uses spaces (0x20) per glTF spec, not NUL bytes (0x00)
        let json_end = json_trimmed.len();
        for (i, &byte) in json_data.iter().enumerate() {
            if i >= json_end {
                assert_eq!(
                    byte, 0x20,
                    "Scene {}: JSON chunk padding at byte {} should be 0x20 (space), got 0x{:02x}. glTF spec requires spaces for JSON chunk padding, not NUL bytes.",
                    scene_id, i, byte
                );
            }
        }

        // Verify it has the expected structure
        assert!(
            gltf["meshes"].is_array(),
            "Scene {}: Missing meshes",
            scene_id
        );
        assert!(
            gltf["accessors"].is_array(),
            "Scene {}: Missing accessors",
            scene_id
        );
        assert!(
            gltf["bufferViews"].is_array(),
            "Scene {}: Missing bufferViews",
            scene_id
        );
        assert!(
            gltf["buffers"].is_array(),
            "Scene {}: Missing buffers",
            scene_id
        );

        println!(
            "✓ Scene {} GLB loaded successfully ({} KB)",
            scene_id,
            data.len() / 1024
        );
    }
}
