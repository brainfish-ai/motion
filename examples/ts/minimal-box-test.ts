import { defineScene } from "@motion-sdk/scene";

export default defineScene({
  canvas: { width: 1920, height: 1080, fps: 30 },
  
  materials: {
    white: {
      color: "#ffffff",
      unlit: true,
    },
  },
  
  nodes: {
    box: {
      transform: {
        position: [0, 0, 5],
        scale: [1, 1, 1],
      },
      mesh: {
        geometry: { box: {} },
        material: "white",
      },
    },
  },
  
  environment: {
    background: { solid: "#000000" },
  },
  
  camera: {
    position: [0, 0, 0],
    target: [0, 0, 5],
    fov: 70,
  },
  
  post: {
    tone_mapping: "none",
    bloom: 0,
    vignette: 0,
    grain: 0,
  },
  
  timeline: {
    duration: 1,
    loop: "loop",
    tracks: {},
  },
});
