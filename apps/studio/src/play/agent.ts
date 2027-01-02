// The agent's play-test and replays run in their own workers, so the live game
// keeps going. Nothing the agent proposes reaches the project until it is kept.

import { readTuning, writeTuning, type Moment, type PlayTestResult, type ReplayFrame } from "@motion-sdk/game";
import type { SceneDocument } from "../engine/types";
import { useStudio } from "../store/studio";
import { renderPosed } from "./posed";
import { isGame } from "./scripts";
import type { FromWorker, GameProject, ReplayShot, ToWorker } from "./protocol";
import { createWorker, gameProject } from "./runtime";
import { idlePlayTest, usePlay, type PlayTest } from "./store";

/** Moments shown as before and after evidence. */
const EVIDENCE = 3;
let worker: Worker | null = null;

const patch = (next: Partial<PlayTest>) => usePlay.setState({ playtest: { ...usePlay.getState().playtest, ...next } });

/** One request to a fresh worker, answered by the message `pick` accepts. */
function ask<T>(message: ToWorker, pick: (data: FromWorker) => T | undefined, own: (w: Worker) => void = () => {}): Promise<T> {
  const w = createWorker();
  own(w);
  return new Promise<T>((resolve, reject) => {
    const done = () => w.terminate();
    w.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      if (data.type === "progress") return patch({ label: data.label, done: data.done, total: data.total });
      if (data.type === "error") return done(), reject(new Error(data.message));
      const answer = pick(data);
      if (answer !== undefined) done(), resolve(answer);
    };
    w.onerror = (event) => (done(), reject(new Error(event.message || "The game worker failed to start.")));
    w.postMessage(message);
  });
}

/** Replay runs and return the poses at the asked times. */
export function replayShots(project: GameProject, shots: ReplayShot[], options = usePlay.getState().options, own?: (w: Worker) => void): Promise<ReplayFrame[][]> {
  return ask({ type: "replay", project, options, shots }, (d) => (d.type === "replay" ? d.shots : undefined), own);
}

/** Up to `count` moments, spread over different runs and labels. */
export function pickMoments(moments: Moment[], count: number): Moment[] {
  const picked: Moment[] = [];
  for (const distinct of [(m: Moment) => m.label.replace(/[\d:]+/g, ""), (m: Moment) => `${m.skill} ${m.seed}`, (m: Moment) => `${m.skill} ${m.seed} ${m.time}`]) {
    for (const m of [...moments].reverse()) {
      if (picked.length >= count) return picked;
      if (!picked.some((p) => distinct(p) === distinct(m))) picked.push(m);
    }
  }
  return picked;
}

async function evidence(doc: SceneDocument, result: PlayTestResult, own: (w: Worker) => void): Promise<PlayTest["frames"]> {
  const moments = pickMoments(result.before.moments, EVIDENCE);
  if (!moments.length) return [];
  // The same seeds at the same seconds, before and after the change.
  const shots = moments.map((m) => ({ skill: m.skill, seed: m.seed, times: [m.time] }));
  const project = gameProject(doc);
  const before = await renderPosed(doc, (await replayShots(project, shots, undefined, own)).flat());
  let after: string[] = [];
  const { proposal } = result;
  if (proposal) {
    const scripts = project.scripts.map((s) => (s.name === proposal.file ? { ...s, source: writeTuning(s.source, proposal.key, proposal.to) } : s));
    after = await renderPosed(doc, (await replayShots({ ...project, scripts }, shots, undefined, own)).flat());
  }
  return moments.map((moment, i) => ({ moment, before: before[i]!, after: after[i] ?? null }));
}

export async function startPlayTest(doc: SceneDocument): Promise<void> {
  cancelPlayTest();
  const run = { cancelled: false };
  current = run;
  const own = (w: Worker) => (worker = w);
  usePlay.setState({ playtest: { ...idlePlayTest, running: true, label: "Starting" } });
  try {
    const result = await ask<PlayTestResult>(
      { type: "playtest", project: gameProject(doc), options: usePlay.getState().options },
      (d) => (d.type === "playtest" ? d.result : undefined),
      own,
    );
    if (run.cancelled) return;
    patch({ result, label: "Capturing frames", done: 0, total: 0 });
    const frames = await evidence(doc, result, own).catch(() => []);
    if (!run.cancelled) patch({ running: false, frames });
  } catch (error) {
    if (!run.cancelled) patch({ running: false, error: error instanceof Error ? error.message : String(error) });
  }
}

let current = { cancelled: false };

export function cancelPlayTest(): void {
  current.cancelled = true;
  worker?.terminate();
  worker = null;
  usePlay.setState({ playtest: idlePlayTest });
}

useStudio.subscribe((next, previous) => {
  if (next.snapshot?.document.id !== previous.snapshot?.document.id) cancelPlayTest();
});

const PLAY_TEST = /\bplay[- ]?test|\bbalance\b|\btoo (hard|easy)\b/i;

/** In a game, asking for a play-test runs one here instead of starting a model turn. */
export function requestPlayTest(prompt: string): boolean {
  const { snapshot, setMode, notify } = useStudio.getState();
  if (!snapshot || !isGame(snapshot.document) || !PLAY_TEST.test(prompt)) return false;
  setMode("play");
  if (!usePlay.getState().playtest.running) void startPlayTest(snapshot.document);
  notify("Play-test started. The report appears above the chat.");
  return true;
}

const script = (file: string) => useStudio.getState().snapshot!.document.scripts.find((s) => s.name === file)?.source;

/** Apply the proposed change to the project. */
export async function keepProposal(): Promise<void> {
  const { result } = usePlay.getState().playtest;
  const proposal = result?.proposal;
  if (!proposal) return;
  const { dispatch, notify } = useStudio.getState();
  const source = script(proposal.file);
  if (source === undefined || readTuning(source, proposal.key) !== proposal.from) {
    notify(`${proposal.key} changed since the play-test. Run it again.`, "error");
    return cancelPlayTest();
  }
  const error = await dispatch({ type: "UpdateSceneScript", file: proposal.file, source: writeTuning(source, proposal.key, proposal.to) });
  if (error === null) {
    patch({ kept: proposal });
    notify(`Kept: ${proposal.key} ${proposal.to}`);
  }
}

/** Put a kept change back. */
export async function revertProposal(): Promise<void> {
  const { kept } = usePlay.getState().playtest;
  if (!kept) return;
  const { dispatch, notify } = useStudio.getState();
  const source = script(kept.file);
  if (source === undefined || readTuning(source, kept.key) !== kept.to) {
    notify(`${kept.key} changed after it was kept. Edit it in Code instead.`, "error");
    return;
  }
  const error = await dispatch({ type: "UpdateSceneScript", file: kept.file, source: writeTuning(source, kept.key, kept.from) });
  if (error === null) {
    patch({ kept: null });
    notify(`Reverted: ${kept.key} ${kept.from}`);
  }
}
