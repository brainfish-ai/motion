/**
 * Ultra-simple panorama test based on viral-x-loop structure
 */
import { defineScene, mesh } from "@motion-sdk/scene";

export const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: {
    position: [0, 0, 0],
    target: [0, 0, -1],
    fov: 90,
  },
  lighting: { rig: null },
  environment: {
    background: { solid: "#FF0000" },
  },
  materials: {
    test: {
      color: "#00ff00",
      unlit: true,
    },
  },
  nodes: {
    sphere: {
      mesh: mesh({ sphere: { radius: 2, segments: 32 } }, { material: "test" }),
    },
  },
});

export default scene;
