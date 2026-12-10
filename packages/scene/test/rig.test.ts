import { test } from "node:test";
import assert from "node:assert/strict";
import { aim, attach, lookAt, crowd, drag, expect, goal, hand, ik, lag, limb, limit, svg, track, key, walk, type Vec3 } from "../src/index.ts";

const leg = `<svg viewBox="0 0 10 20"><g id="leg"><path d="M5 0 L5 20"/></g><circle id="hat" r="1"/></svg>`;

test("goal, ik and constraints build plain JSON", () => {
  assert.deepEqual(goal([1, 2]), { transform: { position: [1, 2, 0] } });
  assert.deepEqual(goal([1, 2, 3], { parent: "spear", plant: [[0, 1]] }), { parent: "spear", plant: [[0, 1]], transform: { position: [1, 2, 3] } });
  assert.deepEqual(ik("hand.goal", { bend: "cw", soft: 0.1 }), { target: "hand.goal", bend: "cw", soft: 0.1 });
  assert.deepEqual(attach("hand", { influence: 0.5 }), { attach: { to: "hand", influence: 0.5 } });
  assert.deepEqual(aim("fly", { axis: "y" }), { aim: { at: "fly", axis: "y" } });
  assert.deepEqual(limit([-30, 30]), { limit: { rotation: [-30, 30] } });
  assert.deepEqual(lookAt("fly", { axis: "neg_z", up: [0, 0, 1] }), { look_at: { at: "fly", axis: "neg_z", up: [0, 0, 1] } });
});

test("limb() puts ik on the last joint and svg() accepts joint overrides", () => {
  const drawing = svg(leg, { bones: { leg: { pivot: [5, 0], joints: [[5, 10], [5, 20]] } } });
  const rigged = limb(drawing, "leg", { target: "foot", bend: "ccw" });
  assert.deepEqual(rigged.with, { "leg.joint2": { ik: { chain: 2, target: "foot", bend: "ccw" } } });
  assert.equal(drawing.with, undefined, "limb() copies");
  assert.throws(() => limb(svg(leg, { bones: { leg: {} } }), "leg", { target: "foot" }), /no joints/);
  // Generated limb nodes are valid `with` keys; joints past the last are not.
  svg(leg, { bones: { leg: { joints: [[5, 10]] } }, with: { "leg.joint1": { opacity: 1 }, "leg.shape": { opacity: 1 } } });
  assert.throws(() => svg(leg, { bones: { leg: { joints: [[5, 10]] } }, with: { "leg.joint2": {} } }), /has 1 joint/);
  assert.throws(() => svg(leg, { with: { "hat.joint1": {} } }), /not an id/);
});

test("lag() trails a track and overshoots by about the asked amount", () => {
  const nod = track("head", "rotation", [key(0, [0, 0, 0]), key(1, [0, 0, 10])]);
  const l = lag(nod, { target: "plume", delay: 0.1, overshoot: 0.25 });
  assert.equal(l.target, "plume");
  assert.deepEqual(
    l.keyframes?.map((k) => k.t),
    [0.1, 1.1],
  );
  const { stiffness = 170, damping = 26 } = l.spring ?? {};
  const zeta = damping / (2 * Math.sqrt(stiffness));
  const os = Math.exp((-zeta * Math.PI) / Math.sqrt(1 - zeta * zeta));
  assert.ok(Math.abs(os - 0.25) < 0.01, `overshoot ${os}`);
  assert.equal(nod.target, "head", "lag() copies");
});

test("drag() bends a loose part against each move and back to rest", () => {
  const nod = track("head", "rotation", [key(0, [0, 0, 0]), key(1, [-20, 0, 0]), key(2, [-20, 0, 0]), key(3, [10, 0, 0])]);
  const sprout = drag(nod, { target: "sprout", rest: [0, 0, -18], amount: 0.4 });
  assert.equal(sprout.target, "sprout");
  assert.ok(sprout.spring, "springs past rest");
  assert.deepEqual(
    sprout.keyframes?.map((k) => [k.t, k.value]),
    [
      [0, [0, 0, -18]],
      [0.5, [8, 0, -18]],
      [1, [0, 0, -18]],
      [2.5, [-12, 0, -18]],
      [3, [0, 0, -18]],
    ],
  );
});

