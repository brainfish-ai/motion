//! Tests for shader graph reading, validation and compilation.
#![cfg(feature = "shader-graph-validate")]

use motion_sdk_spec::material::*;
use motion_sdk_spec::shader_graph_compiler::{
    compile_glsl, compile_wgsl, compile_wgsl_json, read_graph, validate_shader_graph,
    validate_shader_graph_json,
};
use motion_sdk_spec::validate::Report;
use serde_json::json;

fn graph(v: serde_json::Value) -> ShaderGraph {
    read_graph(&v).expect("graph reads")
}

fn codes(v: serde_json::Value) -> Vec<String> {
    let mut report = Report::default();
    validate_shader_graph_json(&v, "/materials/test/shader_graph", &mut report);
    report.errors().map(|e| e.code.clone()).collect()
}

#[test]
fn empty_graph_is_invalid() {
    let mut report = Report::default();
    validate_shader_graph(&ShaderGraph::default(), "/materials/test", &mut report);
    assert!(report.errors().any(|e| e.code == "shader_graph_empty"));
    assert_eq!(codes(json!({"nodes": {}})), ["shader_graph_empty"]);
}

#[test]
fn graph_without_output_is_invalid() {
    assert_eq!(
        codes(json!({"nodes": {"time": {"input": "time"}}})),
        ["shader_graph_no_output"]
    );
}

#[test]
fn simple_valid_graph() {
    let v = json!({"nodes": {
        "time": {"input": "time"},
        "out": {"output": {"roughness": "time"}}
    }});
    assert!(codes(v).is_empty());
}

#[test]
fn dangling_reference_detected() {
    let mut report = Report::default();
    let v = json!({"nodes": {"out": {"output": {"roughness": "missing_node"}}}});
    validate_shader_graph_json(&v, "/materials/test/shader_graph", &mut report);
    let e = report.errors().next().unwrap();
    assert_eq!(e.code, "shader_graph_dangling_ref");
    assert_eq!(e.path, "/materials/test/shader_graph/nodes/out");
    assert!(compile_wgsl(&graph(v)).is_err());
}

#[test]
fn cycle_detected() {
    let v = json!({"nodes": {
        "a": {"math": {"add": {"a": "b", "b": "b"}}},
        "b": {"math": {"mul": {"a": "a", "b": "a"}}},
        "out": {"output": {"roughness": "a"}}
    }});
    assert_eq!(codes(v.clone()), ["shader_graph_cycle"]);
    let g = graph(v);
    assert!(compile_wgsl(&g).is_err());
    assert!(compile_glsl(&g).is_err());
}

#[test]
fn type_mismatch_detected() {
    // Noise needs a vec2/vec3 coordinate; time is a float.
    let v = json!({"nodes": {
        "time": {"input": "time"},
        "noise": {"noise": {"value": {"coord": "time"}}},
        "out": {"output": {"roughness": "noise"}}
    }});
    assert_eq!(codes(v.clone()), ["shader_graph_type_mismatch"]);
    // It still compiles: the compiler casts every operand.
    assert!(compile_wgsl(&graph(v))
        .unwrap()
        .contains("sg_value(vec3<f32>(n_time)"));
}

#[test]
fn unreadable_nodes_point_at_the_field() {
    let mut report = Report::default();
    let v = json!({"nodes": {"n": {"noise": {"fbm": {"coord": "p", "octave": 3}}}}});
    validate_shader_graph_json(&v, "/materials/m/shader_graph", &mut report);
    let e = report.errors().next().unwrap();
    assert_eq!(e.code, "shader_graph_invalid");
    assert_eq!(e.path, "/materials/m/shader_graph/nodes/n/noise/fbm/octave");
    assert!(e.message.contains("octaves"), "{}", e.message);
    assert!(!e.suggested_fix.is_empty());

    for (bad, at) in [
        (json!({"nodes": {"n": {"blur": {}}}}), "/nodes/n"),
        (
            json!({"nodes": {"n": {"input": "colour"}}}),
            "/nodes/n/input",
        ),
        (json!({"nodes": {"bad-id": {"input": "uv"}}}), "/nodes"),
        (
            json!({"nodes": {"n": {"math": {"add": {"a": 1, "b": "x"}}}}}),
            "/nodes/n/math/add/a",
        ),
        (
            json!({"nodes": {"n": {"color": {"ramp": {"t": "x", "colors": ["red"]}}}}}),
            "/nodes/n/color/ramp/colors/0",
        ),
        (json!({"nodes": {}, "_wgsl": "x"}), "/_wgsl"),
    ] {
        assert_eq!(read_graph(&bad).unwrap_err().0, at, "{bad}");
    }
    assert!(compile_wgsl_json(&json!({"nodes": {"n": {"blur": {}}}}), &|_| "-1.0").is_none());
}

