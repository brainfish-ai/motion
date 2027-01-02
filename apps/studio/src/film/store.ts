// The trailer's work in progress. The shot list itself lives in the document;
// this holds what is being found or traced, and the pictures already traced.

import { create } from "zustand";
import type { SceneDocument, Shot } from "../engine/types";
import { pickMoments } from "../play/agent";
import { useStudio } from "../store/studio";
import { duration, QUALITY, secondsLeft, type Quality } from "./quality";
import { findMoments, framed, shotKey } from "./replay";
import { atOnce, traceShot, traceSize } from "./render";
import { saveTrailer, sequence, titleCard } from "./save";
import { fromShot, SHOTS_WANTED, shotsFromMoments, shotTimes, toShot, type TrailerShot } from "./shots";

export interface Job {
  kind: "find" | "shot" | "trailer";
  label: string;
  done: number;
  total: number;
  /** Seconds left, once there is a traced picture to judge by. */
  left: number | null;
}

export interface TrailerState {
  selected: number;
  quality: Quality;
  titles: boolean;
  job: Job | null;
  error: string | null;
  /** Finished pictures of traced shots, by `tracedKey`. */
  traced: Record<string, string[]>;
  /** The newest picture of the render under way. */
  live: { shot: number; image: string } | null;
}

export const useTrailer = create<TrailerState>(() => ({
  selected: 0,
  quality: "draft",
  titles: true,
  job: null,
  error: null,
  traced: {},
  live: null,
}));

export const tracedKey = (doc: SceneDocument, shot: TrailerShot, quality: Quality): string => `${shotKey(doc, shot)}:${quality}`;

export const trailerShots = (doc: SceneDocument): TrailerShot[] => (doc.shots ?? []).map(fromShot);

const current = () => useStudio.getState().snapshot!.document;

export function setShots(shots: Shot[], coalesce?: string): Promise<string | null> {
  return useStudio.getState().dispatch({ type: "SetShots", shots }, coalesce);
}

let controller: AbortController | null = null;

async function run(job: Job, work: (signal: AbortSignal) => Promise<void>): Promise<void> {
  if (useTrailer.getState().job) return;
  const own = new AbortController();
  controller = own;
  useTrailer.setState({ job, error: null, live: null });
  try {
    await work(own.signal);
  } catch (error) {
    if (!own.signal.aborted) useTrailer.setState({ error: error instanceof Error ? error.message : String(error) });
  } finally {
    if (controller === own) {
      controller = null;
      useTrailer.setState({ job: null, live: null });
    }
  }
}

export function cancelTrailerJob(): void {
  controller?.abort();
  controller = null;
  useTrailer.setState({ job: null, live: null });
}

const progress = (signal: AbortSignal, next: Partial<Job>) => {
  const { job } = useTrailer.getState();
  if (job && !signal.aborted) useTrailer.setState({ job: { ...job, ...next } });
};

/** Cut a shot list from the moments of play-test runs. */
export function buildShotList(): Promise<void> {
  return run({ kind: "find", label: "Playing the game", done: 0, total: 0, left: null }, async (signal) => {
    const doc = current();
    const moments = await findMoments(doc, (done, total) => progress(signal, { done, total }), signal);
    if (!moments.length) throw new Error("The runs had no moments to cut. Give game events a `moment` label.");
    progress(signal, { label: "Framing shots", done: 0, total: 0 });
    // Offer the picker more than it needs, so the cut has a range of kinds to choose from.
    const shots = await framed(doc, shotsFromMoments(pickMoments(moments, SHOTS_WANTED * 2)));
    if (signal.aborted) return;
    const refused = await setShots(shots.map(toShot));
    if (refused) throw new Error(refused);
    useTrailer.setState({ selected: 0 });
  });
}

/**
 * Change one shot now, then reframe its camera from the replay. Both land in one
 * undo step.
 */
