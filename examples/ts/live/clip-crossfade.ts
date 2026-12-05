/**
 * HAND-AUTHORED live example for the docs (Models: Blending Clips).
 *
 * Pip's body is one skinned glTF with four clips (examples/ts/pip-character.ts).
 * The buttons replace `animation.clip`; `fade` crossfades from the old clip
 * to the new one. `layers` adds the `wave` clip on top as an additive layer,
 * so its weight slider adds a wave to whatever the body is doing.
 */
import { defineScene, type ModelAnimation } from "@motion-sdk/scene";
import { NECK, PIP, pipEyesNode, pipHeadNodes, pipMaterials } from "../pip-character.ts";

const animation: ModelAnimation = { clip: "idle", fade: 0.45, layers: [{ clip: "wave", additive: true, weight: 0 }] };

export const scene = defineScene({
  canvas: { width: 1600, height: 900, fps: 60 },
  camera: { position: [0, 0.95, 3.3], target: [0, 0.82, 0], fov: 32 },
  environment: { background: { radial_gradient: { inner: "#f4f1ff", outer: "#cfc8e6" } }, reflections: "studio" },
  lighting: { rig: "studio_soft", shadows: { softness: 2, strength: 0.5 }, lights: { key: { directional: { direction: [-0.5, -1, -0.7], intensity: 1.2, cast_shadows: true } } } },
  materials: { ...pipMaterials, clay: { color: "#7d9fc4", roughness: 0.85, sheen: 0.6, sheen_color: "#dbe8f7" }, floor: { color: "#ddd5ef", roughness: 0.9 } },
  nodes: {
    floor: { transform: { position: [0, -0.02, 0] }, mesh: { geometry: { cylinder: { radius: 0.7, height: 0.04, segments: 64 } }, material: "floor", cast_shadows: false } },
    // The whole body file on one node, in one material (a onesie).
    pip: { mesh: { geometry: { model: { src: `${PIP}/body.glb`, animation } }, material: "clay" } },
    head: { transform: { position: NECK } },
    ...pipHeadNodes("head"),
    eyes: pipEyesNode("head", {}, { clip: "blink" }),
  },
  // Long, so the scene clock doesn't wrap during a crossfade.
  timeline: { duration: 600 },
  post: { tone_mapping: "agx", msaa: 4, grade: { saturation: 1.1 } },
});

const clip = (name: string) => [{ op: "replace", path: "/nodes/pip/mesh/geometry/model/animation/clip", value: name }];

/** Buttons and sliders under the stage (apps/docs/lib/live.ts). */
export const live = {
  hint: "Pick a clip: it crossfades over `fade` seconds. The wave slider adds the wave clip as an additive layer.",
  actions: {
    list: [
      { label: "idle", patch: clip("idle") },
      { label: "wave", patch: clip("wave") },
      { label: "cheer", patch: clip("cheer") },
      { label: "shrug", patch: clip("shrug") },
    ],
  },
  controls: [
    { kind: "range", label: "fade", path: "/nodes/pip/mesh/geometry/model/animation/fade", min: 0, max: 1.5, step: 0.05, value: 0.45, unit: "s" },
    { kind: "range", label: "wave layer", path: "/nodes/pip/mesh/geometry/model/animation/layers/0/weight", min: 0, max: 1, step: 0.01, value: 0 },
  ],
};

export default scene;