#[test]
fn wgsl_compilation() {
    let g = graph(json!({"nodes": {
        "pos": {"input": "position"},
        "noise": {"noise": {"fbm": {"coord": "pos", "scale": 2.0, "octaves": 4}}},
        "out": {"output": {"roughness": "noise"}}
    }}));
    let wgsl = compile_wgsl(&g).expect("compilation failed");
    assert_eq!(
        wgsl,
        "let n_pos=in.world_pos;\nlet n_noise=sg_fbm(n_pos*2.0,4u,0.0);\nsg_r=n_noise;\n"
    );
}

#[test]
fn only_nodes_reaching_out_are_emitted() {
    let g = graph(json!({"nodes": {
        "uv": {"input": "uv"},
        "time": {"input": "time"},
        "out": {"output": {"alpha": "time"}}
    }}));
    let wgsl = compile_wgsl(&g).unwrap();
    assert!(!wgsl.contains("n_uv"));
    assert!(wgsl.ends_with("opacity=clamp(n_time,0.0,1.0);\n"));
}

#[test]
fn glsl_compilation() {
    let g = graph(json!({"nodes": {
        "time": {"input": "time"},
        "doubled": {"math": {"mul": {"a": "time", "b": "time"}}},
        "out": {"output": {"roughness": "doubled"}}
    }}));
    let glsl = compile_glsl(&g).expect("compilation failed");
    assert!(glsl.contains("float n_time=u_time;"));
    assert!(glsl.contains("float n_doubled=(n_time*n_time);"));
}

#[test]
fn color_ramp_compiles() {
    let g = graph(json!({"nodes": {
        "time": {"input": "time"},
        "ramp": {"color": {"ramp": {"t": "time", "colors": ["#ff0000", "#00ff00", "#0000ff"]}}},
        "out": {"output": {"base_color": "ramp"}}
    }}));
    let wgsl = compile_wgsl(&g).expect("compilation failed");
    assert!(wgsl.contains(
        "mix(mix(vec3<f32>(1.0,0.0,0.0),vec3<f32>(0.0,1.0,0.0),clamp(clamp(n_time,0.0,1.0)*2.0-0.0,0.0,1.0))"
    ), "{wgsl}");
    assert!(wgsl.ends_with("base=n_ramp;\n"));
}

#[test]
fn fresnel_compiles() {
    let g = graph(json!({"nodes": {
        "normal": {"input": "normal"},
        "view_dir": {"input": "view_dir"},
        "fresnel": {"fresnel": {"normal": "normal", "view_dir": "view_dir"}},
        "out": {"output": {"alpha": "fresnel"}}
    }}));
    let wgsl = compile_wgsl(&g).expect("compilation failed");
    assert!(wgsl.contains("pow(1.0-max(dot(normalize(n_normal),normalize(n_view_dir)),0.0),5.0)"));
}

#[test]
fn math_ops_compile() {
    let g = graph(json!({"nodes": {
        "time": {"input": "time"},
        "clamped": {"math": {"clamp": {"value": "time", "min": -0.5}}},
        "sine": {"math": {"sin": {"value": "clamped"}}},
        "out": {"output": {"roughness": "sine"}}
    }}));
    let wgsl = compile_wgsl(&g).expect("compilation failed");
    assert!(wgsl.contains("let n_clamped=clamp(n_time,(-0.5),1.0);"));
    assert!(wgsl.contains("let n_sine=sin(n_clamped);"));
}

#[test]
fn component_takes_one_axis_as_a_float() {
    let v = json!({"nodes": {
        "pos": {"input": "position"},
        "uv": {"input": "uv"},
        "height": {"math": {"component": {"value": "pos", "axis": "y"}}},
        "lines": {"math": {"sin": {"value": "height"}}},
        "v": {"math": {"component": {"value": "uv", "axis": "y"}}},
        "out": {"output": {"alpha": "lines", "roughness": "v"}}
    }});
    assert!(codes(v.clone()).is_empty());
    let wgsl = compile_wgsl(&graph(v)).unwrap();
    assert!(wgsl.contains("let n_height=n_pos.y;"), "{wgsl}");
    assert!(wgsl.contains("let n_lines=sin(n_height);"));
    assert!(wgsl.contains("let n_v=n_uv.y;"));

    // uv has no z: validation says so, and the compiler reads 0.
    let v = json!({"nodes": {
        "uv": {"input": "uv"},
        "z": {"math": {"component": {"value": "uv", "axis": "z"}}},
        "out": {"output": {"roughness": "z"}}
    }});
    let mut report = Report::default();
    validate_shader_graph_json(&v, "/materials/m/shader_graph", &mut report);
    let e = report.errors().next().unwrap();
    assert_eq!(e.code, "shader_graph_type_mismatch");
    assert_eq!(
        e.path,
        "/materials/m/shader_graph/nodes/z/math/component/axis"
    );
    assert!(compile_wgsl(&graph(v)).unwrap().contains("let n_z=0.0;"));

    let bad = json!({"nodes": {"h": {"math": {"component": {"value": "p", "axis": "up"}}}}});
    assert_eq!(
        read_graph(&bad).unwrap_err().0,
        "/nodes/h/math/component/axis"
    );
}

