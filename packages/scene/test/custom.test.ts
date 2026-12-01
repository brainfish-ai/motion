// Custom checks: the Trace API, error handling, and the benchmark in
// examples/verify/custom/ (right scene passes, wrong scene fails) over the
// committed traces, plus verify() end to end when a binary is around.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { checks, custom, customChecksOf, expect, runCustomChecks, Trace, type TraceData } from "../src/index.ts";
import { formatFailures, verify } from "../src/verify.ts";

const root = new URL("../../../examples/verify/custom/", import.meta.url);
const json = (u: URL) => JSON.parse(readFileSync(u, "utf8"));
const tasks: { task: string; nodes: string[]; wrong_fails: string[] }[] = json(new URL("tasks.json", root));

const ramp: TraceData = {
  fps: 4,
  duration: 1,
  aspect: 16 / 9,
  times: [0, 0.25, 0.5, 0.75, 1],
  nodes: {
    ball: {
      position: [[0, 0, 0], [1, 2, 0], [2, 0, 0], [3, 1, 0], [4, 0, 0]],
      rotation: [[0, 0, 0], [0, 0, 45], [0, 0, 90], [0, 0, 90], [0, 0, 90]],
      scale: Array(5).fill([1, 1, 1]),
      opacity: [0, 0.5, 1, 1, 1],
      color: Array(5).fill([1, 0, 0]),
      bounds: [null, [0.4, 0.4, 0.6, 0.6], [0.4, 0.4, 0.6, 0.6], [0.4, 0.4, 0.6, 0.6], [0.4, 0.4, 0.6, 0.6]],
      frame_height: Array(5).fill(9),
    },
  },
};

test("Trace reads samples, rates and features", () => {
  const ball = new Trace(ramp).node("ball");
  assert.deepEqual(ball.at(0.5).position, [2, 0, 0]);
  assert.equal(ball.at(0.5).color, "#ff0000");
  assert.equal(ball.at(0).shown, false);
  assert.deepEqual(ball.at(0.25).center, [0.5, 0.5]);
  assert.ok(ball.speed(0.5) > 0);
  assert.equal(ball.angularSpeed(0.9), 0);
  assert.equal(ball.max("y").t, 0.25);
  assert.deepEqual(ball.series("opacity"), [0, 0.5, 1, 1, 1]);
  assert.equal(ball.firstTime((p) => p.opacity >= 1), 0.5);
  assert.deepEqual(ball.peaks("y"), [0.25, 0.75]);
  assert.deepEqual(ball.valleys("y"), [0.5]);
  assert.throws(() => new Trace(ramp).node("bal"), /did you mean `ball`/);
});

test("custom checks sit beside built-ins and become typed failures", async () => {
  const doc = checks([
    expect("ball").movesRight(),
    custom("passes", () => true),
    custom("fails", (t) => ({ message: "too slow", hint: "speed it up", node: "ball", actual: t.node("ball").speed(0.5) })),
    custom("throws", (t) => t.node("nope").at(0).opacity > 0),
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(doc)), { checks: [{ moves: { node: "ball", direction: "right" } }] });
  assert.deepEqual(customChecksOf(doc)?.builtins, [0]);
  const failures = await runCustomChecks(doc, ramp);
  assert.deepEqual(
    failures.map((f) => [f.index, f.check, f.name, f.code]),
    [
      [2, "custom", "fails", "custom_check_failed"],
      [3, "custom", "throws", "custom_check_error"],
    ],
  );
  assert.equal(failures[0].hint, "speed it up");
  assert.match(failures[1].message, /nope/);
});

for (const t of tasks) {
  test(`custom benchmark ${t.task}: right passes, wrong fails`, async () => {
    const doc = (await import(new URL(`${t.task}/checks.ts`, root).href)).default;
    const good = await runCustomChecks(doc, json(new URL(`${t.task}/scene.trace.json`, root)));
    assert.deepEqual(good, [], JSON.stringify(good, null, 2));
    const bad = await runCustomChecks(doc, json(new URL(`${t.task}/wrong.trace.json`, root)));
    assert.deepEqual(bad.map((f) => f.name), t.wrong_fails);
    assert.ok(bad.every((f) => f.code === "custom_check_failed" && f.hint.length > 0));
  });
}

test("every custom benchmark task is listed", () => {
  const dirs = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  assert.deepEqual(dirs, tasks.map((t) => t.task).sort());
});

const local = fileURLToPath(new URL("../../../target/debug/motion-sdk", import.meta.url));
const bin = process.env.MOTION_SDK_BIN ?? (existsSync(local) ? local : undefined);

test("verify() merges built-in and custom failures in order", { skip: !bin && "no motion-sdk binary (set MOTION_SDK_BIN)" }, async () => {
  const doc = (await import(new URL("ball-bounces-three-times/checks.ts", root).href)).default;
  const scene = fileURLToPath(new URL("ball-bounces-three-times/wrong.json", root));
  const both = checks([expect("ball").movesLeft(), ...customChecksOf(doc)!.checks.map(([, c]) => c), expect("ball").staysInFrame()]);
  const report = await verify(scene, both, { bin });
  assert.equal(report.checks, 3);
  assert.equal(report.passed, 1);
  assert.deepEqual(report.failures.map((f) => [f.index, f.code]), [
    [0, "moved_wrong_way"],
    [1, "custom_check_failed"],
  ]);
  const text = formatFailures(report);
  assert.match(text, /\[1\] custom "ball bounces 3 times" custom_check_failed/);
  assert.match(text, /1 of 3 checks passed/);
  const good = await verify(fileURLToPath(new URL("ball-bounces-three-times/scene.json", root)), doc, { bin });
  assert.equal(good.ok, true, formatFailures(good));
});
