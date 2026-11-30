/** Keyboard and gamepad, sampled once per simulation tick into a small bit set. */
export const UP = 1,
  DOWN = 2,
  LEFT = 4,
  RIGHT = 8,
  ENTER = 16,
  BRAKE = 32,
  RUN = 64,
  HORN = 128,
  START = 256;

export interface Sample {
  buttons: number;
  /** Analog steer/turn, -1 (left) .. 1 (right). */
  x: number;
  /** Analog throttle, -1 (reverse/down) .. 1 (forward/up). */
  y: number;
}

const KEYS: Record<string, number> = {
  ArrowUp: UP,
  KeyW: UP,
  ArrowDown: DOWN,
  KeyS: DOWN,
  ArrowLeft: LEFT,
  KeyA: LEFT,
  ArrowRight: RIGHT,
  KeyD: RIGHT,
  Enter: ENTER,
  KeyE: ENTER,
  KeyF: ENTER,
  Space: BRAKE,
  ShiftLeft: RUN,
  ShiftRight: RUN,
  KeyH: HORN,
  KeyP: START,
  Escape: START,
};

export class Input {
  private held = 0;
  /** Keys pressed since the last sample, so a tap between two ticks still counts. */
  private latched = 0;
  /** A script (input replay) overrides live input when set. */
  script?: (tick: number) => Sample;

  constructor(target: Window = window) {
    target.addEventListener("keydown", (e) => {
      const b = KEYS[e.code];
      if (b) {
        this.held |= b;
        this.latched |= b;
        e.preventDefault();
      }
    });
    target.addEventListener("keyup", (e) => {
      const b = KEYS[e.code];
      if (b) this.held &= ~b;
    });
    target.addEventListener("blur", () => (this.held = 0));
  }

  sample(tick: number): Sample {
    if (this.script) return this.script(tick);
    let buttons = this.held | this.latched;
    this.latched = 0;
    let x = (buttons & RIGHT ? 1 : 0) - (buttons & LEFT ? 1 : 0);
    let y = (buttons & UP ? 1 : 0) - (buttons & DOWN ? 1 : 0);
    for (const pad of navigator.getGamepads?.() ?? []) {
      if (!pad) continue;
      const ax = pad.axes[0] ?? 0;
      const ay = pad.axes[1] ?? 0;
      const rt = pad.buttons[7]?.value ?? 0;
      const lt = pad.buttons[6]?.value ?? 0;
      if (Math.abs(ax) > 0.15) x = ax;
      if (rt > 0.05 || lt > 0.05) y = rt - lt;
      else if (Math.abs(ay) > 0.15) y = -ay;
      if (pad.buttons[3]?.pressed || pad.buttons[1]?.pressed) buttons |= ENTER; // Y / B
      if (pad.buttons[0]?.pressed || pad.buttons[5]?.pressed) buttons |= BRAKE; // A / RB
      if (pad.buttons[2]?.pressed) buttons |= RUN; // X
      if (pad.buttons[10]?.pressed) buttons |= HORN;
      if (pad.buttons[9]?.pressed) buttons |= START;
      if (pad.buttons[12]?.pressed) buttons |= UP;
      if (pad.buttons[13]?.pressed) buttons |= DOWN;
    }
    return { buttons, x, y };
  }
}
