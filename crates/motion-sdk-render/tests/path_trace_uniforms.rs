//! Verify that WGSL and Rust uniforms struct layouts match.

#[cfg(feature = "path-trace")]
#[test]
fn uniforms_layout_matches() {
    use std::mem::size_of;

    // Rust struct size (compile-time checked)
    #[repr(C)]
    #[derive(bytemuck::Pod, bytemuck::Zeroable, Clone, Copy)]
    struct PathTraceUniforms {
        view_proj_inv: [[f32; 4]; 4],
        camera_pos: [f32; 4],
        params0: [u32; 4],
        params1: [u32; 4],
        ambient: [f32; 4],
        env_params: [f32; 4],
    }
    const _: () = assert!(size_of::<PathTraceUniforms>() == 144);

    let rust_size = size_of::<PathTraceUniforms>();

    // Parse WGSL and get naga's computed layout
    let shader_src = include_str!("../src/shaders/path_trace.wgsl");
    let module = naga::front::wgsl::parse_str(shader_src).expect("Failed to parse WGSL");

    // Find the Uniforms struct
    let uniforms_ty = module
        .types
        .iter()
        .find(|(_, ty)| {
            if let naga::TypeInner::Struct { ref members, .. } = ty.inner {
                // Match by field count and first field name
                members.len() == 6
                    && members[0]
                        .name
                        .as_ref()
                        .map_or(false, |n| n == "view_proj_inv")
            } else {
                false
            }
        })
        .expect("Uniforms struct not found in WGSL");

    let wgsl_size = match &uniforms_ty.1.inner {
        naga::TypeInner::Struct { span, .. } => *span as usize,
        _ => unreachable!(),
    };

    assert_eq!(
        rust_size, wgsl_size,
        "Rust PathTraceUniforms size ({}) != WGSL Uniforms size ({})",
        rust_size, wgsl_size
    );
}
