import { describe, expect, it } from "vitest";
import { BRAKE, DOWN, ENTER, HORN, Input, LEFT, RIGHT, RUN, START, UP } from "../src/input";

function keyboard() {
  const target = new EventTarget();
  const input = new Input(target as unknown as Window);
  const key = (type: "keydown" | "keyup", code: string) => {
    const e = Object.assign(new Event(type, { cancelable: true }), { code });
    target.dispatchEvent(e);
    return e;
  };
  return { input, target, down: (c: string) => key("keydown", c), up: (c: string) => key("keyup", c) };
}

describe("input", () => {
  it("button bits are distinct", () => {
    const bits = [UP, DOWN, LEFT, RIGHT, ENTER, BRAKE, RUN, HORN, START];
    expect(new Set(bits).size).toBe(bits.length);
    expect(bits.reduce((a, b) => a | b, 0)).toBe(511);
  });

  it("maps WASD and the arrows to movement, with analog axes", () => {
    const { input, down, up } = keyboard();
    down("KeyW");
    down("KeyD");
    expect(input.sample(0)).toEqual({ buttons: UP | RIGHT, x: 1, y: 1 });
    up("KeyW");
    up("KeyD");
    down("ArrowDown");
    down("ArrowLeft");
    expect(input.sample(1)).toEqual({ buttons: DOWN | LEFT, x: -1, y: -1 });
  });

  it("maps action keys and swallows them so the page doesn't scroll", () => {
    const { input, down } = keyboard();
    const e = down("Space");
    for (const k of ["KeyE", "ShiftLeft", "KeyH", "Escape"]) down(k);
    expect(e.defaultPrevented).toBe(true);
    expect(input.sample(0).buttons).toBe(BRAKE | ENTER | RUN | HORN | START);
  });

  it("ignores unmapped keys", () => {
    const { input, down } = keyboard();
    const e = down("KeyQ");
    expect(e.defaultPrevented).toBe(false);
    expect(input.sample(0).buttons).toBe(0);
  });

  it("latches a tap that starts and ends between two ticks", () => {
    const { input, down, up } = keyboard();
    down("KeyE");
    up("KeyE");
    expect(input.sample(0).buttons).toBe(ENTER);
    expect(input.sample(1).buttons).toBe(0);
  });

  it("releases everything when the window loses focus", () => {
    const { input, target, down } = keyboard();
    down("KeyW");
    input.sample(0);
    target.dispatchEvent(new Event("blur"));
    expect(input.sample(1).buttons).toBe(0);
  });

  it("a script overrides live input (replays and autopilot)", () => {
    const { input, down } = keyboard();
    down("KeyW");
    input.script = (t) => ({ buttons: t, x: 0.5, y: -0.5 });
    expect(input.sample(7)).toEqual({ buttons: 7, x: 0.5, y: -0.5 });
  });
});
