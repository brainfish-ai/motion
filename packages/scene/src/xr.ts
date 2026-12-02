/**
 * WebXR scenes: the controller and hand nodes `@motion-sdk/core/xr` drives
 * from the headset every frame, as plain scene nodes an agent can restyle.
 *
 * ```ts
 * import { defineXRScene } from "@motion-sdk/scene/xr";
 * export default defineXRScene({ nodes: { orb: { ... } } });
 * ```
 *
 * The XR player places nodes with these ids (see {@link xrNodeId}) through
 * runtime overrides and shows or hides them as controllers and hands come
 * and go: `xr_<hand>_ray` (target ray, beam along -Z), `xr_<hand>_grip`
 * (where the controller is held) and `xr_<hand>_hand_<joint>` (one per hand
 * joint, scaled to the joint's radius, under the `xr_<hand>_hand` group).
 * Units are meters with the floor at y = 0.
 */
import type { Color, Material, Node, Scene } from "./generated.ts";

export type XRHandedness = "left" | "right";

/** The 25 WebXR hand joints, in `XRHand` order. */
export const XR_HAND_JOINTS = [
  "wrist",
  "thumb-metacarpal",
  "thumb-phalanx-proximal",
  "thumb-phalanx-distal",
  "thumb-tip",
  "index-finger-metacarpal",
  "index-finger-phalanx-proximal",
  "index-finger-phalanx-intermediate",
  "index-finger-phalanx-distal",
  "index-finger-tip",
  "middle-finger-metacarpal",
  "middle-finger-phalanx-proximal",
  "middle-finger-phalanx-intermediate",
  "middle-finger-phalanx-distal",
  "middle-finger-tip",
  "ring-finger-metacarpal",
  "ring-finger-phalanx-proximal",
  "ring-finger-phalanx-intermediate",
  "ring-finger-phalanx-distal",
  "ring-finger-tip",
  "pinky-finger-metacarpal",
  "pinky-finger-phalanx-proximal",
  "pinky-finger-phalanx-intermediate",
  "pinky-finger-phalanx-distal",
  "pinky-finger-tip",
] as const;

export type XRHandJoint = (typeof XR_HAND_JOINTS)[number];

/** Ids of the nodes the XR player drives. */
export const xrNodeId = {
  /** Target ray pose (pointing along -Z); its beam is `xr_<hand>_ray_beam`. */
  ray: (hand: XRHandedness) => `xr_${hand}_ray` as const,
  /** Grip pose: the controller body. */
  grip: (hand: XRHandedness) => `xr_${hand}_grip` as const,
  /** Group holding one hand's joints (shown while the hand is tracked). */
  hand: (hand: XRHandedness) => `xr_${hand}_hand` as const,
  /** One hand joint, e.g. `xr_left_hand_index_finger_tip`. */
  joint: (hand: XRHandedness, joint: XRHandJoint) => `xr_${hand}_hand_${joint.replace(/-/g, "_")}` as const,
};

export interface XRRigOptions {
  /** Controller rays and grips (default true). */
  controllers?: boolean;
  /** Tracked hand joints (default true). */
  hands?: boolean;
  /** Beam length in meters (default 2). */
  rayLength?: number;
  /** Beam color (default a soft cyan). */
  rayColor?: Color;
  /** Controller body color. */
  gripColor?: Color;
  /** Hand joint color. */
  handColor?: Color;
}

/** Event names the XR player sends to the scene's state machines. */
export type XREvent =
  | "xr_select"
  | "xr_select_left"
  | "xr_select_right"
  | "xr_squeeze"
  | "xr_squeeze_left"
  | "xr_squeeze_right";

/**
 * Controller and hand nodes (hidden until tracked) and their materials, to
 * spread into a scene. {@link defineXRScene} adds them for you.
 */
export function xrRig(options: XRRigOptions = {}): { nodes: Record<string, Node>; materials: Record<string, Material> } {
  const length = options.rayLength ?? 2;
  const nodes: Record<string, Node> = {};
  const materials: Record<string, Material> = {};
  const hands: XRHandedness[] = ["left", "right"];
  if (options.controllers ?? true) {
    materials.xr_ray = { color: options.rayColor ?? "#7fe7ff", unlit: true };
    materials.xr_grip = { color: options.gripColor ?? "#2a2f3a", roughness: 0.5 };
    for (const h of hands) {
      nodes[xrNodeId.ray(h)] = { visible: false };
      nodes[`${xrNodeId.ray(h)}_beam`] = {
        parent: xrNodeId.ray(h),
        transform: { position: [0, 0, -length / 2] },
        mesh: { geometry: { box: { size: [0.003, 0.003, length] } }, material: "xr_ray", cast_shadows: false },
      };
      nodes[xrNodeId.grip(h)] = {
        visible: false,
        mesh: { geometry: { rounded_box: { size: [0.04, 0.035, 0.11], radius: 0.012 } }, material: "xr_grip" },
      };
    }
  }
  if (options.hands ?? true) {
    materials.xr_hand = { color: options.handColor ?? "#d8dce6", roughness: 0.6 };
    for (const h of hands) {
      nodes[xrNodeId.hand(h)] = { visible: false };
      for (const j of XR_HAND_JOINTS) {
        nodes[xrNodeId.joint(h, j)] = {
          parent: xrNodeId.hand(h),
          mesh: { geometry: { sphere: { radius: 1, segments: 12 } }, material: "xr_hand", cast_shadows: false },
        };
      }
    }
  }
  return { nodes, materials };
}

export interface XRSceneOptions extends XRRigOptions {
  /** Leave out the controller and hand nodes (default false). */
  noRig?: boolean;
  /**
   * For `immersive-ar`: a transparent background so the room shows through
   * (default false).
   */
  passthrough?: boolean;
}

/**
 * A scene for WebXR: `scene` plus the controller/hand rig, with a standing
 * eye-height camera for the non-XR preview when none is set. Identity-style
 * like `defineScene`: returns plain JSON.
 */
export function defineXRScene(scene: Scene, options: XRSceneOptions = {}): Scene {
  const rig = options.noRig ? { nodes: {}, materials: {} } : xrRig(options);
  const out: Scene = {
    ...scene,
    camera: scene.camera ?? { position: [0, 1.6, 2.5], target: [0, 1.2, 0], fov: 60 },
    materials: { ...rig.materials, ...scene.materials },
    nodes: { ...scene.nodes, ...rig.nodes },
  };
  if (options.passthrough) out.environment = { ...scene.environment, background: "transparent" };
  return out;
}
