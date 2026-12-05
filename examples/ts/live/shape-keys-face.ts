/**
 * HAND-AUTHORED live example for the docs (Models: Morph Targets).
 *
 * Pip's face up close. The mouth, brows and eyes are glTF morph targets
 * (Blender shape keys) written by examples/ts/pip-character.ts. Each slider
 * under the stage calls `player.setMorphWeights(node, { name: weight })`,
 * which drives a weight every frame without a patch. `model.morph` would pin
 * one in the scene instead.
 */
import { defineScene } from "@motion-sdk/scene";
import { NECK, pipEyesNode, pipHeadNodes, pipMaterials } from "../pip-character.ts";

export const scene = defineScene({
  canvas: { width: 1600, height: 900, fps: 60 },
  camera: { position: [0, 1.22, 1.55], target: [0, 1.21, 0], fov: 30 },
  environment: { background: { radial_gradient: { inner: "#fbeee2", outer: "#e2c3b0" } }, reflections: "studio" },
  lighting: { rig: "studio_soft", lights: { key: { directional: { direction: [-0.5, -0.8, -1], intensity: 1.1, color: "#fff1e2" } } } },
  materials: pipMaterials,
  nodes: {
    head: { transform: { position: NECK, rotation: [4, -14, 0] } },
    ...pipHeadNodes("head"),
    eyes: pipEyesNode("head"),
  },
  timeline: { duration: 10 },
  post: { tone_mapping: "agx", msaa: 4, grade: { saturation: 1.15, contrast: 1.06 } },
});

/** Sliders under the stage (apps/docs/lib/live.ts). */
export const live = {
  hint: "Drag a slider: each one is a shape key weight, set live with player.setMorphWeights.",
  controls: [
    { kind: "morph", label: "smile", node: "head_mouth", target: "smile", value: 0.5 },
    { kind: "morph", label: "open", node: "head_mouth", target: "open" },
    { kind: "morph", label: "oh", node: "head_mouth", target: "oh" },
    { kind: "morph", label: "brows raise", node: "head_brows", target: "raise" },
    { kind: "morph", label: "brows worry", node: "head_brows", target: "worry" },
    { kind: "morph", label: "blink", node: "eyes", target: "blink" },
    { kind: "morph", label: "happy eyes", node: "eyes", target: "happy" },
    { kind: "morph", label: "wide eyes", node: "eyes", target: "wide" },
  ],
};

export default scene;
