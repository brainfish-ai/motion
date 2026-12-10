//! Tests for shader graph validation and compilation.
#![cfg(feature = "shader-graph")]

use motion_sdk_spec::material::*;
#[cfg(feature = "webgl")]
use motion_sdk_spec::shader_graph_compiler::compile_glsl;
use motion_sdk_spec::shader_graph_compiler::{compile_wgsl, validate_shader_graph};
use motion_sdk_spec::validate::Report;
use std::collections::BTreeMap;

#[test]
fn empty_graph_is_invalid() {
    let graph = ShaderGraph::default();
    let mut report = Report::default();
    validate_shader_graph(&graph, "/materials/test", &mut report);
    assert!(report.errors().count() > 0);
    assert!(report.errors().any(|e| e.code == "shader_graph_empty"));
}

#[test]
fn graph_without_output_is_invalid() {
    let mut nodes = BTreeMap::new();
    nodes.insert(
        "time".to_string(),
        ShaderNode::Input(ShaderInput {
            input: InputKind::Time,
        }),
    );
    let graph = ShaderGraph {
        nodes,
        _wgsl: None,
        _glsl: None,
    };
    let mut report = Report::default();
    validate_shader_graph(&graph, "/materials/test", &mut report);
    assert!(report.errors().any(|e| e.code == "shader_graph_no_output"));
}

#[test]
fn simple_valid_graph() {
    let mut nodes = BTreeMap::new();
    nodes.insert(
        "time".to_string(),
        ShaderNode::Input(ShaderInput {
            input: InputKind::Time,
        }),
    );
    nodes.insert(
        "out".to_string(),
        ShaderNode::Output(ShaderOutput {
            output: OutputConnections {
                roughness: Some("time".to_string()),
                ..Default::default()
            },
        }),
    );
    let graph = ShaderGraph {
        nodes,
        _wgsl: None,
        _glsl: None,
    };
    let mut report = Report::default();
    validate_shader_graph(&graph, "/materials/test", &mut report);
    assert_eq!(report.errors().count(), 0);
}

#[test]
fn dangling_reference_detected() {
    let mut nodes = BTreeMap::new();
    nodes.insert(
        "out".to_string(),
        ShaderNode::Output(ShaderOutput {
            output: OutputConnections {
                roughness: Some("missing_node".to_string()),
                ..Default::default()
            },
        }),
    );
    let graph = ShaderGraph {
        nodes,
        _wgsl: None,
        _glsl: None,
    };
    let mut report = Report::default();
    validate_shader_graph(&graph, "/materials/test", &mut report);
    assert!(report
        .errors()
        .any(|e| e.code == "shader_graph_dangling_ref"));
}

#[test]
fn cycle_detected() {
    let mut nodes = BTreeMap::new();
    nodes.insert(
        "a".to_string(),
        ShaderNode::Math(ShaderMath {
            math: MathOp::Add {
                a: "b".to_string(),
                b: "b".to_string(),
            },
        }),
    );
    nodes.insert(
        "b".to_string(),
        ShaderNode::Math(ShaderMath {
            math: MathOp::Mul {
                a: "a".to_string(),
                b: "a".to_string(),
            },
        }),
    );
    nodes.insert(
        "out".to_string(),
        ShaderNode::Output(ShaderOutput {
            output: OutputConnections {
                roughness: Some("a".to_string()),
                ..Default::default()
            },
        }),
    );
    let graph = ShaderGraph {
        nodes,
        _wgsl: None,
        _glsl: None,
    };
    // Cycles are caught at compile time by topological sort, not validation
    assert!(compile_wgsl(&graph).is_err());
    #[cfg(feature = "webgl")]
    assert!(compile_glsl(&graph).is_err());
}

#[test]
fn type_mismatch_detected() {
    let mut nodes = BTreeMap::new();
    nodes.insert(
        "time".to_string(),
        ShaderNode::Input(ShaderInput {
            input: InputKind::Time,
        }),
    );
    nodes.insert(
        "noise".to_string(),
        ShaderNode::Noise(ShaderNoise {
            noise: NoiseKind::Value {
                coord: "time".to_string(), // Error: noise needs vec2/vec3, time is float
                scale: 1.0,
                seed: 0,
            },
        }),
    );
    nodes.insert(
        "out".to_string(),
        ShaderNode::Output(ShaderOutput {
            output: OutputConnections {
                roughness: Some("noise".to_string()),
                ..Default::default()
            },
        }),
    );
    let graph = ShaderGraph {
        nodes,
        _wgsl: None,
        _glsl: None,
    };
    let mut report = Report::default();
    validate_shader_graph(&graph, "/materials/test", &mut report);
    assert!(report
        .errors()
        .any(|e| e.code == "shader_graph_type_mismatch"));
}

