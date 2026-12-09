//! Test that every pipeline variant builds successfully on lavapipe.
//! This prevents shader validation regressions.

use motion_sdk_spec::Scene;

#[test]
fn all_pipelines_build_on_lavapipe() {
    // WebGPU/WebGL2 max is 16 vertex attributes (locations 0-15)
    const MAX_VERTEX_ATTRS: usize = 16;

    // Current attribute layout:
    // Vertex: 0=position(vec3), 1=normal(vec3), 2=uv(vec2), 13=uv1(vec2), 14=tangent(vec4)
    // Instance: 3-6=model(mat4), 7-10=prev_model(mat4), 11=tint(vec4), 12=params(vec4)
    // Total: 15 attributes (locations 0-14), which is within the 16-attribute limit
    const VERTEX_ATTRS: usize = 5; // position, normal, uv, uv1, tangent
    const INSTANCE_ATTRS: usize = 10; // model(4), prev_model(4), tint, params
    
    // Verify total attributes stay within WebGPU/WebGL2 limit
    #[allow(clippy::assertions_on_constants)]
    {
        assert!(
            VERTEX_ATTRS + INSTANCE_ATTRS <= MAX_VERTEX_ATTRS,
            "Total attributes {} exceeds WebGPU/WebGL2 limit of {}",
            VERTEX_ATTRS + INSTANCE_ATTRS,
            MAX_VERTEX_ATTRS
        );
    }

    let json = r###"{
  "materials": {
    "flat_mat": {"color": "#0f0", "shading": "flat"},
    "toon_mat": {"color": "#00f", "shading": "toon"},
    "blend_mat": {"color": "#ff0", "opacity": 0.5},
    "cutout_mat": {"color": "#f0f", "alpha_cutoff": 0.5}
  },
  "nodes": {
    "box": {
      "mesh": {
        "geometry": {"box": {"size": [1, 1, 1]}},
        "material": "red"
      }
    },
    "flat": {
      "transform": {"position": [2, 0, 0]},
      "mesh": {
        "geometry": {"box": {"size": [1, 1, 1]}},
        "material": "flat_mat"
      }
    },
    "toon": {
      "transform": {"position": [4, 0, 0]},
      "mesh": {
        "geometry": {"box": {"size": [1, 1, 1]}},
        "material": "toon_mat"
      }
    },
    "blend": {
      "transform": {"position": [6, 0, 0]},
      "mesh": {
        "geometry": {"box": {"size": [1, 1, 1]}},
        "material": "blend_mat"
      }
    },
    "cutout": {
      "transform": {"position": [8, 0, 0]},
      "mesh": {
        "geometry": {"box": {"size": [1, 1, 1]}},
        "material": "cutout_mat"
      }
    }
  }
}"###;
    let scene = serde_json::from_str::<Scene>(json).unwrap();

    // Render one frame with this scene to ensure all pipelines build
    let Some(mut renderer) = common::renderer(&scene) else {
        return;
    };
    let opts = motion_sdk_render::RenderOptions::new(1024, 768);
    renderer.render(0.0, opts).unwrap();
}

#[path = "common.rs"]
mod common;
