//! Test that shader graph materials successfully produce render pipelines.

mod common;

use motion_sdk_render::RenderOptions;
use motion_sdk_spec::Scene;

#[test]
fn shader_graph_produces_pipeline() {
    // Load scene with shader graph materials
    let json = include_str!("../../../examples/shader-graph-lava.json");
    let mut scene: Scene = serde_json::from_str(json).expect("parse lava scene");

    // Compile shader graphs (authoring feature)
    #[cfg(feature = "authoring")]
    motion_sdk_spec::shader_graph_cache::compile_shader_graphs(&mut scene);

    // Create a renderer - this will build pipelines with shader graph splicing
    let Some(mut renderer) = common::renderer(&scene) else {
        return; // Skip if no GPU available (CI lavapipe will run this)
    };

    // Try to render a frame - this proves the pipeline works
    let result = renderer.render(0.0, RenderOptions::new(256, 256));
    assert!(
        result.is_ok(),
        "Rendering with shader graph failed: {:?}",
        result.err()
    );

    // If we get here without panicking, shader graphs work
    assert!(scene.materials.contains_key("lava"));
    assert!(scene.materials["lava"].shader_graph.is_some());

    // Verify that the shader graph has cached code (authoring builds only)
    #[cfg(feature = "authoring")]
    {
        let graph = &scene.materials["lava"].shader_graph.as_ref().unwrap();
        assert!(graph._wgsl.is_some(), "WGSL should be cached");
        assert!(graph._glsl.is_some(), "GLSL should be cached");
    }
}

#[test]
fn shader_graph_parses_without_authoring() {
    // This test ensures the player can parse scenes with shader graphs
    // even without the compiler (uses precompiled cache)
    let json = include_str!("../../../examples/shader-graph-lava.json");
    let scene: Scene = serde_json::from_str(json).expect("parse scene");

    // Even without authoring feature, scene should parse and have shader_graph field
    assert!(scene.materials.contains_key("lava"));
    assert!(scene.materials["lava"].shader_graph.is_some());

    // The _wgsl and _glsl cache fields exist but are empty without authoring compilation
    // In a real player workflow, these would be populated at export time
}
