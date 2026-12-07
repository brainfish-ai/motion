/**
 * Desk lamp reference: a studio render made by Motion SDK, standing in for a
 * photo. It is built separately from the three passes (its own proportions,
 * a hinge knob and a slightly different shade) and rendered to
 * `reference.png` by `demos/build.ts`. In real use the reference is your
 * photo; this one is original, so the repo ships no third-party image.
 */
import { mesh } from "@motion-sdk/scene";
import { frameHeight, propScene, referenceCamera } from "../../src/index.ts";

const distance = 9;
export const unit = frameHeight(distance);

export const scene = propScene({
  reference: { width: 512, height: 512 },
  camera: referenceCamera({ distance, fov: 25, elevation: 4, target: [0, 2, 0] }),
  materials: {
    paint: { color: "#3b7076", metalness: 0.2, roughness: 0.4 },
    base: { preset: "matte_clay", color: "#3c4247" },
    steel: { preset: "brushed_metal", color: "#dde1e5" },
  },
  nodes: {
    lamp: {},
    base: {
      parent: "lamp",
      transform: { position: [0, 0.68, 0] },
      mesh: mesh({ cylinder: { radius: 0.6, height: 0.16, segments: 64 } }, { material: "base" }),
    },
    arm: {
      parent: "lamp",
      transform: { position: [-0.3, 2.07, 0], rotation: [0, 0, 20] },
      mesh: mesh({ cylinder: { radius: 0.045, height: 2.84 } }, { material: "paint" }),
    },
    elbow: {
      parent: "lamp",
      transform: { position: [-0.79, 3.4, 0], rotation: [90, 0, 0] },
      mesh: mesh({ cylinder: { radius: 0.08, height: 0.17 } }, { material: "steel" }),
    },
    forearm: {
      parent: "lamp",
      transform: { position: [-0.36, 3.1, 0], rotation: [0, 0, -123] },
      mesh: mesh({ cylinder: { radius: 0.04, height: 1.06 } }, { material: "paint" }),
    },
    collar: {
      parent: "lamp",
      transform: { position: [0.09, 2.8, 0], rotation: [0, 0, -123] },
      mesh: mesh({ cylinder: { radius: 0.058, height: 0.13 } }, { material: "steel" }),
    },
    shade: {
      parent: "lamp",
      transform: { position: [0.37, 2.55, 0], rotation: [-14, 0, 21] },
      mesh: mesh({ cone: { radius: 0.42, height: 0.82, segments: 48 } }, { material: "paint" }),
    },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