test("lag() maps a sway onto a loose part's rest pose", () => {
  const sway = track("body", "rotation", [key(0, [0, 0, 4]), key(0.5, [0, 0, -4])]);
  const tuft = lag(sway, { target: "tuft", scale: -1.5, offset: [0, 0, -18] });
  assert.deepEqual(
    tuft.keyframes?.map((k) => k.value),
    [
      [0, 0, -24],
      [0, 0, -12],
    ],
  );
  assert.throws(() => lag(track("a", "color", [key(0, "#ffffff")]), { scale: 2 }), /number or vector/);
});

/** Value of a linear position track at `t`. */
function sample(keys: { t: number; value: unknown }[], t: number): Vec3 {
  const k = keys as { t: number; value: Vec3 }[];
  if (t <= k[0]!.t) return k[0]!.value;
  for (let i = 1; i < k.length; i++) {
    if (t <= k[i]!.t) {
      const a = k[i - 1]!;
      const b = k[i]!;
      const u = (t - a.t) / (b.t - a.t || 1);
      return a.value.map((v, j) => v + (b.value[j]! - v) * u) as Vec3;
    }
  }
  return k[k.length - 1]!.value;
}

for (const view of ["side", "front", "three-quarter"] as const) {
  test(`walk() plants each foot and travels (${view})`, () => {
    const w = walk({ feet: ["fl", "fr"], body: "hero", from: [0, 1], ground: -1, duration: 2, view });
    assert.deepEqual(Object.keys(w.nodes), ["fl", "fr"]);
    assert.ok(w.plants[0].length >= 2 && w.plants[1].length >= 2);
    for (const [k, id] of (["fl", "fr"] as const).entries()) {
      assert.deepEqual(w.nodes[id]!.plant, w.plants[k]);
      const keys = w.tracks[`${id}.walk`]!.keyframes!;
      assert.ok(keys.every((x) => x.easing === "linear"));
      for (const [a, b] of w.plants[k]) {
        const p = sample(keys, a);
        for (let s = 0; s <= 10; s++) assert.deepEqual(sample(keys, a + ((b - a) * s) / 10), p);
      }
      // Between contacts the foot arcs up off the line between its spots.
      const [w0, w1] = [w.plants[k][0]!, w.plants[k][1]!];
      const [p0, p1] = [sample(keys, w0[1]), sample(keys, w1[0])];
      const mid = sample(keys, (w0[1] + w1[0]) / 2);
      assert.ok(mid[1] > (p0[1] + p1[1]) / 2 + 0.03, `${view}: ${mid} between ${p0} and ${p1}`);
      assert.notDeepEqual(p0, p1);
    }
    const body = w.tracks["hero.walk"]!.keyframes!;
    const [x0, y0] = body[0]!.value as Vec3;
    const [x1, y1] = body.at(-1)!.value as Vec3;
    if (view === "side") assert.ok(x1 - x0 > 1.5 && Math.abs(y1 - y0) < 0.1);
    if (view === "front") assert.ok(Math.abs(x1 - x0) < 0.1 && y1 < y0 - 0.3);
    if (view === "three-quarter") assert.ok(x1 > x0 + 1 && y1 < y0);
    assert.equal(w.checks.length, w.plants[0].length + w.plants[1].length);
    assert.deepEqual(w.checks[0], { planted: { node: "fl", during: w.plants[0][0] } });
  });
}

test("walk() alternates feet and swings arms against them", () => {
  const w = walk({ feet: ["fl", "fr"], body: "hero", from: [0, 0], ground: -1, duration: 2, arms: ["al", "ar"], ankles: ["al.j", "ar.j"] });
  const firstL = w.plants[0][0]!;
  const firstR = w.plants[1][0]!;
  assert.notDeepEqual(firstL, firstR);
  assert.equal((w.checks[0] as { planted: { node: string } }).planted.node, "al.j");
  const l = w.tracks["al.swing"]!.keyframes![0]!.value as Vec3;
  const r = w.tracks["ar.swing"]!.keyframes![0]!.value as Vec3;
  assert.ok(Math.abs(l[2] + r[2]) < 1e-6 && Math.abs(l[2]) > 10);
});

