import { defineScene } from "@motion-sdk/scene";

// Test 1: Does knit_teal_albedo texture render on a built-in sphere?
export const scene = defineScene({
  canvas: { width: 800, height: 600, fps: 60 },
  camera: { position: [0, 0, 3], target: [0, 0, 0], fov: 50 },
  environment: {
    background: { solid: "#e8e8e8" },
    reflections: "studio",
  },
  textures: {
    knit_teal_albedo: { src: "/showcase/pip-nb3/tex/512/knit_teal_albedo.jpg" },
  },
  lighting: {
    rig: "studio_soft",
    rig_intensity: 1.0,
  },
  materials: {
    test_knit: {
      color: "#ffffff",
      roughness: 0.98,
      map: { texture: "knit_teal_albedo", repeat: [4, 4] },
    },
  },
  nodes: {
    sphere: {
      mesh: {
        geometry: { sphere: { radius: 0.8, width_segments: 32, height_segments: 16 } },
        material: "test_knit",
      },
    },
  },
});

console.log(JSON.stringify(scene, null, 2));
