/**
 * HAND-AUTHORED live example for the docs (Gaussian splats: Animated Meshes).
 *
 * Pip as a splat cloud: `splats.meshes` samples the skinned body and the head
 * from examples/ts/pip-character.ts, one colour per glTF part, and
 * `animation` plays a clip on the body, so every splat rides the joints of
 * the triangle it was sampled from. Splats load the opt-in splat bundle.
 */
import { defineScene } from "@motion-sdk/scene";
import { NECK, PIP } from "../pip-character.ts";

export const scene = defineScene({
  canvas: { width: 1600, height: 900, fps: 60 },
  camera: { position: [0, 0.95, 3.2], target: [0, 0.8, 0], fov: 32 },
  environment: { background: { radial_gradient: { inner: "#20263a", outer: "#0a0c14" } } },
  nodes: {
    pip: {
      splats: {
        spacing: 0.014,
        light: { sun_intensity: 0.9 },
        meshes: [
          {
            src: `${PIP}/body.glb`,
            animation: { clip: "wave" },
            parts: {
              torso: { color: "#e2603a", noise: 0.15 },
              sleeves: { color: "#e2603a", noise: 0.15 },
              neck: { color: "#eeb08c" },
              hands: { color: "#eeb08c" },
              legs: { color: "#2d3c66", noise: 0.1 },
              shoes: { color: "#f0b544" },
            },
          },
          {
            src: `${PIP}/head.glb`,
            position: NECK,
            parts: {
              head: { color: "#eeb08c", noise: 0.05 },
              nose: { color: "#e39478" },
              cheeks: { color: "#f59a94" },
              mouth: { color: "#4a1622" },
              brows: { color: "#4a2a20" },
              hat: { color: "#1f6f62", noise: 0.2 },
              pom: { color: "#f4e6c9", noise: 0.2 },
            },
          },
          { src: `${PIP}/eyes.glb`, position: [NECK[0], NECK[1] + 0.27, NECK[2]], parts: { eyes: { color: "#17121c" } } },
        ],
      },
    },
  },
  timeline: { duration: 600 },
  post: { tone_mapping: "agx", msaa: 4 },
});

const clip = (name: string) => [{ op: "replace", path: "/nodes/pip/splats/meshes/0/animation/clip", value: name }];

/** Buttons and orbit (apps/docs/lib/live.ts). */
export const live = {
  hint: "Drag to orbit. Each button patches the cloud's clip; the splats re-bake for the new clip, then follow its joints.",
  orbit: { position: [0, 0.95, 3.2] as [number, number, number], target: [0, 0.8, 0] as [number, number, number], fov: 32, minDistance: 1.4, maxDistance: 6, maxPolar: 95 },
  actions: {
    list: [
      { label: "wave", patch: clip("wave") },
      { label: "cheer", patch: clip("cheer") },
      { label: "shrug", patch: clip("shrug") },
    ],
  },
};

export default scene;
