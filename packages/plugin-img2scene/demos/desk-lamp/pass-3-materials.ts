/**
 * Desk lamp, pass 3: materials, plus pass 2's hints. Satin teal paint for
 * the arms and shade, a matte charcoal base (a glossy one caught the key
 * light and read as backdrop) and brushed steel joints, colours taken from
 * the photo's swatches. Silhouette fixes from the pass 2 sheet: the shade
 * showed too much of its opening and sat right of the photo's (red on its
 * left edge), and the base sat a little low.
 */
import { mesh } from "@motion-sdk/scene";
import { frameHeight, propScene, referenceCamera } from "../../src/index.ts";

const distance = 9;
export const unit = frameHeight(distance); // ≈ 4

export const scene = propScene({
  reference: { width: 512, height: 512 },
  camera: referenceCamera({ distance, fov: 25, elevation: 4, target: [0, 2, 0] }),
  materials: {
    paint: { color: "#3f6b70", metalness: 0.15, roughness: 0.45 },
    base: { preset: "matte_clay", color: "#474d52" },
    steel: { preset: "brushed_metal", color: "#d4d8dc" },
  },
  nodes: {
    lamp: {},
    base: {
      parent: "lamp",
      transform: { position: [0, 0.67, 0] },
      mesh: mesh({ cylinder: { radius: 0.58, height: 0.15, segments: 64 } }, { material: "base" }),
    },
    arm: {
      parent: "lamp",
      transform: { position: [-0.31, 2.06, 0], rotation: [0, 0, 20.4] },
      mesh: mesh({ cylinder: { radius: 0.042, height: 2.82 } }, { material: "paint" }),
    },
    elbow: {
      parent: "lamp",
      transform: { position: [-0.8, 3.38, 0], rotation: [90, 0, 0] },
      mesh: mesh({ cylinder: { radius: 0.075, height: 0.16 } }, { material: "steel" }),
    },
    forearm: {
      parent: "lamp",
      transform: { position: [-0.37, 3.09, 0], rotation: [0, 0, -124] },
      mesh: mesh({ cylinder: { radius: 0.038, height: 1.04 } }, { material: "paint" }),
    },
    collar: {
      parent: "lamp",
      transform: { position: [0.07, 2.8, 0], rotation: [0, 0, -124] },
      mesh: mesh({ cylinder: { radius: 0.055, height: 0.12 } }, { material: "steel" }),
    },
    shade: {
      parent: "lamp",
      transform: { position: [0.35, 2.55, 0], rotation: [-15, 0, 20] },
      mesh: mesh({ cone: { radius: 0.4, height: 0.8, segments: 48 } }, { material: "paint" }),
    },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
