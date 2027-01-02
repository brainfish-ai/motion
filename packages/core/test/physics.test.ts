// node --test test/physics.test.ts (after scripts/build-wasm.sh live)
import assert from "node:assert/strict";
import { test } from "node:test";

import { loadPhysics, type PhysicsWorld, type Vec3 } from "../src/physics.ts";

const physics = await loadPhysics();

const STRINGS = { restitution: 0.45, friction: 0.45, tangentialRestitution: 0.2 };

function court(): PhysicsWorld {
  const world = physics.createWorld();
  world.plane([0, 1, 0], 0, {
    material: { restitution: 0.765, restitutionFalloff: 0.003, friction: 0.65, tangentialRestitution: 0.1 },
  });
  world.net({ halfWidth: 6.4, centerHeight: 0.914, postHeight: 1.07 });
  return world;
}

function ball(world: PhysicsWorld, position: Vec3, velocity: Vec3, spin: Vec3): number {
  return world.sphere(0.0335, {
    kind: "dynamic",
    position,
    velocity,
    spin,
    mass: 0.0577,
    inertiaFactor: 0.55,
    drag: "tennis",
    lift: "tennis",
    spinDecay: 0.05,
  });
}

// crates/motion-sdk-live/tests/physics.rs replays the same calls natively.
test("the wasm replay matches the native hash bit for bit", () => {
  const world = court();
  const b = ball(world, [0.4, 1.1, 11], [-0.8, 5.5, -24], [-220, 30, 0]);
  for (let frame = 0; frame < 600; frame++) {
    world.step(1 / 60);
    if (frame === 90) world.strike(b, { normal: [0, 0.2, 1], velocity: [1, 8, 18], material: STRINGS });
  }
  assert.equal(world.hash(), "4c984be884a1b951");
  world.free();
});

// crates/motion-sdk-live/tests/boxes.rs replays the same calls natively.
test("a box replay matches the native hash and reports sleep", () => {
  const world = physics.createWorld();
  world.plane([0, 1, 0], 0);
  const material = { restitution: 0.1, friction: 0.6 };
  const blocks: number[] = [];
  for (let level = 0; level < 8; level++) {
    const y = 0.2 + 0.4 * level;
    for (const k of [-1, 0, 1]) {
      const across = level % 2 === 1;
      blocks.push(
        world.box([0.6, 0.2, 0.2], {
          kind: "dynamic",
          mass: 2,
          material,
          position: across ? [0.4 * k, y, 0] : [0, y, 0.4 * k],
          rotation: across ? [0, 1, 0, 1] : [0, 0, 0, 1],
        }),
      );
    }
  }
  let stone = 0;
  for (let frame = 0; frame < 300; frame++) {
    if (frame === 60) {
      assert.ok(
        blocks.every((id) => world.state(id)!.asleep),
        "the tower settles",
      );
      stone = world.sphere(0.25, { kind: "dynamic", mass: 8, position: [-4, 1.4, 0.1], velocity: [18, 0.5, 0] });
    }
    if (frame === 200) world.applyImpulse(stone, [-10, 30, 5], [0, 0, 0]);
    world.step(1 / 60);
  }
  assert.ok(world.contacts().some((c) => c.surface === "sphere" && blocks.includes(c.body)));
  assert.equal(world.hash(), "ee4dabdcbafe8c85");
  world.free();
});

test("contacts, prediction, raycasts and state round trip", () => {
  const world = court();
  const b = ball(world, [0, 1, 8], [0, 3, -20], [-200, 0, 0]);
  const predicted = world.predict(b, { maxBounces: 1, sampleEvery: 1 });
  assert.equal(world.time, 0, "prediction does not advance the world");
  const landing = predicted.contacts.find((c) => c.surface === "plane");
  assert.ok(landing && landing.point[2] < 0, "cleared the net and landed");

  let bounce;
  for (let i = 0; i < 240 && !bounce; i++) {
    world.step(1 / 240);
    bounce = world.contacts().find((c) => c.surface === "plane");
  }
  assert.ok(bounce);
  assert.ok(Math.abs(bounce.point[2] - landing.point[2]) < 1e-6, "the prediction matches the run");
  assert.equal(world.contacts().length, 0, "contacts drain");

  const hit = world.raycast([0, 3, 2], [0, -1, 0], 10);
  assert.ok(hit && Math.abs(hit.distance - 3) < 1e-9);

  world.setState(b, { position: [1, 2, 3] });
  const state = world.state(b)!;
  assert.deepEqual(state.position, [1, 2, 3]);
  assert.notDeepEqual(state.velocity, [0, 0, 0]);
  world.free();
});

test("impulses and bad input", () => {
  const world = physics.createWorld({ gravity: [0, 0, 0], airDensity: 0 });
  const b = world.sphere(0.1, { kind: "dynamic", mass: 2 });
  world.applyImpulse(b, [4, 0, 0]);
  assert.deepEqual(world.state(b)!.velocity, [2, 0, 0]);
  assert.throws(() => world.sphere(NaN), /finite/);
  assert.equal(world.state(99), undefined);
  world.free();
});
