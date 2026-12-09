/**
 * MINIMAL TEST: One wall piece with limestone material
 * Debug red/green coloring issue
 */
import { defineScene, type Scene } from "@motion-sdk/scene";
import { ACTIVE_MANIFEST, resolveTexturePath } from "./texture-manifest.ts";

const manifest = ACTIVE_MANIFEST;
const tier = "1k";

// Create textures
const scene = defineScene({
  textures: {
    limestone_albedo: { src: resolveTexturePath(manifest, manifest.materials.limestone.albedo, tier) },
    limestone_normal: { src: resolveTexturePath(manifest, manifest.materials.limestone.normal, tier) },
    limestone_roughness: { src: resolveTexturePath(manifest, manifest.materials.limestone.roughness, tier) },
  },
  
  materials: {
    limestone: {
      color: "#c8b89a",
      map: { texture: "limestone_albedo" },
      normal_map: { texture: "limestone_normal" },
      normal_scale: 1.0,
      roughness: 0.85,
      metallic_roughness_map: { texture: "limestone_roughness" },
      metalness: 0,
    },
  },
  
  nodes: {
    test_wall: {
      mesh: {
        geometry: { box: { size: [2, 3, 0.5] } },
        material: "limestone",
      },
      transform: { position: [0, 0, -5] },
    },
  },
  
  lighting: {
    lights: {
      sun: {
        directional: {
          color: "#ffffff",
          intensity: 1.0,
          direction: [0.5, -1, -0.5],
        },
      },
    },
  },
  
  camera: {
    position: [0, 1.5, 0],
    target: [0, 1.5, -5],
    fov: 70,
  },
});

console.log(JSON.stringify(scene, null, 2));
