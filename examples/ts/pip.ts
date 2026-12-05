/**
 * HAND-AUTHORED scene (written by a person with an AI assistant in an
 * editor; not output of the Motion scene model).
 *
 * Pip says hi: a toy character that puts the Blender-style features together.
 *
 * - Clips with crossfades: the body is a skinned glTF with four clips
 *   (idle, wave, cheer, shrug). The buttons under the stage swap `clip`
 *   with a patch, and `fade: 0.45` blends the old clip into the new one
 *   instead of snapping.
 * - Shape keys: the mouth, brows and eyes are glTF morph targets. A looping
 *   `blink` clip keys the eyelids; each mood eases the mouth and brows into
 *   place with `player.setMorphWeights`.
 * - look_at: an empty, `look_target`, follows the pointer (or a finger) in
 *   front of Pip. The head turns toward it, the eyes, which lead, turn the
 *   rest of the way across the face, and the whole body turns a little: three
 *   `look_at` constraints with falling influence. With no pointer the
 *   target wanders, so Pip looks around on its own.
 * - Material layers: sheen on the knitted hat, the sweater and the skin's
 *   peach fuzz; clearcoat on the glossy eyes and vinyl shoes.
 *
 * The model (meshes, skeleton, weights, clips and shape keys) is built in
 * examples/ts/pip-character.ts, which writes the three .glb files to
 * apps/docs/public/showcase/pip/. The `pointer` and `actions` exports tell the
 * /demos page what follows the pointer and what the buttons do.
 *
 *   node examples/ts/pip.ts > pip.json
 */
import { defineScene, type Material, type Node } from "@motion-sdk/scene";
import { BODY_PARTS, NECK, pipBodyNodes, pipEyesNode, pipHeadNodes, pipMaterials } from "./pip-character.ts";

const FADE = 0.45;

const nodes: Record<string, Node> = {
  // Backdrop: a warm disc behind Pip and a soft round plinth.
  sun: { transform: { position: [0.08, 1.02, -1.6], rotation: [90, 0, 0] }, mesh: { geometry: { cylinder: { radius: 1.05, height: 0.01, segments: 64 } }, material: "sun", cast_shadows: false, receive_shadows: false } },
  plinth: { transform: { position: [0, -0.05, 0] }, mesh: { geometry: { cylinder: { radius: 0.62, height: 0.1, segments: 64 } }, material: "plinth", cast_shadows: false } },

  // What the pointer moves (see `pointer`): empties in front of Pip.
  look_target: { transform: { position: [0, 1.25, 1.6] } },
  body_target: { transform: { position: [0, 0, 1.6] } },

  // The body turns a little toward the pointer, about its feet.
  pip: { constrain: [{ look_at: { at: "body_target", influence: 0.28 } }] },
  // The head turns most of the way, about the neck.
  head: { parent: "pip", transform: { position: NECK }, constrain: [{ look_at: { at: "look_target", influence: 0.8 } }] },
  // The eyes lead: they turn the rest of the way, across the face.
  eyes: pipEyesNode("head", { constrain: [{ look_at: { at: "look_target", influence: 0.3 } }] }, { clip: "blink" }),
  ...pipBodyNodes("pip", { clip: "idle", fade: FADE }),
  ...pipHeadNodes("head"),
};

const materials: Record<string, Material> = {
  ...pipMaterials,
  plinth: { color: "#e2c4b2", roughness: 0.8 },
  sun: { color: "#9fd0e6", unlit: true },
};

export const scene = defineScene({
  canvas: { width: 1600, height: 1000, fps: 60 },
  camera: { position: [0, 1.0, 3.9], target: [0, 0.8, 0], fov: 30 },
  environment: {
    background: { radial_gradient: { inner: "#fbeee2", outer: "#e6cbb9" } },
    reflections: "studio",
  },
  lighting: {
    rig: "studio_soft",
    rig_intensity: 0.85,
    shadows: { softness: 2.2, strength: 0.55 },
    lights: {
      key: { directional: { direction: [-0.5, -1, -0.7], intensity: 1.25, color: "#fff1e2", cast_shadows: true } },
      rim: { directional: { direction: [0.8, -0.3, 1], intensity: 0.9, color: "#d9c8ff" } },
    },
  },
  materials,
  nodes,
  // Long, so the scene clock rarely wraps: the crossfades measure from the
  // time of the switch.
  timeline: { duration: 600 },
  post: {
    tone_mapping: "agx",
    exposure: 0,
    msaa: 4,
    vignette: 0.18,
    grade: { contrast: 1.08, saturation: 1.18 },
  },
});

/** Pointer follow for the /demos page: each empty moves in the plane `z`, over `x` and `y`, as the pointer crosses the canvas. */
export const pointer = {
  targets: [
    { node: "look_target", x: [-1.5, 1.5], y: [0.35, 2.0], z: 1.6 },
    { node: "body_target", x: [-1.5, 1.5], y: [0, 0], z: 1.6 },
  ],
  smoothing: 0.18,
  /** With no pointer for this long, the targets wander on their own. */
  idleAfter: 2.5,
};

const clip = (name: string) =>
  Object.keys(BODY_PARTS).map((part) => ({ op: "replace" as const, path: `/nodes/body_${part}/mesh/geometry/model/animation/clip`, value: name }));

/** Moods for the buttons under the stage: a clip (crossfaded by `fade`) and shape key weights, eased over `ease` seconds. */
export const actions = {
  ease: 0.35,
  attract: 3.6,
  list: [
    { label: "Wave", key: "1", patch: clip("wave"), morph: { head_mouth: { smile: 1, open: 0.25, oh: 0 }, head_brows: { raise: 0.5, worry: 0 }, eyes: { happy: 0, wide: 0.15 } } },
    { label: "Cheer", key: "2", patch: clip("cheer"), morph: { head_mouth: { smile: 0.7, open: 0.85, oh: 0 }, head_brows: { raise: 1, worry: 0 }, eyes: { happy: 0.95, wide: 0 } } },
    { label: "Shrug", key: "3", patch: clip("shrug"), morph: { head_mouth: { smile: 0, open: 0, oh: 0.55 }, head_brows: { raise: 0.35, worry: 0.9 }, eyes: { happy: 0, wide: 0.35 } } },
    { label: "Idle", key: "4", patch: clip("idle"), morph: { head_mouth: { smile: 0.45, open: 0, oh: 0 }, head_brows: { raise: 0, worry: 0 }, eyes: { happy: 0, wide: 0 } } },
  ],
};

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;
