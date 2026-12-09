/**
 * Rainforest Canyon VR Panorama
 * 
 * Explore a lush tropical gorge with depth displacement.
 */

import { defineScene, mesh } from "@motion-sdk/scene";

export const scene = defineScene({
  camera: { position: [0, 1.6, 0], target: [0, 1.6, -1], fov: 75 },
  
  post: { exposure: 2.5 },
  
  textures: {
    pano_03: { src: "/panoramas/panorama_color_03.jpg", size: 4096 },
  },
  
  materials: {
    scene3: {
      map: { texture: "pano_03" },
      unlit: true,
      double_sided: true,
    },
  },
  
  nodes: {
    scene3: {
      mesh: mesh({ model: { src: "/panoramas/panorama_mesh_03.glb" } }, { material: "scene3" }),
    },
  },
});