test("walk() lifts front views clear, scales the swing ankle and holds the passing pose", () => {
  const base = { feet: ["fl", "fr"] as [string, string], body: "hero", from: [0, 1] as [number, number], ground: -1, duration: 2 };
  const stride = 0.5;
  // Highest point of each whole swing above the higher of its two spots.
  const rise = (w: ReturnType<typeof walk>) =>
    Math.min(
      ...w.swings[0].map(([a, b]) => {
        const keys = w.tracks["fl.walk"]!.keyframes!;
        let top = -Infinity;
        for (let s = 0; s <= 40; s++) top = Math.max(top, sample(keys, a + ((b - a) * s) / 40)[1]);
        return top - Math.max(sample(keys, a)[1], sample(keys, b)[1]);
      }),
    );
  for (const view of ["front", "three-quarter"] as const) {
    const w = walk({ ...base, view, ankles: ["al", "ar"] });
    assert.ok(w.swings[0].length >= 1 && w.swings[1].length >= 1);
    // Rises on screen even though the next spot is lower (toward the camera).
    assert.ok(rise(w) > 0.1 * stride, `${view}: rises ${rise(w)}`);
    const sc = w.tracks["al.step"]!.keyframes!;
    const [a, b] = w.swings[0][0]!;
    const peak = Math.max(...sc.filter((k) => k.t > a && k.t < b).map((k) => (k.value as Vec3)[0]));
    assert.ok(Math.abs(peak - 1.12) < 0.01, `${view}: peak scale ${peak}`);
    for (const [p, q] of w.plants[0]) for (const t of [p, q]) assert.deepEqual(sample(sc, t), [1, 1, 1]);
    assert.ok(rise(walk({ ...base, view, lift: 0.4 })) > rise(w));
  }
  // No scale track in side view, or without ankles, or at footScale 1.
  assert.equal(walk({ ...base, ankles: ["al", "ar"] }).tracks["al.step"], undefined);
  assert.equal(walk({ ...base, view: "front" }).tracks["al.step"], undefined);
  assert.equal(walk({ ...base, view: "front", ankles: ["al", "ar"], footScale: 1 }).tracks["al.step"], undefined);
  // passHold slows the foot through the middle of the swing.
  const across = (hold: number) => {
    const w = walk({ ...base, passHold: hold });
    const [a, b] = w.swings[0][0]!;
    const keys = w.tracks["fl.walk"]!.keyframes!;
    const m = (a + b) / 2;
    const d = (b - a) / 10;
    return sample(keys, m + d)[0] - sample(keys, m - d)[0];
  };
  assert.ok(across(0.6) < across(0) * 0.8, `${across(0.6)} vs ${across(0)}`);
  assert.deepEqual(expect("al").lifts({ during: [0.5, 1], min: 0.03 }), { lifts: { node: "al", during: [0.5, 1], min: 0.03 } });
});

test("crowd() jitters walkers out of step, the same way every time", () => {
  const a = { feet: ["a.l", "a.r"] as [string, string], body: "a", from: [0, 0] as [number, number], ground: -1, duration: 2 };
  const b = { ...a, feet: ["b.l", "b.r"] as [string, string], body: "b" };
  const c1 = crowd([a, b], { seed: 7 });
  const c2 = crowd([a, b], { seed: 7 });
  assert.deepEqual(c1, c2);
  assert.ok(c1.nodes["a.l"] && c1.nodes["b.r"] && c1.tracks["b.walk"]);
  assert.notDeepEqual(c1.nodes["a.l"]!.plant, c1.nodes["b.l"]!.plant);
  assert.notDeepEqual(crowd([a, b], { seed: 8 }), c1);
});

test("hand poses: six bend tables, eased tracks per finger", () => {
  assert.deepEqual(Object.keys(hand.poses).sort(), ["fist", "grip", "open", "pinch", "point", "relaxed"]);
  assert.equal(hand.poses.point.index, 0);
  assert.ok(hand.poses.fist.middle > 90);
  assert.deepEqual(hand.mix("open", "fist", 0.5).index, 50);
  const t = hand.tracks({ index: "h#index", thumb: "h#thumb" }, [hand.pose("open", 0), hand.pose("point", 1, { blend: 0.2 })]);
  assert.deepEqual(Object.keys(t), ["h#index.pose", "h#thumb.pose"]);
  assert.equal(t["h#thumb.pose"]!.property, "bend");
  assert.deepEqual(
    t["h#thumb.pose"]!.keyframes!.map((k) => [k.t, k.value]),
    [
      [0, 0],
      [0.8, 0],
      [1, 50],
    ],
  );
});

test("rig checks", () => {
  assert.deepEqual(expect("foot").planted({ during: [0, 1] }), { planted: { node: "foot", during: [0, 1] } });
  assert.deepEqual(expect("foot").reaches("goal", { tolPx: 3 }), { reaches: { node: "foot", target: "goal", tol_px: 3 } });
  assert.deepEqual(expect("spear").attachedTo("hand"), { attached: { node: "spear", to: "hand" } });
});
