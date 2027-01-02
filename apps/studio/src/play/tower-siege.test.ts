// Tower Siege, run headless through the same script loader and session Play
// mode uses.

import * as physicsLibrary from "@motion-sdk/core/physics";
import * as gameLibrary from "@motion-sdk/game";
import { GameSession, playTest, runGameOnce, TUNING_FILE, type Entity, type GameDefinition, type InputSnapshot } from "@motion-sdk/game";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadSeed } from "../engine/seeds";
import { entitiesOf } from "./entities";
import { loadScripts } from "./scripts";

const doc = loadSeed("tower-siege")!.document;
const libraries = { "@motion-sdk/game": gameLibrary, "@motion-sdk/core/physics": physicsLibrary };
const definition = (scripts = doc.scripts) => loadScripts(scripts, doc.main_script, libraries) as GameDefinition;
const entities = entitiesOf(doc);
const edited = (change: (e: Entity) => Entity | null) => entities.flatMap((e) => change(e) ?? []);

let physics: physicsLibrary.Physics;
beforeAll(async () => {
  physics = await physicsLibrary.loadPhysics(readFileSync(new URL("../../../../packages/core/wasm/live/motion_sdk_bg.wasm", import.meta.url)));
});

const attempt = (level: string, seed: number, scene: readonly Entity[] = entities) =>
  runGameOnce(definition(), { physics, entities: scene, options: { level }, skill: "expert", seed });

const player = (options: Record<string, string> = {}, scene: readonly Entity[] = entities) => new GameSession(definition(), { physics, entities: scene, options });

const input = (over: Partial<InputSnapshot> = {}): InputSnapshot => ({ held: [], pressed: [], released: [], axes: {}, ...over });

function run(session: GameSession, seconds: number, axes: Record<string, number> = {}) {
  const events: string[] = [];
  let last = session.advance(0, input({ axes }));
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    last = session.advance(1 / 60, input({ axes }));
    events.push(...last.events.map((e) => `${e.type} ${e.detail ?? ""}`));
  }
  return { ...last, events };
}

const fire = (session: GameSession) => {
  const events = session.advance(1 / 60, input({ pressed: ["fire"], held: ["fire"] })).events.map((e) => `${e.type} ${e.detail}`);
  return [...events, ...run(session, 0.5).events];
};

describe("tower siege", { timeout: 120_000 }, () => {
  it("moves only nodes the scene has", () => {
    const ids = new Set(doc.objects.map((o) => o.id));
    const session = player();
    expect(session.pose.ids.filter((id) => !ids.has(id))).toEqual([]);
    expect(session.pose.ids).toEqual(expect.arrayContaining(["level_1", "catapult_arm", "stone_1", "l1_tower_crown", "aim_dot_1"]));
    session.dispose();
  });

  it("replays the same seed identically", () => {
    const first = attempt("2", 5);
    const again = attempt("2", 5);
    expect(again.hash).toBe(first.hash);
    expect(again.stats).toEqual(first.stats);
  });

  it.each(["1", "2", "3"])("lets a strong player take castle %s", (level) => {
    const won = [11, 12, 13].map((seed) => attempt(level, seed)).find((r) => r.won);
    expect(won).toBeDefined();
    expect(won!.stats!.stonesUsed).toBeGreaterThan(0);
    expect(won!.moments.map((m) => m.label).join()).toMatch(/cleared|takes level/);
  });

  it("is aimed and fired with the player's own controls", () => {
    const session = player();
    run(session, 3);
    const before = run(session, 0).inspect.catapult!;
    const after = run(session, 0.5, { pitch: -1, power: 1 }).inspect.catapult!;
    expect(after["angle deg"]).toBeGreaterThan(before["angle deg"] as number);
    expect(after["power %"]).toBeGreaterThan(before["power %"] as number);
    expect(fire(session).some((e) => e.startsWith("swish Stone away"))).toBe(true);
    expect(run(session, 0).inspect.stone!["speed m/s"]).toBeGreaterThan(5);
    session.dispose();
  });

  it("changes castle when the level option changes", () => {
    const session = player();
    const one = run(session, 0.2).inspect.castle!["crowns left"];
    session.setOptions({ level: "3" });
    expect(run(session, 0.2).inspect.castle!["crowns left"]).toBeGreaterThan(one as number);
    session.dispose();
  });

  it("reads the castle from the scene", () => {
    // One crown deleted in Edit mode is one crown fewer to knock down.
    const session = player({}, edited((e) => (e.id === "l1_post_crown" ? null : e)));
    expect(run(session, 0.1).inspect.castle!["crowns left"]).toBe(1);
    session.dispose();

    // The same player does far less to a castle made ten times heavier.
    const heavy = edited((e) => (e.level === "level_1" && e.rigidBody ? { ...e, rigidBody: { ...e.rigidBody, mass: (e.rigidBody.mass ?? 1) * 10 } } : e));
    const light = attempt("1", 12);
    const solid = attempt("1", 12, heavy);
    expect(solid.hash).not.toBe(light.hash);
    expect(solid.won).toBe(false);
  });

  it("ends with the stones the catapult's controller gives it, and can be retried", () => {
    const one = edited((e) => (e.controller?.type === "catapult" ? { ...e, controller: { ...e.controller, params: { ...e.controller.params, stones_level_1: 1 } } } : e));
    const session = player({}, one);
    run(session, 3);
    // As high and as gently as it goes: the stone cannot reach the castle.
    run(session, 3, { pitch: -1, power: -1 });
    fire(session);
    const end = run(session, 10);
    expect(session.result()).toMatchObject({ won: false, stats: { stonesUsed: 1, stonesLeft: 0 } });
    expect(end.events.some((e) => e.startsWith("fault"))).toBe(true);
    fire(session);
    expect(session.result()).toBeNull();
    session.dispose();
  });

  it("can be play-tested", () => {
    const scripts = (config?: string) => definition(doc.scripts.map((s) => (s.name === TUNING_FILE && config !== undefined ? { ...s, source: config } : s)));
    const config = doc.scripts.find((s) => s.name === TUNING_FILE)!.source;
    const { before, proposal } = playTest(scripts, config, { physics, entities });
    expect(before.replayMatches).toBe(true);
    expect(before.skills.find((s) => s.skill === "expert")!.winRate).toBeGreaterThanOrEqual(0.75);
    expect(before.moments.length).toBeGreaterThan(0);
    // One honest miss with a measured fix: strong play still spends two stones on the first castle.
    expect(proposal).toMatchObject({ key: "stoneWeight", metric: "stonesUsed" });
  });
});
