/**
 * Pointer gaze: typed description of nodes that turn to follow the pointer
 * (mouse, touch) or the phone's tilt. `@motion-sdk/core/gaze` drives them on a
 * live player through runtime overrides, so the scene document never changes.
 *
 * ```ts
 * import { pointerGaze, type PointerGaze } from "@motion-sdk/scene/gaze";
 *
 * export const gaze: PointerGaze = pointerGaze({
 *   eyes: [{ node: "eye_l", position: [-0.18, 0.8, -0.066] }, { node: "eye_r", position: [0.006, 0.8, -0.066] }],
 *   tilt: { node: "portrait", maxYaw: 4, maxPitch: 3 },
 * });
 * ```
 */
export type GazeVec3 = [number, number, number];

/** A node driven by the gaze controller, with the local transform it keeps. */
export interface GazeTarget {
  /** Node id. */
  node: string;
  /** Local position (default `[0, 0, 0]`). */
  position?: GazeVec3;
  /** Rest local rotation in degrees; the gaze is added to it (default `[0, 0, 0]`). */
  rotation?: GazeVec3;
  /** Local scale (default `[1, 1, 1]`). */
  scale?: GazeVec3;
}

/** An eyeball (a sphere whose iris faces +z at rest). */
export interface GazeEye extends GazeTarget {
  /** Largest turn left or right, degrees (default 12). */
  maxYaw?: number;
  /** Largest turn up or down, degrees (default 7). */
  maxPitch?: number;
}

/** An eyelid that swings closed for a blink. */
export interface GazeLid extends GazeTarget {
  /** Rotation in degrees added to `rotation` when fully closed (default `[40, 0, 0]`, swinging an upper lid down). */
  closed?: GazeVec3;
  /**
   * How far the lid lowers when the eyes look fully down, as a fraction of
   * `closed` (default 0). Real upper lids follow the gaze down, which is what
   * makes a downward look read as one.
   */
  followDown?: number;
}

/**
 * A head (usually a bone bending a skinned mesh, with the eyes parented to
 * it) that turns toward the pointer after the eyes, on a critically damped
 * spring: the eyes lead, the head follows.
 */
export interface GazeHead extends GazeTarget {
  /** Largest turn left or right, degrees (default 7). */
  maxYaw?: number;
  /** Largest nod up or down, degrees (default 4.5). */
  maxPitch?: number;
  /** Largest tilt toward the pointer's side, degrees (default 3). */
  maxRoll?: number;
  /** Seconds the head takes to catch up (spring settle time, default 0.7). */
  lag?: number;
}

export interface PointerGaze {
  /** Eyeballs that look toward the pointer. */
  eyes: GazeEye[];
  /** A group (frame, painting, eyes) that tilts a little toward the pointer, for parallax. */
  tilt?: GazeTarget & {
    /** Largest yaw, degrees (default 5). */
    maxYaw?: number;
    /** Largest pitch, degrees (default 3.5). */
    maxPitch?: number;
  };
  /**
   * A head that turns, nods and tilts toward the pointer, lagging behind the
   * eyes. The eyes' angles are then relative to the head: they lead, and
   * settle back as the head catches up.
   */
  head?: GazeHead;
  /** Eyelids that blink now and then. */
  lids?: GazeLid[];
  /** Seconds between blinks, picked at random in `[min, max]` (default `[2.6, 6.2]`). */
  blinkEvery?: [number, number];
  /**
   * Seconds before the eyes ease back to centre once nothing is steering
   * them: the mouse has left the page (or the window lost focus), or a
   * finger was lifted (default 2.5). A mouse resting still over the page
   * keeps her looking at it.
   */
  idleAfter?: number;
  /**
   * Small quick jumps of the gaze while it rests on a target, degrees
   * (default 0.6; 0 turns them off). They make the eyes feel alive.
   */
  saccade?: number;
  /** Eye smoothing time constant in seconds (default 0.12). */
  smoothing?: number;
}

/** Identity helper that type-checks a gaze description. */
export function pointerGaze(gaze: PointerGaze): PointerGaze {
  return gaze;
}
