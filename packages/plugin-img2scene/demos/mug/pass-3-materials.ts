/**
 * Mug, pass 3: materials, plus pass 2's hints. Glossy terracotta glaze from
 * the photo's main swatch (`ceramic`, a clearcoat), a paler glaze inside,
 * and the two silhouette fixes the compare asked for: the mug sat 3% of the
 * frame low, and the handle loop fell short on the right.
 */
import { mesh } from "@motion-sdk/scene";
import { frameHeight, propScene, referenceCamera } from "../../src/index.ts";

const distance = 9;
export const unit = frameHeight(distance);

export const scene = propScene({
  reference: { width: 512, height: 512 },
  camera: referenceCamera({ distance, fov: 25, elevation: 10 }),
  materials: {
    glaze: { preset: "ceramic", color: "#c8532a", roughness: 0.25 },
    inner: { preset: "ceramic", color: "#e3906a", roughness: 0.3 },
  },
  nodes: {
    mug: { transform: { position: [-0.1, 0.07, 0] } },
    body: { parent: "mug", mesh: mesh({ cylinder: { radius: 0.82, height: 1.95, segments: 64 } }, { material: "glaze" }) },
    rim: {
      parent: "mug",
      transform: { position: [0, 0.975, 0] },
      mesh: mesh({ torus: { radius: 0.79, tube: 0.035 } }, { material: "glaze" }),
    },
    inside: {
      parent: "mug",
      transform: { position: [0, 0.97, 0] },
      mesh: mesh({ cylinder: { radius: 0.76, height: 0.02, segments: 64 } }, { material: "inner" }),
    },
    handle: {
      parent: "mug",
      transform: { position: [1.0, 0.1, 0], rotation: [90, 0, 0], scale: [1, 1, 1.18] },
      mesh: mesh({ torus: { radius: 0.5, tube: 0.1 } }, { material: "glaze" }),
    },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
