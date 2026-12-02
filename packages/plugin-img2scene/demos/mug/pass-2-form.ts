/**
 * Mug, pass 2: form. Proportions measured off the photo (frame height 4
 * world units at this camera, so a photo fraction times 4 is a size): body
 * 0.41 of the frame wide and 0.48 tall, a 10 degree look down (the rim
 * ellipse is 0.17 of the body width), a looped handle from a torus stood
 * upright and stretched, a rolled rim and the inside floor. Still clay.
 */
import { mesh } from "@motion-sdk/scene";
import { frameHeight, propScene, referenceCamera } from "../../src/index.ts";

const distance = 9;
export const unit = frameHeight(distance); // ≈ 4 world units per frame height

export const scene = propScene({
  reference: { width: 512, height: 512 },
  camera: referenceCamera({ distance, fov: 25, elevation: 10 }),
  materials: { clay: { preset: "matte_clay", color: "#7a7a7a" } },
  nodes: {
    mug: { transform: { position: [-0.1, -0.05, 0] } },
    body: { parent: "mug", mesh: mesh({ cylinder: { radius: 0.82, height: 1.95, segments: 64 } }, { material: "clay" }) },
    rim: {
      parent: "mug",
      transform: { position: [0, 0.975, 0] },
      mesh: mesh({ torus: { radius: 0.79, tube: 0.035 } }, { material: "clay" }),
    },
    inside: {
      parent: "mug",
      transform: { position: [0, 0.97, 0] },
      mesh: mesh({ cylinder: { radius: 0.76, height: 0.02, segments: 64 } }, { material: "clay" }),
    },
    handle: {
      parent: "mug",
      transform: { position: [0.95, 0.12, 0], rotation: [90, 0, 0], scale: [1, 1, 1.18] },
      mesh: mesh({ torus: { radius: 0.5, tube: 0.1 } }, { material: "clay" }),
    },
  },
});

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
