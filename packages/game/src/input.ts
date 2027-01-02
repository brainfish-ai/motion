/**
 * Actions and axes, independent of devices. A host collects keyboard, gamepad
 * and touch into plain snapshots (see `@motion-sdk/game/dom`); agents write
 * the same snapshots, so a game cannot tell them apart.
 */

export interface ButtonBinding {
  /** `KeyboardEvent.code` values. */
  keys?: string[];
  /** Standard gamepad button indices. */
  pad?: number[];
  label: string;
}

export interface AxisBinding {
  negative?: string[];
  positive?: string[];
  /** Standard gamepad axis index. */
  padAxis?: number;
  /** Gamepad buttons that push the axis (d-pad). */
  padNegative?: number[];
  padPositive?: number[];
  /** Which part of the on-screen stick drives it. */
  touch?: "stick-x" | "stick-y";
  /** In "together" mode the agent drives this axis while you keep the buttons. */
  assist?: boolean;
}

export interface ActionMap {
  buttons: Record<string, ButtonBinding>;
  axes: Record<string, AxisBinding>;
}

export interface InputSnapshot {
  held: string[];
  pressed: string[];
  released: string[];
  axes: Record<string, number>;
}

export const emptySnapshot = (): InputSnapshot => ({ held: [], pressed: [], released: [], axes: {} });

/** What one fixed step sees. */
export interface StepInput {
  down(action: string): boolean;
  /** True only on the first step after the press. */
  pressed(action: string): boolean;
  released(action: string): boolean;
  /** -1 to 1. */
  axis(name: string): number;
}

/** A scriptable input: agents, tests and replays. */
export class VirtualInput implements StepInput {
  #held = new Set<string>();
  #pressed = new Set<string>();
  #released = new Set<string>();
  #axes = new Map<string, number>();

  press(action: string): void {
    if (!this.#held.has(action)) this.#pressed.add(action);
    this.#held.add(action);
  }

  release(action: string): void {
    if (this.#held.delete(action)) this.#released.add(action);
  }

  /** Press now and release at the end of the step. */
  tap(action: string): void {
    this.#pressed.add(action);
  }

  setAxis(name: string, value: number): void {
    this.#axes.set(name, Math.max(-1, Math.min(1, value)));
  }

  merge(s: InputSnapshot): void {
    this.#held = new Set(s.held);
    for (const a of s.pressed) this.#pressed.add(a);
    for (const a of s.released) this.#released.add(a);
    this.#axes = new Map(Object.entries(s.axes));
  }

  /** Clear the edges once a step has seen them. */
  endStep(): void {
    this.#pressed.clear();
    this.#released.clear();
  }

  clear(): void {
    this.#held.clear();
    this.#axes.clear();
    this.endStep();
  }

  down(action: string): boolean {
    return this.#held.has(action) || this.#pressed.has(action);
  }
  pressed(action: string): boolean {
    return this.#pressed.has(action);
  }
  released(action: string): boolean {
    return this.#released.has(action);
  }
  axis(name: string): number {
    return this.#axes.get(name) ?? 0;
  }
}

export type ControlMode = "you" | "agent" | "together";

/**
 * The input a step should see: yours, the agent's, or "together", where the
 * agent drives the assist axes (unless you are steering) and buttons stay yours.
 */
export function blend(mode: ControlMode, actions: ActionMap, you: StepInput, agent: StepInput): StepInput {
  if (mode === "you") return you;
  if (mode === "agent") return agent;
  return {
    down: (a) => you.down(a),
    pressed: (a) => you.pressed(a),
    released: (a) => you.released(a),
    axis: (name) => {
      const mine = you.axis(name);
      return actions.axes[name]?.assist && Math.abs(mine) < 0.2 ? agent.axis(name) : mine;
    },
  };
}
