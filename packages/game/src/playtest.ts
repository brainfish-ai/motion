/**
 * Play a game headlessly with the agent at several skill levels. Runs are
 * seeded and stepped at a fixed rate, so a replay of the same seed reaches the
 * same state, and a proposed tuning change is measured on the same runs.
 */
import type { Physics } from "@motion-sdk/core/physics";

import type { CameraPose } from "./camera.ts";
import { GameSession, SKILLS, type Entity, type GameDefinition, type Goal, type RunResult, type Skill } from "./game.ts";

const STEP = 1 / 60;

export interface RunSetup {
  physics: Physics;
  entities?: readonly Entity[];
  options?: Record<string, string>;
  skill: Skill;
  seed: number;
}

export interface Moment {
  skill: Skill;
  seed: number;
  /** Seconds from the start of the run. */
  time: number;
  label: string;
}

export interface RunRecord extends RunResult {
  skill: Skill;
  seed: number;
  /** False when the run was stopped by the time limit. */
  finished: boolean;
  seconds: number;
  moments: Moment[];
  /** A fingerprint of every pose the run went through. */
  hash: number;
}

export interface SkillReport {
  skill: Skill;
  runs: number;
  wins: number;
  winRate: number;
  score: number;
  seconds: number;
}

export interface GoalReport {
  goal: Goal;
  value: number;
  ok: boolean;
}

export interface Report {
  skills: SkillReport[];
  goals: GoalReport[];
  /** Runs played, and the game seconds they cover. */
  runs: number;
  seconds: number;
  stats: Record<string, number>;
  moments: Moment[];
  /** The first run, played twice, matched step for step. */
  replayMatches: boolean;
  /** At least one run was won. */
  winnable: boolean;
}

export interface Proposal {
  file: string;
  key: string;
  from: number;
  to: number;
  metric: string;
  label: string;
  before: number;
  after: number;
}

export interface PlayTestResult {
  before: Report;
  after: Report | null;
  proposal: Proposal | null;
}

export interface ReportSetup {
  physics: Physics;
  entities?: readonly Entity[];
  options?: Record<string, string>;
  seed?: number;
  onRun?: (done: number, total: number) => void;
}

const FNV = 0x01000193;

function mixHash(hash: number, data: Float32Array): number {
  const words = new Uint32Array(data.buffer, data.byteOffset, data.length);
  for (let i = 0; i < words.length; i++) hash = Math.imul(hash ^ words[i]!, FNV);
  return hash >>> 0;
}

const open = (definition: GameDefinition, o: RunSetup): GameSession =>
  new GameSession(definition, {
    physics: o.physics,
    entities: o.entities,
    options: { ...definition.playtest?.options, ...o.options },
    seed: o.seed,
    skill: o.skill,
    control: "agent",
  });

export function runGameOnce(definition: GameDefinition, o: RunSetup & { maxSeconds?: number }): RunRecord {
  const session = open(definition, o);
  const limit = Math.ceil((o.maxSeconds ?? definition.playtest?.maxSeconds ?? 120) / STEP);
  const moments: Moment[] = [];
  let hash = 0x811c9dc5;
  let seconds = 0;
  let result: RunResult | null = null;
  try {
    for (let i = 0; i < limit && !result; i++) {
      const out = session.advance(STEP);
      seconds = out.time;
      hash = mixHash(hash, out.pose.data);
      for (const event of out.events) {
        if (event.moment) moments.push({ skill: o.skill, seed: o.seed, time: event.time, label: event.moment });
      }
      result = session.result();
    }
  } finally {
    session.dispose();
  }
  return {
    ...(result ?? { won: false, score: 0, summary: "Ran out of time" }),
    skill: o.skill,
    seed: o.seed,
    finished: result !== null,
    seconds,
    moments,
    hash,
  };
}

const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0);

function metricValue(metric: string, skills: SkillReport[], stats: Record<string, number>): number {
  const [kind, skill] = metric.split(".");
  if (kind === "winRate") return skills.find((s) => s.skill === skill)?.winRate ?? 0;
  return stats[metric] ?? 0;
}

const within = (goal: Goal, value: number) => (goal.min === undefined || value >= goal.min) && (goal.max === undefined || value <= goal.max);

