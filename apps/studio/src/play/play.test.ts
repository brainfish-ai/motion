// The seeded game, run headless through the same script loader and session
// Play mode uses.

import * as physicsLibrary from "@motion-sdk/core/physics";
import * as gameLibrary from "@motion-sdk/game";
import { GameSession, type GameDefinition } from "@motion-sdk/game";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadSeed } from "../engine/seeds";
import { playTest, readTuning, RULES, TUNING_FILE, writeTuning } from "./playtest";
import { sealScope } from "./sandbox";
import { isGame, loadScripts } from "./scripts";

const doc = loadSeed("street-tennis")!.document;
const libraries = { "@motion-sdk/game": gameLibrary, "@motion-sdk/core/physics": physicsLibrary };
const definition = (scripts = doc.scripts) => loadScripts(scripts, doc.main_script, libraries) as GameDefinition;
const config = doc.scripts.find((s) => s.name === TUNING_FILE)!.source;

let physics: physicsLibrary.Physics;
beforeAll(async () => {
  physics = await physicsLibrary.loadPhysics(readFileSync(new URL("../../../../packages/core/wasm/live/motion_sdk_bg.wasm", import.meta.url)));
});

function replay(seed: number, seconds: number) {
  const session = new GameSession(definition(), { physics, control: "agent", seed });
  const events: string[] = [];
  let pose = new Float32Array();
  for (let i = 0; i < seconds * 60; i++) {
    const out = session.advance(1 / 60);
    events.push(...out.events.map((e) => `${e.type} ${e.detail ?? ""}`));
    pose = out.pose.data.slice();
  }
  session.dispose();
  return { events, pose };
}

describe("the game worker", () => {
  it("cannot reach a network function through its prototype chain", () => {
    const base = { fetch: () => "base", Worker: class {} };
    const scope = Object.create(Object.create(base)) as Record<string, unknown>;
    sealScope(scope);
    expect(scope.fetch).toBeUndefined();
    expect(scope.Worker).toBeUndefined();
    for (let at: object | null = scope; at; at = Object.getPrototypeOf(at)) {
      expect(Object.getOwnPropertyDescriptor(at, "fetch")?.value).toBeUndefined();
    }
    expect(() => {
      "use strict";
      scope.fetch = () => "back";
    }).toThrow(TypeError);
  });
});

describe("project scripts", () => {
  it("knows a game from an ordinary scene", () => {
    expect(isGame(doc)).toBe(true);
    expect(isGame(loadSeed("architectural-desk-lamp")!.document)).toBe(false);
  });

  it("gives a script only its siblings and the game libraries", () => {
    const script = (source: string) => () => loadScripts([{ name: "main.ts", source }], "main.ts", libraries);
    expect(script('import fs from "node:fs"; export default fs;')).toThrow(/cannot use/);
    expect(script('import x from "./gone"; export default x;')).toThrow(/not one of the project's scripts/);
    expect(script("export default {")).toThrow(/^main\.ts: /);
    expect(script("const n: number = 2; export default n;")()).toBe(2);
  });

  it("never runs a script's name as code", () => {
    const name = "main.ts\nthrow new Error('the name ran')";
    expect(loadScripts([{ name, source: "export default 1;" }], name, libraries)).toBe(1);
  });

  it("moves only nodes the scene has", () => {
    const ids = new Set(doc.objects.map((o) => o.id));
    expect(definition().nodes.filter((id) => !ids.has(id))).toEqual([]);
  });
});

// These simulate whole matches, which takes a while on a busy runner.
const MATCHES = { timeout: 120_000 };

describe("street tennis", MATCHES, () => {
  it("plays rallies and scores points", () => {
    const { events, pose } = replay(3, 45);
    expect(events.filter((e) => e.startsWith("hit ")).length).toBeGreaterThan(10);
    expect(events.filter((e) => e.startsWith("bounce ")).length).toBeGreaterThan(5);
    expect(events.filter((e) => e.startsWith("point ")).length).toBeGreaterThan(0);
    expect(pose.every(Number.isFinite)).toBe(true);
  });

  it("replays the same match from the same seed", () => {
    const first = replay(9, 20);
    expect(replay(9, 20)).toEqual(first);
    expect(replay(10, 20).events).not.toEqual(first.events);
  });
});

describe("play-test", MATCHES, () => {
  it("has a tuning line for every rule", () => {
    for (const rule of RULES) expect(readTuning(config, rule.key), rule.key).not.toBeNull();
  });

  it("changes one number and nothing else", () => {
    const next = writeTuning(config, "flatSpeed", 38);
    expect(readTuning(next, "flatSpeed")).toBe(38);
    expect(writeTuning(next, "flatSpeed", readTuning(config, "flatSpeed")!)).toBe(config);
  });

  it("proposes only a change it measured as better", () => {
    const build = (source: string) => definition(doc.scripts.map((s) => (s.name === TUNING_FILE ? { ...s, source } : s)));
    const result = playTest(build, config, physics, { options: { difficulty: "club" }, points: 12 });
    expect(result.before.points).toBe(12);
    if (!result.proposal) return;
    const rule = RULES.find((r) => r.key === result.proposal!.key)!;
    expect(rule.improved(result.before, result.after!)).toBe(true);
    expect(readTuning(config, result.proposal.key)).toBe(result.proposal.from);
  });
});
