import { readFileSync } from "node:fs";

import * as physicsLibrary from "@motion-sdk/core/physics";
import * as gameLibrary from "@motion-sdk/game";
import { GameSession, levelsOf, playTest, type Entity, type GameDefinition, type Skill } from "@motion-sdk/game";
import { beforeAll, describe, expect, it } from "vitest";

import { loadSeed } from "../engine/seeds";
import type { Script } from "../engine/types";
import { entitiesOf } from "./entities";
import { loadScripts } from "./scripts";

const doc = loadSeed("domino-puzzler")!.document;
const libraries = { "@motion-sdk/game": gameLibrary, "@motion-sdk/core/physics": physicsLibrary };
const definition = (scripts: Script[] = doc.scripts) => loadScripts(scripts, doc.main_script, libraries) as GameDefinition;
const LEVELS = ["1", "2", "3"];

let physics: physicsLibrary.Physics;

beforeAll(async () => {
  physics = await physicsLibrary.loadPhysics(readFileSync(new URL("../../../../packages/core/wasm/live/motion_sdk_bg.wasm", import.meta.url)));
});

interface Play {
  level: string;
  seed?: number;
  skill?: Skill;
  entities?: readonly Entity[];
  /** Without an agent, the only thing done is pressing Tip. */
  tipOnly?: boolean;
}

function play({ level, seed = 11, skill = "expert", entities = entitiesOf(doc), tipOnly = false }: Play) {
  const session = new GameSession(definition(), { physics, seed, skill, entities, control: tipOnly ? "you" : "agent", options: { level } });
  const frames: number[] = [];
  const moments: string[] = [];
  if (tipOnly) session.advance(1 / 60, { held: [], pressed: ["tip"], released: [], axes: {} });
  let result = session.result();
  for (let i = 0; i < 60 * 60 && !result; i++) {
    const out = session.advance(1 / 60);
    // A rolling checksum of every node pose, cheap enough to keep per step.
    frames.push(out.pose.data.reduce((sum, v, k) => sum + v * ((k % 97) + 1), 0));
    for (const e of out.events) if (e.moment) moments.push(e.moment);
    result = session.result();
  }
  session.dispose();
  return { result, frames, moments };
}

const edited = (change: (e: Entity) => Entity): Entity[] => entitiesOf(doc).map(change);

describe("domino puzzler", () => {
  it("has three levels and only moves nodes that are in the scene", () => {
    const entities = entitiesOf(doc);
    expect(levelsOf(entities).map((l) => l.name)).toEqual(["Ring the Bell", "Round the Bend", "Marble Run"]);
    const ids = new Set(doc.objects.map((o) => o.id));
    const nodes = definition().nodes;
    const moved = typeof nodes === "function" ? nodes(entities) : nodes;
    expect(moved.filter((id) => !ids.has(id))).toEqual([]);
    expect(new Set(moved).size).toBe(moved.length);
    for (const level of levelsOf(entities)) {
      const mine = entities.filter((e) => e.level === level.id);
      for (const role of ["starter", "spare", "goal", "route"]) expect(mine.some((e) => e.controller?.type === role)).toBe(true);
    }
  });

  it("is not won by tipping the run as it was laid out", () => {
    for (const level of LEVELS) {
      const { result } = play({ level, tipOnly: true });
      expect(result, level).toMatchObject({ won: false });
      expect(result!.stats!.toppled, level).toBeGreaterThan(1);
    }
  });

  it("can be solved on every level by a careful player", () => {
    for (const level of LEVELS) {
      const { result, moments } = play({ level });
      expect(result, level).toMatchObject({ won: true });
      expect(result!.stats!.placed).toBeGreaterThan(0);
      expect(moments).toContain("First tip");
      expect(moments.some((m) => m.startsWith("Solved"))).toBe(true);
    }
  });

  it("replays a seed identically", () => {
    const first = play({ level: "1", seed: 5, skill: "intermediate" });
    const again = play({ level: "1", seed: 5, skill: "intermediate" });
    expect(again.frames).toEqual(first.frames);
    expect(again.result).toEqual(first.result);
  });

  it("plays the scene as edited", () => {
    const farBell = edited((e) => (e.id === "l1_bell" ? { ...e, position: [e.position[0] + 1.4, e.position[1], e.position[2]] } : e));
    expect(play({ level: "1", entities: farBell }).result).toMatchObject({ won: false });
    const gap = edited((e) => (e.id === "l1_d04" ? { ...e, visible: false } : e));
    expect(play({ level: "1", tipOnly: true, entities: gap }).result!.stats!.toppled).toBe(3);
  });

  it("gives a play-test report that replays", () => {
    const config = doc.scripts.find((s) => s.name === "config.ts")!.source;
    const build = (source: string | undefined): GameDefinition => {
      const built = definition(doc.scripts.map((s) => (s.name === "config.ts" ? { ...s, source: source! } : s)));
      // One run per skill keeps the suite quick; Studio plays the full spec.
      return { ...built, playtest: { ...built.playtest!, runs: 1 } };
    };
    const { before } = playTest(build, config, { physics, entities: entitiesOf(doc) });
    expect(before.replayMatches).toBe(true);
    expect(before.winnable).toBe(true);
    expect(before.skills.find((s) => s.skill === "expert")!.winRate).toBe(1);
    expect(before.stats.toppled).toBeGreaterThan(30);
  }, 120_000);
});
