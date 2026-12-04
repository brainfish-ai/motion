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
  /** Eyelids that blink now and then. */
  lids?: GazeLid[];
  /** Seconds between blinks, picked at random in `[min, max]` (default `[2.6, 6.2]`). */
  blinkEvery?: [number, number];
  /** Seconds without pointer input before the eyes ease back to centre (default 2.5). */
  idleAfter?: number;
  /**
   * Small quick jumps of the gaze while it rests on a target, degrees
   * (default 0.6; 0 turns them off). They make the eyes feel alive.
   */
  saccade?: number;
  /** Smoothing time constant in seconds (default 0.12). */
  smoothing?: number;
}

/** Identity helper that type-checks a gaze description. */
export function pointerGaze(gaze: PointerGaze): PointerGaze {
  return gaze;
}
