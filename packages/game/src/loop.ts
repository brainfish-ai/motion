/**
 * Fixed-step updates with an interpolated render: the game sees the same `dt`
 * on every machine, and a stalled tab drops time instead of spiralling.
 */
export class FixedLoop {
  readonly step: number;
  readonly maxSteps: number;
  paused = false;
  ticks = 0;
  #accumulator = 0;

  constructor(step = 1 / 120, maxSteps = 30) {
    if (!(step > 0)) throw new RangeError("step must be positive");
    this.step = step;
    this.maxSteps = maxSteps;
  }

  get time(): number {
    return this.ticks * this.step;
  }

  /** Run whole steps for `dt` seconds of frame time; returns the leftover fraction. */
  advance(dt: number, update: (step: number) => void): number {
    if (!this.paused && dt > 0) {
      this.#accumulator = Math.min(this.#accumulator + dt, this.step * this.maxSteps);
      while (this.#accumulator + 1e-9 >= this.step) {
        this.#accumulator -= this.step;
        this.ticks++;
        update(this.step);
      }
    }
    return Math.max(0, this.#accumulator / this.step);
  }

  reset(): void {
    this.ticks = 0;
    this.#accumulator = 0;
  }
}
