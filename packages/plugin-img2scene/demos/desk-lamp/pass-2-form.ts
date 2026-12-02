/**
 * Desk lamp, pass 2: form. Every part placed from points read off the photo
 * (frame height 4 world units at this camera, camera target 2 up, so photo
 * (u, v) is world ((u - 0.5) * 4, (0.5 - v) * 4 + 2)): the arm runs from
 * the base at (0.545, 0.815) to the elbow at (0.30, 0.155), the forearm on
 * to the shade collar at (0.515, 0.30), and the shade opens around
 * (0.645, 0.445). A cylinder stands along +y, so rotating it θ about z
 * points it at (-sin θ, cos θ). The shade also
 * tips 25 degrees toward the camera, which is why its opening shows. Joints
 * added. Still clay.
 */
import { mesh } from "@motion-sdk/scene";
import { frameHeight, propScene, referenceCamera } from "../../src/index.ts";

const distance = 9;
export const unit = frameHeight(distance); // ≈ 4

export const scene = propScene({
  reference: { width: 512, height: 512 },
  camera: referenceCamera({ distance, fov: 25, elevation: 4, target: [0, 2, 0] }),
  materials: { clay: { preset: "matte_clay", color: "#7a7a7a" } },
  nodes: {
    lamp: {},
    base: {
      parent: "lamp",
      transform: { position: [0, 0.6, 0] },
      mesh: mesh({ cylinder: { radius: 0.62, height: 0.16, segments: 64 } }, { material: "clay" }),
    },
    arm: {
      parent: "lamp",
      transform: { position: [-0.31, 2.06, 0], rotation: [0, 0, 20.4] },
      mesh: mesh({ cylinder: { radius: 0.042, height: 2.82 } }, { material: "clay" }),
    },
    elbow: {
      parent: "lamp",
      transform: { position: [-0.8, 3.38, 0], rotation: [90, 0, 0] },
      mesh: mesh({ cylinder: { radius: 0.075, height: 0.16 } }, { material: "clay" }),
    },
    forearm: {
      parent: "lamp",
      transform: { position: [-0.37, 3.09, 0], rotation: [0, 0, -124] },
      mesh: mesh({ cylinder: { radius: 0.038, height: 1.04 } }, { material: "clay" }),
    },
    collar: {
      parent: "lamp",
      transform: { position: [0.07, 2.8, 0], rotation: [0, 0, -124] },
      mesh: mesh({ cylinder: { radius: 0.055, height: 0.12 } }, { material: "clay" }),
    },
    shade: {
      parent: "lamp",
      transform: { position: [0.42, 2.45, 0], rotation: [-25, 0, 30] },
      mesh: mesh({ cone: { radius: 0.4, height: 0.8, segments: 48 } }, { material: "clay" }),
    },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
