/**
 * Desk lamp, pass 1: blockout. A disc base, one long arm leaning left, a
 * short arm and a cone shade, eyeballed in mid-grey clay with the camera
 * straight on.
 */
import { mesh } from "@motion-sdk/scene";
import { propScene, referenceCamera } from "../../src/index.ts";

export const scene = propScene({
  reference: { width: 512, height: 512 },
  camera: referenceCamera({ distance: 10, fov: 25, target: [0, 1.6, 0] }),
  materials: { clay: { preset: "matte_clay", color: "#7a7a7a" } },
  nodes: {
    lamp: {},
    base: { parent: "lamp", mesh: mesh({ cylinder: { radius: 0.7, height: 0.15 } }, { material: "clay" }) },
    arm: {
      parent: "lamp",
      transform: { position: [-0.3, 1.4, 0], rotation: [0, 0, 15] },
      mesh: mesh({ cylinder: { radius: 0.06, height: 2.8 } }, { material: "clay" }),
    },
    forearm: {
      parent: "lamp",
      transform: { position: [0, 2.7, 0], rotation: [0, 0, -100] },
      mesh: mesh({ cylinder: { radius: 0.06, height: 1.2 } }, { material: "clay" }),
    },
    shade: {
      parent: "lamp",
      transform: { position: [0.6, 2.4, 0], rotation: [0, 0, 30] },
      mesh: mesh({ cone: { radius: 0.35, height: 0.7 } }, { material: "clay" }),
    },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
