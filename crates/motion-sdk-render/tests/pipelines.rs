//! Test that every pipeline variant builds successfully on lavapipe.
//! This prevents shader validation regressions.

use motion_sdk_spec::Scene;

#[test]
fn all_pipelines_build_on_lavapipe() {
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
