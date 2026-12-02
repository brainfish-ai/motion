/**
 * Mug, pass 1: blockout. Big shapes in clay, eyeballed from the photo: a
 * cylinder for the body and a box for the handle, camera straight on.
 */
import { mesh } from "@motion-sdk/scene";
import { propScene, referenceCamera } from "../../src/index.ts";

export const scene = propScene({
  reference: { width: 512, height: 512 },
  camera: referenceCamera({ distance: 9, fov: 25 }),
  // Mid-grey clay, darker than the backdrop, so the silhouette masks cleanly.
  materials: { clay: { preset: "matte_clay", color: "#7a7a7a" } },
  nodes: {
    mug: {},
    body: { parent: "mug", mesh: mesh({ cylinder: { radius: 0.7, height: 1.6 } }, { material: "clay" }) },
    handle: {
      parent: "mug",
      transform: { position: [0.95, 0, 0] },
      mesh: mesh({ box: { size: [0.5, 1, 0.15] } }, { material: "clay" }),
    },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
