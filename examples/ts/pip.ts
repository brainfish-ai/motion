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
  // Backdrop: soft volumetric halo behind Pip, secondary glow, and elevated textured plinth
  halo: { transform: { position: [0, 1.05, -1.65], rotation: [90, 0, 0] }, mesh: { geometry: { cylinder: { radius: 1.3, height: 0.01, segments: 96 } }, material: "halo", cast_shadows: false, receive_shadows: false } },
  glow: { transform: { position: [0.15, 0.95, -1.68], rotation: [90, 0, 0] }, mesh: { geometry: { cylinder: { radius: 0.65, height: 0.01, segments: 64 } }, material: "glow", cast_shadows: false, receive_shadows: false } },
  plinth: { transform: { position: [0, -0.045, 0] }, mesh: { geometry: { cylinder: { radius: 0.68, height: 0.12, segments: 72 } }, material: "plinth", cast_shadows: false } },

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
  plinth: { color: "#ffffff", roughness: 0.75, metalness: 0.05, map: { texture: "pedestal_clay_albedo", repeat: [4, 4] }, normal_map: { texture: "pedestal_clay_normal", repeat: [4, 4] }, normal_scale: 0.6, occlusion_map: { texture: "pedestal_clay_ao", repeat: [4, 4] } },
  halo: { color: "#a8d8f2", emissive: "#b5e0f8", emissive_intensity: 0.9, unlit: true },
  glow: { color: "#ffecd2", emissive: "#ffecd2", emissive_intensity: 1.6, unlit: true },
};

export const scene = defineScene({
  canvas: { width: 1600, height: 1000, fps: 60 },
  camera: { position: [0, 1.0, 3.9], target: [0, 0.8, 0], fov: 30 },
  environment: {
    background: { radial_gradient: { inner: "#e8d8c8", outer: "#b8d8f0" } },
    reflections: "studio",
  },
  textures: {
    knit_teal_albedo: { src: "/showcase/pip-nb3/tex/512/knit_teal_albedo.jpg" },
    knit_teal_normal: { src: "/showcase/pip-nb3/tex/1k/knit_teal_normal.png" },
    knit_teal_ao: { src: "/showcase/pip-nb3/tex/512/knit_teal_ao.jpg" },
    knit_orange_albedo: { src: "/showcase/pip-nb3/tex/512/knit_orange_albedo.jpg" },
    knit_orange_normal: { src: "/showcase/pip-nb3/tex/1k/knit_orange_normal.png" },
    knit_orange_ao: { src: "/showcase/pip-nb3/tex/512/knit_orange_ao.jpg" },
    denim_blue_albedo: { src: "/showcase/pip-nb3/tex/512/denim_blue_albedo.jpg" },
    denim_blue_normal: { src: "/showcase/pip-nb3/tex/1k/denim_blue_normal.png" },
    denim_blue_ao: { src: "/showcase/pip-nb3/tex/512/denim_blue_ao.jpg" },
    shoe_yellow_albedo: { src: "/showcase/pip-nb3/tex/512/shoe_yellow_albedo.jpg" },
    shoe_yellow_roughness: { src: "/showcase/pip-nb3/tex/512/shoe_yellow_roughness.jpg" },
    pedestal_clay_albedo: { src: "/showcase/pip-nb3/tex/512/pedestal_clay_albedo.jpg" },
    pedestal_clay_normal: { src: "/showcase/pip-nb3/tex/1k/pedestal_clay_normal.png" },
    pedestal_clay_ao: { src: "/showcase/pip-nb3/tex/512/pedestal_clay_ao.jpg" },
  },
  lighting: {
    rig: "studio_soft",
    rig_intensity: 0.65,
    shadows: { softness: 2.8, strength: 0.72, cascades: 2 },
    lights: {
      // Warm key from upper left with strong shadows for depth
      key: { directional: { direction: [-0.6, -1, -0.5], intensity: 2.4, color: "#fff4e0", cast_shadows: true } },
      // Cool fill from the right for dimension
      fill: { directional: { direction: [0.7, -0.2, -0.4], intensity: 0.95, color: "#c2d5ff" } },
      // Stronger rim from behind for silhouette definition
      rim: { directional: { direction: [0.4, -0.3, 1], intensity: 1.5, color: "#ffdeb8" } },
      // Subtle accent from below to lift shadows
      bounce: { directional: { direction: [0, 1, 0.3], intensity: 0.4, color: "#f5e6d3" } },
    },
  },
  materials,
  nodes,
  // Long, so the scene clock rarely wraps: the crossfades measure from the
  // time of the switch.
  timeline: { duration: 600 },
  post: {
    tone_mapping: "agx",
    exposure: 0.08,
    msaa: 4,
    bloom: 0.22,
    bloom_threshold: 1.3,
    bloom_radius: 0.65,
    vignette: 0.14,
    mist: 0.05,
    grade: { contrast: 1.12, saturation: 1.28, temperature: 0.04, shadows: "#4a5878", highlights: "#fff0d8", split: 0.3 },
    grain: 0.015,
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
