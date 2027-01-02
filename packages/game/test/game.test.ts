import assert from "node:assert/strict";
import { test } from "node:test";

import {
  alignY,
  createMachine,
  defineGame,
  eulerFromBasis,
  fitFov,
  FixedLoop,
  GameSession,
  overrideRecords,
  rng,
  solveTwoBone,
  VirtualInput,
  blend,
  type ActionMap,
  type Vec3,
} from "../src/index.ts";
import type { Physics } from "@motion-sdk/core/physics";

const physics = {} as Physics;
const actions: ActionMap = {
  buttons: { jump: { keys: ["Space"], label: "Jump" } },
  axes: { x: { assist: true } },
};

const counter = defineGame({
  title: "counter",
  actions,
  nodes: ["dot", "other"],
  options: { speed: { label: "Speed", values: ["1", "2"], default: "1" } },
  create: ({ options }) => {
    let jumps = 0;
    let x = 0;
    let time = 0;
    const speed = Number(options.speed);
    return {
      update(dt, input) {
        time += dt;
        if (input.pressed("jump")) jumps++;
        x += input.axis("x") * speed * dt;
      },
      render: (_, pose) => {
        pose.set("dot", [x, jumps, 0]);
        pose.set("other", [0, 0, 0], [0, 0, 0], 0);
        return { position: [0, 1, 5], target: [0, 0, 0], fov: 40 };
      },
      hud: () => [{ kind: "text", id: "j", anchor: "top", text: String(jumps) }],
      drainEvents: () => (time > 0.01 && time < 0.02 ? [{ time, type: "tick" }] : []),
      inspect: () => ({ counter: { jumps } }),
      autopilot: (i) => {
        i.setAxis("x", 1);
        i.tap("jump");
      },
    };
  },
});

test("the fixed loop runs whole steps and caps a stall", () => {
  const loop = new FixedLoop(0.01, 5);
  let n = 0;
  const alpha = loop.advance(0.025, () => n++);
  assert.equal(n, 2);
  assert.ok(Math.abs(alpha - 0.5) < 1e-6);
  loop.advance(10, () => n++);
  assert.equal(n, 7);
  loop.paused = true;
  loop.advance(1, () => n++);
  assert.equal(n, 7);
});

test("a press shorter than a frame is seen once, even when no step runs", () => {
  const s = new GameSession(counter, { physics });
  s.advance(0.001, { held: [], pressed: ["jump"], released: ["jump"], axes: {} });
  const out = s.advance(0.05);
  assert.equal(out.inspect.counter!.jumps, 1);
});

test("agent and together modes blend inputs", () => {
  const you = new VirtualInput();
  const agent = new VirtualInput();
  agent.setAxis("x", 1);
  agent.press("jump");
  const together = blend("together", actions, you, agent);
  assert.equal(together.axis("x"), 1, "the agent moves");
  assert.equal(together.pressed("jump"), false, "you swing");
  you.setAxis("x", -1);
  assert.equal(together.axis("x"), -1, "your steering wins");
  assert.equal(blend("agent", actions, you, agent).pressed("jump"), true);

  const s = new GameSession(counter, { physics, control: "agent" });
  const out = s.advance(0.1);
  assert.ok(out.pose.get("dot")!.position[0] > 0.09);
  assert.ok((out.inspect.counter!.jumps as number) >= 10);
});

test("restart resets the instance and options carry over", () => {
  const s = new GameSession(counter, { physics, control: "agent", options: { speed: "2" } });
  s.advance(0.5 - 0.3);
  assert.ok(s.advance(0).pose.get("dot")!.position[0] > 0.3);
  s.restart();
  assert.equal(s.advance(0).pose.get("dot")!.position[0], 0);
  assert.equal(s.options.speed, "2");
});

test("pose records skip nodes the scene does not have", () => {
  const s = new GameSession(counter, { physics });
  const out = s.advance(0);
  const records = new Float32Array(20);
  const n = overrideRecords(out.pose.data, [-1, 7], records);
  assert.equal(n, 1);
  assert.deepEqual([...records.subarray(0, 10)], [7, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
});

const rotate = (v: Vec3, deg: Vec3): Vec3 => {
  const [rx, ry, rz] = deg.map((d) => (d * Math.PI) / 180) as Vec3;
  let [x, y, z] = v;
  [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
  [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
  [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
  return [x, y, z];
};

test("euler angles reproduce the basis and alignY points +Y", () => {
  const r = rng(3);
  for (let i = 0; i < 200; i++) {
    const d: Vec3 = [r.normal(), r.normal(), r.normal()];
    const l = Math.hypot(...d);
    const e = alignY(d, [r.normal(), r.normal(), r.normal()]);
    const y = rotate([0, 1, 0], e);
    y.forEach((v, k) => assert.ok(Math.abs(v - d[k]! / l) < 1e-9));
  }
  const e = eulerFromBasis([0, 0, -1], [0, 1, 0], [1, 0, 0]);
  rotate([0, 0, 1], e).forEach((v, k) => assert.ok(Math.abs(v - [1, 0, 0][k]!) < 1e-9));
});

test("two bone IK keeps both lengths and bends toward the pole", () => {
  const { mid, end } = solveTwoBone([0, 1, 0], [0, 0.2, 0.1], 0.45, 0.45, [0, 0, 1]);
  assert.ok(Math.abs(Math.hypot(mid[0], mid[1] - 1, mid[2]) - 0.45) < 1e-9);
  assert.ok(Math.abs(Math.hypot(end[0] - mid[0], end[1] - mid[1], end[2] - mid[2]) - 0.45) < 1e-9);
  assert.ok(mid[2] > 0.05, "the knee points forward");
  const far = solveTwoBone([0, 0, 0], [10, 0, 0], 1, 1, [0, 1, 0]);
  assert.ok(far.end[0] < 2);
});

test("machines, seeded numbers and narrow screens", () => {
  const log: string[] = [];
  const m = createMachine<"a" | "b">("a", {
    a: { exit: (to) => log.push(`left for ${to}`) },
    b: { update: (_, t) => log.push(t.toFixed(1)) },
  });
  m.go("b");
  m.update(0.5);
  assert.deepEqual(log, ["left for b", "0.5"]);
  assert.equal(m.is("b"), true);
  assert.equal(rng(9).next(), rng(9).next());
  assert.equal(fitFov(40, 2), 40);
  assert.ok(fitFov(40, 0.6) > 70);
});
