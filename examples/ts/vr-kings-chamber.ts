/**
 * King's Chamber VR Panorama
 * 
 * Step inside an ancient Egyptian tomb with depth-displaced 360° panorama.
 */

import { defineScene, mesh } from "@motion-sdk/scene";

export const scene = defineScene({
  camera: { position: [0, 1.6, 0], target: [0, 1.6, -1], fov: 75 },
  
  textures: {
    pano_01: { src: "/panoramas/panorama_color_01.jpg", size: 4096 },
  },
  
  materials: {
    scene1: {
      map: { texture: "pano_01" },
      unlit: true,
      double_sided: true,
    },
  },
  
  nodes: {
    scene1: {
      mesh: mesh({ model: { src: "/panoramas/panorama_mesh_01.glb" } }, { material: "scene1" }),
    },
  },
});