export function playReport(definition: GameDefinition, o: ReportSetup): Report {
  const spec = definition.playtest;
  const perSkill = spec?.runs ?? 4;
  const total = perSkill * SKILLS.length;
  const records: RunRecord[] = [];
  const first = o.seed ?? 11;
  for (const skill of SKILLS) {
    for (let i = 0; i < perSkill; i++) {
      records.push(runGameOnce(definition, { ...o, skill, seed: first + i }));
      o.onRun?.(records.length, total);
    }
  }
  const skills = SKILLS.map((skill): SkillReport => {
    const mine = records.filter((r) => r.skill === skill);
    const wins = mine.filter((r) => r.won).length;
    return { skill, runs: mine.length, wins, winRate: wins / Math.max(1, mine.length), score: mean(mine.map((r) => r.score)), seconds: mean(mine.map((r) => r.seconds)) };
  });
  const names = new Set(records.flatMap((r) => Object.keys(r.stats ?? {})));
  const stats = Object.fromEntries(
    [...names].map((name) => [name, mean(records.flatMap((r) => (r.stats && name in r.stats ? [r.stats[name]!] : [])))]),
  );
  const again = records[0] && runGameOnce(definition, { ...o, skill: records[0].skill, seed: records[0].seed });
  return {
    skills,
    goals: (spec?.goals ?? []).map((goal) => {
      const value = metricValue(goal.metric, skills, stats);
      return { goal, value, ok: within(goal, value) };
    }),
    runs: records.length,
    seconds: records.reduce((sum, r) => sum + r.seconds, 0),
    stats,
    moments: records.flatMap((r) => r.moments),
    replayMatches: !!again && again.hash === records[0]!.hash,
    winnable: records.some((r) => r.won),
  };
}

const tuningLine = (key: string) => new RegExp(`^(\\s*${key}:\\s*)(-?\\d+(?:\\.\\d+)?)(,)`, "m");

/** The value of a `key: number,` line in a config script. */
export function readTuning(source: string, key: string): number | null {
  const found = tuningLine(key).exec(source);
  return found ? Number(found[2]) : null;
}

export function writeTuning(source: string, key: string, value: number): string {
  return source.replace(tuningLine(key), (_, head: string, _old: string, tail: string) => `${head}${value}${tail}`);
}

/** How far a value is outside a goal's range; 0 when inside. */
const miss = (goal: Goal, value: number) => Math.max(0, (goal.min ?? value) - value, value - (goal.max ?? value));

const round = (v: number) => Math.round(v * 1000) / 1000;

export const TUNING_FILE = "config.ts";

/**
 * Report on the game, then try to fix the most important missed goal by
 * changing one number, keeping the change only if the same runs measure better.
 */
export function playTest(
  build: (config: string | undefined) => GameDefinition,
  config: string | undefined,
  o: ReportSetup & { onPhase?: (label: string) => void },
): PlayTestResult {
  o.onPhase?.("Playing the game");
  const before = playReport(build(config), o);
  if (config === undefined) return { before, after: null, proposal: null };
  for (const { goal, value, ok } of before.goals) {
    if (ok) continue;
    const fix = goal.min !== undefined && value < goal.min ? goal.raise : goal.lower;
    const from = fix ? readTuning(config, fix.key) : null;
    if (!fix || from === null) continue;
    for (const scale of [1, 2]) {
      const to = round(from + fix.by * scale);
      o.onPhase?.(`Trying ${fix.key} ${to}`);
      const after = playReport(build(writeTuning(config, fix.key, to)), o);
      const measured = after.goals.find((g) => g.goal.metric === goal.metric && g.goal.label === goal.label)!;
      // It has to close a real part of the gap, and a fix that makes the game unwinnable is no fix.
      if (miss(goal, measured.value) <= miss(goal, value) * 0.75 && (after.winnable || !before.winnable)) {
        const proposal = { file: TUNING_FILE, key: fix.key, from, to, metric: goal.metric, label: goal.label, before: value, after: measured.value };
        return { before, after, proposal };
      }
    }
  }
  return { before, after: null, proposal: null };
}

export interface ReplayFrame {
  time: number;
  pose: Float32Array;
  ids: readonly string[];
  camera: CameraPose;
}

/** The poses and camera of one run at the given times (seconds), for stills and trailers. */
export function replayFrames(definition: GameDefinition, o: RunSetup, times: readonly number[]): ReplayFrame[] {
  const session = open(definition, o);
  const wanted = [...times].sort((a, b) => a - b);
  const frames: ReplayFrame[] = [];
  try {
    for (let i = 0; frames.length < wanted.length; i++) {
      const out = session.advance(STEP);
      while (frames.length < wanted.length && out.time >= wanted[frames.length]! - STEP / 2) {
        frames.push({ time: wanted[frames.length]!, pose: out.pose.data.slice(), ids: out.pose.ids, camera: structuredClone(out.camera) });
      }
      // A stalled clock would loop forever.
      if (i > (wanted[wanted.length - 1]! + 5) / STEP) break;
    }
  } finally {
    session.dispose();
  }
  return frames;
}
