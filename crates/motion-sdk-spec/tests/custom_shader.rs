#![cfg(feature = "shader-graph")]

use motion_sdk_spec::custom_shader::{
    compile_displace, compile_fragment, read_custom_shader, validate_custom_shader,
    wgsl_snippet_to_glsl,
};
use serde_json::json;

#[test]
fn reads_and_compiles_slots() {
    let cs = read_custom_shader(&json!({
        "color": "base = vec3<f32>(1.0, 0.0, 0.0)",
        "transmission": "sg_t = 0.7",
        "displace": "disp = vec3<f32>(0.0, 0.1, 0.0)"
    }))
    .unwrap();
    assert!(validate_custom_shader(&cs).is_ok());
    let frag = compile_fragment(3, &cs);
    assert!(frag.contains("if(u32(in.params.x+0.5)==3u)"));
    assert!(frag.contains("base = vec3"));
    assert!(frag.contains("sg_t = 0.7"));
    let disp = compile_displace(3, &cs);
    assert!(disp.contains("local_pos=local_pos+disp"));
}

#[test]
fn rejects_texture_loads() {
    let err =
        read_custom_shader(&json!({ "color": "base = textureSample(t,s,uv).rgb" })).unwrap_err();
    assert!(err.1.contains("textureSample"));
}

#[test]
fn glsl_rewrite_swaps_types() {
    let g = wgsl_snippet_to_glsl("base = vec3<f32>(1.0) * f32(2)");
    assert!(g.contains("vec3("));
    assert!(g.contains("float"));
}
