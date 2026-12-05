/**
 * HAND-AUTHORED live example for the docs (Rigging: Constraints).
 *
 * A glowing orb follows your pointer (it wanders on its own when you stop).
 * Three `look_at` constraints aim at it: Pip's head turns most of the way,
 * the eyes, a child of the head, turn the rest of the way across the face,
 * and a little camera on a tripod tracks it with its lens. The slider patches
 * the head's `influence`.
 */
import { defineScene } from "@motion-sdk/scene";
import { NECK, pipEyesNode, pipHeadNodes, pipMaterials } from "../pip-character.ts";

export const scene = defineScene({
  canvas: { width: 1600, height: 900, fps: 60 },
  camera: { position: [0, 1.15, 3.4], target: [0, 1.0, 0], fov: 34 },
  environment: { background: { radial_gradient: { inner: "#e9f3ef", outer: "#bcd3cb" } }, reflections: "studio" },
  lighting: { rig: "studio_soft", lights: { orb: { point: { parent: "orb", position: [0, 0, 0], color: "#ffd27a", intensity: 2.5, range: 3 } } } },
  materials: {
    ...pipMaterials,
    orb: { color: "#ffd27a", emissive: "#ffb43a", emissive_intensity: 3 },
    cam: { color: "#2b2f36", roughness: 0.35, clearcoat: 1, clearcoat_roughness: 0.1 },
    lens: { color: "#0d1016", roughness: 0.05, metalness: 1 },
    stand: { color: "#9aa3ad", roughness: 0.4, metalness: 1 },
    floor: { color: "#cfe0d9", roughness: 0.9 },
  },
  nodes: {
    floor: { transform: { rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [12, 12] } }, material: "floor", cast_shadows: false } },
    // The target: the page moves it with the pointer (see `live.pointer`).
    orb: { transform: { position: [0, 1.3, 1.4] }, mesh: { geometry: { sphere: { radius: 0.06, segments: 32 } }, material: "orb", cast_shadows: false } },

    head: { transform: { position: [-0.55, NECK[1] - 0.25, 0] }, constrain: [{ look_at: { at: "orb", influence: 0.8 } }] },
    ...pipHeadNodes("head"),
    eyes: pipEyesNode("head", { constrain: [{ look_at: { at: "orb", influence: 0.3 } }] }),
    neck: { transform: { position: [-0.55, 0.3, 0] }, mesh: { geometry: { cylinder: { radius: 0.07, height: 0.75 } }, material: "skin" } },

    tripod: { transform: { position: [0.75, 0.42, 0] }, mesh: { geometry: { cylinder: { radius: 0.025, height: 0.84 } }, material: "stand" } },
    cam: { transform: { position: [0.75, 0.9, 0] }, constrain: [{ look_at: { at: "orb" } }], mesh: { geometry: { rounded_box: { size: [0.26, 0.18, 0.22], radius: 0.04 } }, material: "cam" } },
    lens: { parent: "cam", transform: { position: [0, 0, 0.15], rotation: [90, 0, 0] }, mesh: { geometry: { cylinder: { radius: 0.06, height: 0.1 } }, material: "lens" } },
  },
  timeline: { duration: 10 },
  post: { tone_mapping: "agx", msaa: 4, bloom: 0.6, bloom_radius: 0.5 },
});

/** Pointer follow and a slider (apps/docs/lib/live.ts). */
export const live = {
  hint: "Move your mouse over the page, or touch the stage: the orb follows and everything looks at it.",
  pointer: { targets: [{ node: "orb", x: [-1.6, 1.6] as [number, number], y: [0.35, 1.9] as [number, number], z: 1.4 }], smoothing: 0.12, idleAfter: 2 },
  controls: [{ kind: "range", label: "head influence", path: "/nodes/head/constrain/0/look_at/influence", min: 0, max: 1, value: 0.8 }],
};

export default scene;
