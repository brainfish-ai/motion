/**
 * Giza at Night VR Panorama
 * 
 * Stand before the Great Pyramid under a starlit sky.
 */

import { defineScene, mesh } from "@motion-sdk/scene";

export const scene = defineScene({
  camera: { position: [0, 1.6, 0], target: [0, 1.6, -1], fov: 75 },
  
  textures: {
    pano_02: { src: "/panoramas/panorama_color_02.jpg", size: 4096 },
  },
  
  materials: {
    scene2: {
      map: { texture: "pano_02" },
      unlit: true,
      double_sided: true,
    },
  },
  
  nodes: {
    scene2: {
      mesh: mesh({ sphere: { radius: 10, widthSegments: 64, heightSegments: 32 } }, { material: "scene2" }),
    },
  },
});