export async function editShot(index: number, patch: Partial<TrailerShot>): Promise<void> {
  const shots = trailerShots(current());
  const shot = shots[index];
  if (!shot) return;
  const next = { ...shot, ...patch };
  const key = `trailer-shot-${index}`;
  await setShots(shots.map((s, i) => toShot(i === index ? next : s)), key);
  if (!next.source) return;
  const [reframed] = await framed(current(), [next]);
  const latest = trailerShots(current());
  // Skip it if the list moved on while the replay ran.
  if (latest[index] && toShot(latest[index]!).name === toShot(next).name && latest[index]!.duration === next.duration) {
    await setShots(latest.map((s, i) => toShot(i === index ? reframed! : s)), key);
  }
}

interface Totals {
  costs: number[];
  done: number;
  total: number;
}

/** Trace one shot into the cache, counting its pictures into `totals`. */
async function trace(doc: SceneDocument, shot: TrailerShot, index: number, quality: Quality, totals: Totals, signal: AbortSignal): Promise<string[]> {
  const key = tracedKey(doc, shot, quality);
  const held = useTrailer.getState().traced[key];
  if (held) return held;
  const images = await traceShot({
    doc,
    shot,
    quality,
    signal,
    onFrame: (_, image, ms) => {
      if (signal.aborted) return;
      totals.costs.push(ms);
      totals.done += 1;
      const left = secondsLeft(totals.costs, totals.total - totals.done, atOnce());
      progress(signal, { done: totals.done, total: totals.total, left });
      useTrailer.setState({ live: { shot: index, image } });
    },
  });
  useTrailer.setState({ traced: { ...useTrailer.getState().traced, [key]: images } });
  return images;
}

const pictures = (doc: SceneDocument, shot: TrailerShot, quality: Quality): number =>
  useTrailer.getState().traced[tracedKey(doc, shot, quality)] ? 0 : shotTimes(shot, traceSize(quality).fps).length;

export function traceSelected(index: number): Promise<void> {
  const { quality } = useTrailer.getState();
  const doc = current();
  const shot = trailerShots(doc)[index];
  if (!shot) return Promise.resolve();
  const total = shotTimes(shot, traceSize(quality).fps).length;
  return run({ kind: "shot", label: `Path tracing ${shot.label}`, done: 0, total, left: null }, async (signal) => {
    // Asked again for a shot already traced: trace it afresh.
    const { [tracedKey(doc, shot, quality)]: _old, ...rest } = useTrailer.getState().traced;
    useTrailer.setState({ traced: rest });
    await trace(doc, shot, index, quality, { costs: [], done: 0, total }, signal);
  });
}

export function renderTrailer(): Promise<void> {
  const { quality, titles } = useTrailer.getState();
  const doc = current();
  const shots = trailerShots(doc);
  if (!shots.length) return Promise.resolve();
  const total = shots.reduce((sum, shot) => sum + pictures(doc, shot, quality), 0);
  return run({ kind: "trailer", label: "Path tracing", done: 0, total, left: null }, async (signal) => {
    const totals: Totals = { costs: [], done: 0, total };
    const cuts = [];
    for (const [index, shot] of shots.entries()) {
      progress(signal, { label: `Shot ${index + 1} of ${shots.length}: ${shot.label}` });
      useTrailer.setState({ selected: index });
      cuts.push({ title: shot.label, images: await trace(doc, shot, index, quality, totals, signal) });
    }
    const size = traceSize(quality);
    const frames = sequence(cuts, size.fps, titles ? titleCard(size) : null);
    const seconds = frames.length / size.fps;
    progress(signal, { label: `Saving ${duration(seconds)} of video`, done: 0, total: frames.length, left: null });
    const name = `${doc.name || "game"} trailer`.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const message = await saveTrailer(doc, name, frames, size, size.fps, (done) => progress(signal, { done }), signal);
    useStudio.getState().notify(message);
  });
}

export const qualityNote = (quality: Quality): string => {
  const { width, height, fps } = traceSize(quality);
  return width === QUALITY[quality].width ? QUALITY[quality].note : `${width} × ${height}, ${fps} fps`;
};

useStudio.subscribe((next, previous) => {
  if (next.snapshot?.document.id !== previous.snapshot?.document.id) {
    cancelTrailerJob();
    useTrailer.setState({ selected: 0, traced: {}, error: null });
  }
});
