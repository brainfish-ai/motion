/**
 * Writes rig transforms into one override buffer per frame and hands it to
 * the player in a single call. Node indices are resolved once at start.
 */
import { OVERRIDE_LEN, type Player } from "@motion-sdk/core";

import type { Sink } from "./render";

export class Rigs implements Sink {
  private buf = new Float32Array(OVERRIDE_LEN * 1024);
  private n = 0;
  private cache = new Map<string, number>();

  constructor(private readonly player: Player) {}

  index(id: string): number {
    let i = this.cache.get(id);
    if (i === undefined) {
      i = this.player.nodeIndex(id);
      if (i < 0) throw new Error(`no node ${id}`);
      this.cache.set(id, i);
    }
    return i;
  }

  /** Queue a transform for node `id` (rotation in degrees). */
  set(id: string, px: number, py: number, pz: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): void {
    if ((this.n + 1) * OVERRIDE_LEN > this.buf.length) {
      const grown = new Float32Array(this.buf.length * 2);
      grown.set(this.buf);
      this.buf = grown;
    }
    const o = this.n++ * OVERRIDE_LEN;
    const b = this.buf;
    b[o] = this.index(id);
    b[o + 1] = px;
    b[o + 2] = py;
    b[o + 3] = pz;
    b[o + 4] = rx;
    b[o + 5] = ry;
    b[o + 6] = rz;
    b[o + 7] = sx;
    b[o + 8] = sy;
    b[o + 9] = sz;
  }

  /** Park a rig out of sight. */
  hide(id: string): void {
    this.set(id, 0, -200, 0, 0, 0, 0, 0, 0, 0);
  }

  camera(position: [number, number, number], target: [number, number, number], fov: number): void {
    this.player.setCamera(position, target, fov);
  }

  flush(): void {
    if (this.n) this.player.setTransforms(this.buf, this.n);
    this.n = 0;
  }
}
