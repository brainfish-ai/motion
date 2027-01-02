// The agent's play-test: it plays points against the opponent far faster than
// real time, reads what happened, and proposes one tuning change that it has
// re-played and measured. Nothing is applied until the user keeps it.

import type { Physics } from "@motion-sdk/core/physics";
import { GameSession, type GameDefinition } from "@motion-sdk/game";

export interface PlayStats {
  points: number;
  /** Mean shots per point, serves included. */
  shots: number;
  longest: number;
  /** Share of first serves that were faults. */
  firstFaults: number;
  /** Share of points lost to a double fault. */
  doubleFaults: number;
  /** Share of points that ended in the net or out. */
  errors: number;
  /** Share of points won by the agent, playing your side. */
  agentShare: number;
}

export interface Proposal {
  file: string;
  key: string;
  from: number;
  to: number;
  /** What the play-test saw. */
  reason: string;
  metric: keyof PlayStats;
}

export interface PlayTestResult {
  before: PlayStats;
  after: PlayStats | null;
  proposal: Proposal | null;
}

export interface PlayOptions {
  options: Record<string, string>;
  points: number;
  seed?: number;
  /** Simulated seconds to stop at even if the points are not in. */
  maxSeconds?: number;
  onPoint?: (done: number) => void;
}

const STEP = 1 / 60;

export function playPoints(definition: GameDefinition, physics: Physics, o: PlayOptions): PlayStats {
  let seed = o.seed ?? 11;
  const open = () => new GameSession(definition, { physics, control: "agent", seed, options: o.options });
  let session = open();
  const totals = { points: 0, shots: 0, longest: 0, serves: 0, firstFaults: 0, doubles: 0, errors: 0, agent: 0 };
  let shots = 0;
  let faulted = false;
  let agent = "";
  const limit = (o.maxSeconds ?? o.points * 60) / STEP;
  for (let i = 0; i < limit && totals.points < o.points; i++) {
    const out = session.advance(STEP);
    if (!agent) agent = String(out.inspect.match?.server ?? "");
    for (const event of out.events) {
      if (event.type === "hit") shots++;
      else if (event.type === "fault" && event.detail !== "Let") {
        if (!faulted) totals.firstFaults++;
        faulted = true;
      } else if (event.type === "point") {
        const [title, winner] = (event.detail ?? "").split(": ");
        totals.points++;
        totals.serves++;
        totals.shots += shots;
        totals.longest = Math.max(totals.longest, shots);
        if (title === "Double fault") totals.doubles++;
        if (title === "Out" || title === "Net") totals.errors++;
        if (winner === agent) totals.agent++;
        shots = 0;
        faulted = false;
        o.onPoint?.(totals.points);
      }
    }
    if (out.inspect.match?.state === "over") {
      session.dispose();
      seed += 1;
      session = open();
    }
  }
  session.dispose();
  const per = (n: number, of: number) => (of ? n / of : 0);
  return {
    points: totals.points,
    shots: per(totals.shots, totals.points),
    longest: totals.longest,
    firstFaults: per(totals.firstFaults, totals.serves),
    doubleFaults: per(totals.doubles, totals.points),
    errors: per(totals.errors, totals.points),
    agentShare: per(totals.agent, totals.points),
  };
}

const line = (key: string) => new RegExp(`^(\\s*${key}:\\s*)(-?\\d+(?:\\.\\d+)?)(,)`, "m");

/** The value of a `key: number,` line in a tuning script. */
export function readTuning(source: string, key: string): number | null {
  const found = line(key).exec(source);
  return found ? Number(found[2]) : null;
}

export function writeTuning(source: string, key: string, value: number): string {
  return source.replace(line(key), (_, head: string, _old: string, tail: string) => `${head}${value}${tail}`);
}

const percent = (v: number) => `${Math.round(v * 100)}%`;

interface Rule {
  key: string;
  step: number;
  metric: keyof PlayStats;
  /** `null` when the stats are fine. */
  reason(s: PlayStats): string | null;
  improved(before: PlayStats, after: PlayStats): boolean;
}

const lower = (metric: keyof PlayStats, by: number) => (a: PlayStats, b: PlayStats) => b[metric] < a[metric] - by;

/** Most serious first. */
export const RULES: Rule[] = [
  {
    key: "secondServeSpeed",
    step: -2,
    metric: "doubleFaults",
    reason: (s) => (s.doubleFaults > 0.08 ? `${percent(s.doubleFaults)} of points ended in a double fault.` : null),
    improved: lower("doubleFaults", 0),
  },
  {
    key: "firstServeSpeed",
    step: -2,
    metric: "firstFaults",
    reason: (s) => (s.firstFaults > 0.4 ? `${percent(s.firstFaults)} of first serves missed.` : null),
    improved: lower("firstFaults", 0.02),
  },
  {
    key: "mistimeSpread",
    step: 0.4,
    metric: "shots",
    reason: (s) => (s.shots > 8 ? `Rallies run long: ${s.shots.toFixed(1)} shots a point.` : null),
    improved: lower("shots", 0.4),
  },
  {
    key: "flatSpeed",
    step: 2,
    metric: "shots",
    reason: (s) => (s.shots > 8 ? `Rallies run long: ${s.shots.toFixed(1)} shots a point.` : null),
    improved: lower("shots", 0.4),
  },
  {
    key: "goodWindow",
    step: 0.02,
    metric: "shots",
    reason: (s) => (s.shots < 3.5 ? `Points end early: ${s.shots.toFixed(1)} shots a point.` : null),
    improved: (a, b) => b.shots > a.shots + 0.3,
  },
];

const round = (v: number) => Math.round(v * 1000) / 1000;

/** The config script's name, where the tunable numbers live. */
export const TUNING_FILE = "config.ts";

export function playTest(
  build: (config: string) => GameDefinition,
  config: string,
  physics: Physics,
  o: PlayOptions & { onPhase?: (phase: string) => void },
): PlayTestResult {
  o.onPhase?.("Playing points");
  const before = playPoints(build(config), physics, o);
  for (const rule of RULES) {
    const reason = rule.reason(before);
    const from = readTuning(config, rule.key);
    if (reason === null || from === null) continue;
    const to = round(from + rule.step);
    o.onPhase?.(`Trying ${rule.key} ${to}`);
    const after = playPoints(build(writeTuning(config, rule.key, to)), physics, o);
    if (rule.improved(before, after)) {
      return { before, after, proposal: { file: TUNING_FILE, key: rule.key, from, to, reason, metric: rule.metric } };
    }
  }
  return { before, after: null, proposal: null };
}
