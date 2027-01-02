export interface MachineState<S extends string> {
  enter?(from: S | undefined): void;
  /** `t` is seconds spent in this state. */
  update?(dt: number, t: number): void;
  exit?(to: S): void;
}

export interface Machine<S extends string> {
  readonly state: S;
  /** Seconds in the current state. */
  readonly time: number;
  go(next: S): void;
  is(...states: S[]): boolean;
  update(dt: number): void;
}

/** A small explicit state machine for game flow and character actions. */
export function createMachine<S extends string>(initial: S, states: Record<S, MachineState<S>>): Machine<S> {
  let state = initial;
  let time = 0;
  states[initial].enter?.(undefined);
  return {
    get state() {
      return state;
    },
    get time() {
      return time;
    },
    go(next) {
      const from = state;
      states[from].exit?.(next);
      state = next;
      time = 0;
      states[next].enter?.(from);
    },
    is(...list) {
      return list.includes(state);
    },
    update(dt) {
      time += dt;
      states[state].update?.(dt, time);
    },
  };
}
