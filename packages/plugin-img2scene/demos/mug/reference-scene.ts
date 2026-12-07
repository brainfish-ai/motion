/**
 * Mug reference: a studio render made by Motion SDK, standing in for a photo.
 * It is built separately from the three passes (a slightly different cup:
 * a foot ring, a thicker rim and its own handle) and rendered to
 * `reference.png` by `demos/build.ts`. In real use the reference is your
 * photo; this one is original, so the repo ships no third-party image.
 */
import { mesh } from "@motion-sdk/scene";
import { frameHeight, propScene, referenceCamera } from "../../src/index.ts";

const distance = 9;
export const unit = frameHeight(distance);

export const scene = propScene({
  reference: { width: 512, height: 512 },
  camera: referenceCamera({ distance, fov: 25, elevation: 10 }),
  materials: {
    glaze: { preset: "ceramic", color: "#cc5a2c", roughness: 0.18 },
    inner: { preset: "ceramic", color: "#e8a07c", roughness: 0.3 },
  },
  nodes: {
    mug: { transform: { position: [-0.08, 0.08, 0] } },
    body: { parent: "mug", mesh: mesh({ cylinder: { radius: 0.84, height: 1.9, segments: 64 } }, { material: "glaze" }) },
    foot: {
      parent: "mug",
      transform: { position: [0, -0.93, 0] },
      mesh: mesh({ torus: { radius: 0.78, tube: 0.06 } }, { material: "glaze" }),
    },
    rim: {
      parent: "mug",
      transform: { position: [0, 0.95, 0] },
      mesh: mesh({ torus: { radius: 0.8, tube: 0.05 } }, { material: "glaze" }),
    },
    inside: {
      parent: "mug",
      transform: { position: [0, 0.94, 0] },
      mesh: mesh({ cylinder: { radius: 0.76, height: 0.02, segments: 64 } }, { material: "inner" }),
    },
    handle: {
      parent: "mug",
      transform: { position: [1.02, 0.08, 0], rotation: [90, 0, 0], scale: [1, 1, 1.12] },
      mesh: mesh({ torus: { radius: 0.5, tube: 0.11 } }, { material: "glaze" }),
    },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
