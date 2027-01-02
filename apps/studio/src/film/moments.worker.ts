// Plays a few runs headlessly and reports the moments worth cutting. Project code
// runs here with the network taken away, as it does for play.

import * as physicsLibrary from "@motion-sdk/core/physics";
import * as gameLibrary from "@motion-sdk/game";
import { runGameOnce, SKILLS, type GameDefinition, type Moment } from "@motion-sdk/game";
import type { GameProject } from "../play/protocol";
import { sealScope } from "../play/sandbox";
import { loadScripts } from "../play/scripts";
import { momentKind, SHOTS_WANTED } from "./shots";

export interface MomentsRequest {
  project: GameProject;
  options: Record<string, string>;
}

export type MomentsReply = { done: number; total: number } | { moments: Moment[] } | { error: string };

const post = (message: MomentsReply) => (self as unknown as Worker).postMessage(message);

const MOST_RUNS = 6;
const KINDS = 4;

self.onmessage = async ({ data }: MessageEvent<MomentsRequest>) => {
  try {
    const physics = await physicsLibrary.loadPhysics();
    sealScope(globalThis);
    const definition = loadScripts(data.project.scripts, data.project.main, {
      "@motion-sdk/game": gameLibrary,
      "@motion-sdk/core/physics": physicsLibrary,
    }) as GameDefinition;
    const moments: Moment[] = [];
    // The strongest player first: its runs hold the longest exchanges.
    const skills = [...SKILLS].reverse();
    for (let run = 0; run < MOST_RUNS; run++) {
      const enough = moments.length >= SHOTS_WANTED && new Set(moments.map((m) => momentKind(m.label))).size >= KINDS;
      if (run >= skills.length && enough) break;
      post({ done: run, total: enough ? skills.length : MOST_RUNS });
      const record = runGameOnce(definition, {
        physics,
        entities: data.project.entities,
        options: data.options,
        skill: skills[run % skills.length]!,
        seed: 11 + Math.floor(run / skills.length),
      });
      moments.push(...record.moments);
    }
    post({ moments });
  } catch (error) {
    post({ error: error instanceof Error ? error.message : String(error) });
  }
};
