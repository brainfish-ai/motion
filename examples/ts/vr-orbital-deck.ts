/**
 * Orbital Deck VR Panorama
 * 
 * Float in a sci-fi space station with Earth below.
 */

import { defineScene, mesh } from "@motion-sdk/scene";

export const scene = defineScene({
  camera: { position: [0, 1.6, 0], target: [0, 1.6, -1], fov: 75 },
  
  textures: {
    pano_04: { src: "/panoramas/panorama_color_04.jpg", size: 4096 },
  },
  
  materials: {
    scene4: {
      map: { texture: "pano_04" },
      unlit: true,
      double_sided: true,
    },
  },
  
  nodes: {
    scene4: {
      mesh: mesh({ model: { src: "/panoramas/panorama_mesh_04.glb" } }, { material: "scene4" }),
    },
  },
});
