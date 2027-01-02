// Kart Arena, run headless through the same script loader and session Play
// mode uses.

import * as physicsLibrary from "@motion-sdk/core/physics";
import * as gameLibrary from "@motion-sdk/game";
import { GameSession, levelsOf, playTest, runGameOnce, TUNING_FILE, type GameDefinition, type Skill } from "@motion-sdk/game";
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadSeed } from "../engine/seeds";
import type { SceneObject } from "../engine/types";
import { entitiesOf } from "./entities";
import { loadScripts } from "./scripts";

const doc = loadSeed("kart-arena")!.document;
const libraries = { "@motion-sdk/game": gameLibrary, "@motion-sdk/core/physics": physicsLibrary };
const definition = (scripts = doc.scripts) => loadScripts(scripts, doc.main_script, libraries) as GameDefinition;
const config = doc.scripts.find((s) => s.name === TUNING_FILE)!.source;
const entities = entitiesOf(doc);

/** The seeded scene after Edit mode changed one object. */
function edited(id: string, change: (object: SceneObject) => void) {
  const objects = structuredClone(doc.objects);
  change(objects.find((o) => o.id === id)!);
  return entitiesOf({ objects });
}

let physics: physicsLibrary.Physics;
beforeAll(async () => {
  physics = await physicsLibrary.loadPhysics(readFileSync(new URL("../../../../packages/core/wasm/live/motion_sdk_bg.wasm", import.meta.url)));
});

const race = (skill: Skill, seed: number, options: Record<string, string> = {}, scene = entities) =>
  runGameOnce(definition(), { physics, entities: scene, skill, seed, options });

// Whole races: slow on a busy machine, well inside this on an idle one.
describe("kart arena", { timeout: 60_000 }, () => {
  it("replays a seed identically", () => {
    const first = race("intermediate", 7);
    const again = race("intermediate", 7);
    expect(first.finished).toBe(true);
    expect(again.hash).toBe(first.hash);
    expect(again.stats).toEqual(first.stats);
    expect(race("intermediate", 8).hash).not.toBe(first.hash);
  });

  it.each(["meadow", "canyon"])("lets a strong driver finish and win on %s", (track) => {
    const runs = [11, 12, 13].map((seed) => race("expert", seed, { track }));
    for (const run of runs) expect(run.finished).toBe(true);
    const won = runs.find((run) => run.won);
    expect(won).toBeDefined();
    expect(won!.summary).toMatch(/^1st of 4 on/);
    expect(won!.moments.map((m) => m.label).join("; ")).toMatch(/Overtakes .* for|Photo finish|Takes the flag/);
  });

  it("gets harder with the rivals setting and falls back on an unknown one", () => {
    const place = (difficulty: string) => [11, 12, 13].reduce((sum, seed) => sum + race("intermediate", seed, { difficulty }).stats!.position!, 0);
    expect(place("rookie")).toBeLessThan(place("champion"));
    // Another game's option value can still be selected when the project opens.
    expect(race("intermediate", 11, { difficulty: "pro", track: "nowhere" }).hash).toBe(race("intermediate", 11, { difficulty: "racer", track: "meadow" }).hash);
  });

  it("only moves nodes the scene has", () => {
    const nodes = definition().nodes;
    const ids = typeof nodes === "function" ? nodes(entities) : nodes;
    const known = new Set(doc.objects.map((o) => o.id));
    expect(ids.filter((id) => !known.has(id))).toEqual([]);
    expect(ids).toContain("kart_you");
    expect(levelsOf(entities).map((l) => l.name)).toEqual(["Meadow Loop", "Canyon Dash"]);
  });

  it("reads karts, pads and checkpoints from the scene", () => {
    const base = race("expert", 11);

    const sluggish = race("expert", 11, {}, edited("kart_you", (o) => (o.components!.controller!.params!.topSpeed = 13)));
    expect(sluggish.stats!.raceTime!).toBeGreaterThan(base.stats!.raceTime! + 4);

    const noPad = race("expert", 11, {}, edited("meadow_pad_1", (o) => (o.transform.position = [60, 0, 60])));
    expect(noPad.hash).not.toBe(base.hash);
    expect(noPad.stats!.padBoosts!).toBeLessThan(base.stats!.padBoosts!);

    const lapLength = (scene: typeof entities) => {
      const session = new GameSession(definition(), { physics, entities: scene, control: "agent", seed: 11 });
      const length = Number(session.advance(1 / 60).inspect.race!["lap length m"]);
      session.dispose();
      return length;
    };
    const stretched = edited("meadow_cp_03", (o) => (o.transform.position = [o.transform.position[0] + 8, 0, o.transform.position[2]]));
    expect(lapLength(stretched)).toBeGreaterThan(lapLength(entities) + 5);
  });

  it("counts down, shows results and starts again", () => {
    const session = new GameSession(definition(), { physics, entities, control: "agent", seed: 11 });
    const events: string[] = [];
    const calls = new Set<string>();
    let out = session.advance(1 / 60);
    for (let i = 0; i < 60 * 90 && !session.result(); i++) {
      out = session.advance(1 / 60);
      events.push(...out.events.map((e) => e.detail ?? e.type));
      for (const item of out.hud) if (item.kind === "banner") calls.add(item.text);
    }
    expect(session.result()).not.toBeNull();
    expect([...calls]).toEqual(expect.arrayContaining(["Kart Arena", "3", "2", "1", "GO!", "Final lap!"]));
    expect(events).toEqual(expect.arrayContaining(["Go", "Final lap", "Boost pad"]));
    out = session.advance(1 / 60);
    expect(out.hud.some((item) => item.kind === "button" && item.action === "drift")).toBe(true);

    session.setOptions({ track: "canyon" });
    out = session.advance(1 / 60);
    expect(out.inspect.race!.track).toBe("Canyon Dash");
    expect(out.inspect.race!.state).toBe("intro");
    expect(session.result()).toBeNull();
    session.dispose();
  });

  it("puts a kart pinned against a barrier back on the road", () => {
    const session = new GameSession(definition(), { physics, entities, control: "you", seed: 11 });
    const flatOut = { held: [], pressed: [], released: [], axes: { z: -1 } };
    const events: string[] = [];
    let out = session.advance(1 / 60);
    for (let i = 0; i < 60 * 40 && !events.includes("Back on track"); i++) {
      out = session.advance(1 / 60, flatOut);
      events.push(...out.events.map((e) => e.detail ?? e.type));
    }
    expect(events).toContain("Into the barrier");
    expect(events).toContain("Back on track");
    for (let i = 0; i < 60; i++) out = session.advance(1 / 60, flatOut);
    expect(out.inspect.kart!["speed km/h"]).toBeGreaterThan(20);
    session.dispose();
  });

  it("play-tests with a replay that matches", () => {
    const { before } = playTest((tuned) => definition(doc.scripts.map((s) => (s.name === TUNING_FILE ? { ...s, source: tuned ?? s.source } : s))), config, {
      physics,
      entities,
    });
    expect(before.replayMatches).toBe(true);
    expect(before.winnable).toBe(true);
    expect(before.runs).toBe(9);
    expect(before.goals.filter((g) => !g.ok).map((g) => `${g.goal.metric} ${g.value}`)).toEqual([]);
  });
});
