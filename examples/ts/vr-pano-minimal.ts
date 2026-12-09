/**
 * Minimal VR panorama test: single textured sphere to debug rendering
 */
import { defineScene, type Scene } from "@motion-sdk/scene";

export const scene: Scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 60 },
  camera: {
    position: [0, 0, 0],
    target: [0, 0, -1],
    fov: 90,
  },
  lighting: { rig: null },
  environment: {
    background: { solid: "#FF0000" }, // Red background to confirm rendering
  },
  materials: {
    pano: {
      color: "#ffffff",
      map: { texture: "/panoramas/panorama_color_01.jpg" },
      unlit: true,
      double_sided: true,
    },
  },
  nodes: {
    sphere: {
      mesh: {
        geometry: { sphere: { radius: 10, segments: 32 } },
        material: "pano",
      },
    },
  },
});

export default scene;
