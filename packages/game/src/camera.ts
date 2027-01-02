import { damp, type Vec3 } from "./math.ts";

export interface CameraPose {
  position: Vec3;
  target: Vec3;
  /** Vertical field of view in degrees. */
  fov: number;
}

export interface FollowOptions {
  /** Camera position relative to nothing: the rest pose. */
  rest: CameraPose;
  /** How much of the subject's x and z offset the camera position takes. */
  follow: [number, number];
  /** How much of it the look target takes. */
  look: [number, number];
  /** Seconds to close half the remaining distance. */
  halfLife?: number;
}

/** A damped camera that leans toward a subject without losing the frame. */
export class FollowCamera {
  readonly pose: CameraPose;
  readonly #options: FollowOptions;
  #shake = 0;
  #time = 0;

  constructor(options: FollowOptions) {
    this.#options = options;
    this.pose = structuredClone(options.rest);
  }

  /** A short kick, for big hits. */
  shake(amount: number): void {
    this.#shake = Math.min(0.12, this.#shake + amount);
  }

  update(subject: Vec3, dt: number): void {
    const { rest, follow, look, halfLife = 0.18 } = this.#options;
    const p = this.pose;
    p.position[0] = damp(p.position[0], rest.position[0] + subject[0] * follow[0], halfLife, dt);
    p.position[2] = damp(p.position[2], rest.position[2] + subject[2] * follow[1], halfLife, dt);
    p.position[1] = rest.position[1];
    p.target[0] = damp(p.target[0], rest.target[0] + subject[0] * look[0], halfLife, dt);
    p.target[2] = damp(p.target[2], rest.target[2] + subject[2] * look[1], halfLife, dt);
    this.#time += dt;
    this.#shake = damp(this.#shake, 0, 0.05, dt);
  }

  /** The pose to render, shake included. */
  view(): CameraPose {
    const s = this.#shake;
    const t = this.#time;
    const { position, target, fov } = this.pose;
    return {
      position: [position[0] + Math.sin(t * 91) * s, position[1] + Math.sin(t * 73) * s, position[2]],
      target: [target[0], target[1], target[2]],
      fov,
    };
  }
}

/**
 * Widen the vertical field of view on narrow viewports so the horizontal view
 * stays what it is at `designAspect` (phones in portrait).
 */
export function fitFov(fov: number, aspect: number, designAspect = 1.6, max = 80): number {
  if (!(aspect > 0) || aspect >= designAspect) return fov;
  const half = Math.tan((fov * Math.PI) / 360) * (designAspect / aspect);
  return Math.min(max, (Math.atan(half) * 360) / Math.PI);
}