#[test]
fn wgsl_compilation() {
    let mut nodes = BTreeMap::new();
    nodes.insert(
        "pos".to_string(),
        ShaderNode::Input(ShaderInput {
            input: InputKind::Position,
        }),
    );
    nodes.insert(
        "noise".to_string(),
        ShaderNode::Noise(ShaderNoise {
            noise: NoiseKind::Fbm {
                coord: "pos".to_string(),
                scale: 2.0,
                octaves: 4,
                seed: 0,
            },
        }),
    );
    nodes.insert(
        "out".to_string(),
        ShaderNode::Output(ShaderOutput {
            output: OutputConnections {
                roughness: Some("noise".to_string()),
                ..Default::default()
            },
        }),
    );
    let graph = ShaderGraph {
        nodes,
        _wgsl: None,
        _glsl: None,
    };

    let wgsl = compile_wgsl(&graph).expect("compilation failed");
    assert!(wgsl.contains("fbm_noise"));
    assert!(wgsl.contains("n_pos"));
    assert!(wgsl.contains("n_noise"));
}

#[test]
#[cfg(feature = "webgl")]
fn glsl_compilation() {
    let mut nodes = BTreeMap::new();
    nodes.insert(
        "time".to_string(),
        ShaderNode::Input(ShaderInput {
            input: InputKind::Time,
        }),
    );
    nodes.insert(
        "doubled".to_string(),
        ShaderNode::Math(ShaderMath {
            math: MathOp::Mul {
                a: "time".to_string(),
                b: "time".to_string(),
            },
        }),
    );
    nodes.insert(
        "out".to_string(),
        ShaderNode::Output(ShaderOutput {
            output: OutputConnections {
                roughness: Some("doubled".to_string()),
                ..Default::default()
            },
        }),
    );
    let graph = ShaderGraph {
        nodes,
        _wgsl: None,
        _glsl: None,
    };

    let glsl = compile_glsl(&graph).expect("compilation failed");
    assert!(glsl.contains("float n_time"));
    assert!(glsl.contains("float n_doubled"));
    assert!(glsl.contains("n_doubled=n_time*n_time"));
}

#[test]
fn color_ramp_compiles() {
    let mut nodes = BTreeMap::new();
    nodes.insert(
        "time".to_string(),
        ShaderNode::Input(ShaderInput {
            input: InputKind::Time,
        }),
    );
    nodes.insert(
        "ramp".to_string(),
        ShaderNode::Color(ShaderColor {
            color: ColorOp::Ramp {
                t: "time".to_string(),
                colors: vec![
                    motion_sdk_spec::Color::rgb(1.0, 0.0, 0.0),
                    motion_sdk_spec::Color::rgb(0.0, 1.0, 0.0),
                    motion_sdk_spec::Color::rgb(0.0, 0.0, 1.0),
                ],
            },
        }),
    );
    nodes.insert(
        "out".to_string(),
        ShaderNode::Output(ShaderOutput {
            output: OutputConnections {
                base_color: Some("ramp".to_string()),
                ..Default::default()
            },
        }),
    );
    let graph = ShaderGraph {
        nodes,
        _wgsl: None,
        _glsl: None,
    };

    let wgsl = compile_wgsl(&graph).expect("compilation failed");
    assert!(wgsl.contains("vec3<f32>"));
}

#[test]
fn fresnel_compiles() {
    let mut nodes = BTreeMap::new();
    nodes.insert(
        "normal".to_string(),
        ShaderNode::Input(ShaderInput {
            input: InputKind::Normal,
        }),
    );
    nodes.insert(
        "view_dir".to_string(),
        ShaderNode::Input(ShaderInput {
            input: InputKind::ViewDir,
        }),
    );
    nodes.insert(
        "fresnel".to_string(),
        ShaderNode::Fresnel(ShaderFresnel {
            fresnel: FresnelParams {
                normal: "normal".to_string(),
                view_dir: "view_dir".to_string(),
                power: 5.0,
            },
        }),
    );
    nodes.insert(
        "out".to_string(),
        ShaderNode::Output(ShaderOutput {
            output: OutputConnections {
                alpha: Some("fresnel".to_string()),
                ..Default::default()
            },
        }),
    );
    let graph = ShaderGraph {
        nodes,
        _wgsl: None,
        _glsl: None,
    };

    let wgsl = compile_wgsl(&graph).expect("compilation failed");
    assert!(wgsl.contains("pow"));
    assert!(wgsl.contains("dot"));
}

#[test]
fn math_ops_compile() {
    let mut nodes = BTreeMap::new();
    nodes.insert(
        "time".to_string(),
        ShaderNode::Input(ShaderInput {
            input: InputKind::Time,
        }),
    );
    nodes.insert(
        "clamped".to_string(),
        ShaderNode::Math(ShaderMath {
            math: MathOp::Clamp {
                value: "time".to_string(),
                min: 0.0,
                max: 1.0,
            },
        }),
    );
    nodes.insert(
        "sine".to_string(),
        ShaderNode::Math(ShaderMath {
            math: MathOp::Sin {
                value: "clamped".to_string(),
            },
        }),
    );
    nodes.insert(
        "out".to_string(),
        ShaderNode::Output(ShaderOutput {
            output: OutputConnections {
                roughness: Some("sine".to_string()),
                ..Default::default()
            },
        }),
    );
    let graph = ShaderGraph {
        nodes,
        _wgsl: None,
        _glsl: None,
    };

    let wgsl = compile_wgsl(&graph).expect("compilation failed");
    assert!(wgsl.contains("clamp"));
    assert!(wgsl.contains("sin"));
}