#[test]
fn vector_math_keeps_the_widest_type() {
    let g = graph(json!({"nodes": {
        "uv": {"input": "uv"},
        "pos": {"input": "position"},
        "sum": {"math": {"add": {"a": "uv", "b": "pos"}}},
        "lit": {"math": {"clamp": {"value": "sum"}}},
        "tint": {"input": "vertex_color"},
        "out": {"output": {"base_color": "tint", "emissive": "lit", "metalness": "pos"}}
    }}));
    let wgsl = compile_wgsl(&g).unwrap();
    assert!(
        wgsl.contains("let n_sum=(vec3<f32>(n_uv,0.0)+n_pos);"),
        "{wgsl}"
    );
    assert!(wgsl.contains("clamp(n_sum,vec3<f32>(0.0),vec3<f32>(1.0))"));
    assert!(wgsl.contains("base=n_tint.xyz;"));
    assert!(wgsl.contains("sg_m=n_pos.x;"));
}

#[test]
fn validation_types_math_like_the_compiler() {
    // A vec3 sum and a colour times a float are vec3s, so they feed vec3 inputs.
    let v = json!({"nodes": {
        "pos": {"input": "position"},
        "t": {"input": "time"},
        "warped": {"math": {"add": {"a": "pos", "b": "t"}}},
        "cells": {"noise": {"voronoi": {"coord": "warped"}}},
        "tint": {"color": {"ramp": {"t": "cells", "colors": ["#000000", "#ffffff"]}}},
        "glow": {"math": {"mul": {"a": "tint", "b": "cells"}}},
        "out": {"output": {"emissive": "glow"}}
    }});
    assert!(codes(v.clone()).is_empty());
    // Mix blends by a float, and a vec3 into roughness is still a mismatch.
    let mut bad = v;
    bad["nodes"]["m"] = json!({"math": {"mix": {"a": "t", "b": "t", "t": "pos"}}});
    bad["nodes"]["out"] =
        json!({"output": {"emissive": "glow", "roughness": "m", "metalness": "glow"}});
    assert_eq!(
        codes(bad),
        ["shader_graph_type_mismatch", "shader_graph_type_mismatch"]
    );
}

#[test]
fn every_node_kind_compiles() {
    let v = json!({"nodes": {
        "uv": {"input": "uv"},
        "pos": {"input": "position"},
        "n": {"input": "normal"},
        "v": {"input": "view_dir"},
        "t": {"input": "time"},
        "c": {"input": "vertex_color"},
        "a": {"noise": {"value": {"coord": "pos", "seed": 3}}},
        "b": {"noise": {"perlin": {"coord": "uv", "scale": 4}}},
        "d": {"noise": {"voronoi": {"coord": "pos"}}},
        "e": {"noise": {"fbm": {"coord": "pos", "octaves": 20}}},
        "f": {"math": {"mix": {"a": "a", "b": "b", "t": "d"}}},
        "g": {"math": {"smoothstep": {"edge0": "a", "edge1": "b", "x": "e"}}},
        "h": {"math": {"remap": {"value": "f", "from_min": 0, "from_max": 0}}},
        "r": {"fresnel": {"normal": "n", "view_dir": "v", "power": 2}},
        "hsv": {"color": {"hsv": {"h": "g", "s": "h", "v": "r"}}},
        "tex": {"texture": "img", "uv": "uv"},
        "ramp": {"color": {"ramp": {"t": "t", "colors": []}}},
        "out": {"output": {
            "base_color": "hsv", "emissive": "tex", "roughness": "c",
            "metalness": "ramp", "alpha": "g", "normal": "n"
        }}
    }});
    let tex = |name: &str| if name == "img" { "mat.tex.x" } else { "-1.0" };
    let wgsl = compile_wgsl_json(&v, &tex).expect("compiles");
    for want in [
        "sg_value(n_pos*1.0,3.0)",
        "sg_perlin(vec3<f32>(n_uv,0.0)*4.0,0.0)",
        "sg_voronoi(n_pos*1.0,0.0)",
        "sg_fbm(n_pos*1.0,8u,0.0)",
        "((n_f-0.0)*0.0+0.0)",
        "sg_hsv(vec3<f32>(n_g,n_h,n_r))",
        "sample_map(mat.tex.x,n_uv,duv_dx,duv_dy,in.params.w)",
        "let n_ramp=vec3<f32>(1.0);",
        "emissive=n_tex.xyz*select(1.0,emissive_k,emissive_k>0.0);",
    ] {
        assert!(wgsl.contains(want), "missing {want} in\n{wgsl}");
    }
    assert!(compile_glsl(&read_graph(&v).unwrap()).is_ok());
}
