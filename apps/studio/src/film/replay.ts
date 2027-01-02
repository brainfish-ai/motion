// Replays behind the shots. A run is seeded and stepped at a fixed rate, so one
// replay per window serves the preview, the camera and every render.

import type { Moment, ReplayFrame } from "@motion-sdk/game";
import type { SceneDocument } from "../engine/types";
import { replayShots } from "../play/agent";
import type { GameProject } from "../play/protocol";
import { gameProject } from "../play/runtime";
import { usePlay } from "../play/store";
import type { MomentsReply, MomentsRequest } from "./moments.worker";
import { cameraMove } from "./moves";
import { MAX_SECONDS, shotTimes, shotWindow, type TrailerShot } from "./shots";

/** The rate replays are kept at; coarser renders take every other picture. */
export const REPLAY_FPS = 24;

const cache = new Map<string, Promise<ReplayFrame[]>>();

function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(36);
}

/** Changes whenever the same shot would replay differently or be drawn differently. */
export function shotKey(doc: SceneDocument, shot: TrailerShot): string {
  const { shots: _shots, timeline: _timeline, ...scene } = doc;
  return fingerprint(JSON.stringify([scene, usePlay.getState().options, shot.source, shot.duration, shot.preset]));
}

const replayKey = (project: GameProject, shot: TrailerShot) =>
  fingerprint(JSON.stringify([project, usePlay.getState().options, shot.source]));

/** A run is replayed from its start, so each moment is replayed once at the longest length and cut down from there. */
const longest = (shot: TrailerShot): TrailerShot => ({ ...shot, duration: MAX_SECONDS });

/** The part of a longest window that `shot` shows. */
export function cut(shot: TrailerShot, frames: ReplayFrame[]): ReplayFrame[] {
  const from = Math.round((shotWindow(shot).start - shotWindow(longest(shot)).start) * REPLAY_FPS);
  return frames.slice(from, from + shotTimes(shot, REPLAY_FPS).length);
}

/** The shots' replay windows at `REPLAY_FPS`, replaying only the moments not seen before. */
export async function replays(doc: SceneDocument, shots: TrailerShot[]): Promise<ReplayFrame[][]> {
  const project = gameProject(doc);
  const keys = shots.map((shot) => replayKey(project, shot));
  const wanted = new Map(shots.flatMap((shot, i) => (shot.source && !cache.has(keys[i]!) ? [[keys[i]!, longest(shot)] as const] : [])));
  if (wanted.size) {
    const asked = replayShots(
      project,
      [...wanted.values()].map((shot) => ({ skill: shot.source!.skill, seed: shot.source!.seed, times: shotTimes(shot, REPLAY_FPS) })),
    );
    [...wanted.keys()].forEach((key, n) => {
      const frames = asked.then((all) => all[n]!);
      frames.catch(() => cache.delete(key));
      cache.set(key, frames);
    });
  }
  return Promise.all(shots.map(async (shot, i) => (shot.source ? cut(shot, await cache.get(keys[i]!)!) : [])));
}

/** The shots with `camera` and `to` framed from their replays, as the document keeps them. */
export async function framed(doc: SceneDocument, shots: TrailerShot[]): Promise<TrailerShot[]> {
  const all = await replays(doc, shots);
  return shots.map((shot, i) => {
    const frames = all[i]!;
    if (!shot.source || !frames.length) return shot;
    const move = cameraMove(shot.preset, doc, frames);
    const round = (v: number) => Math.round(v * 1000) / 1000;
    const pose = (p: typeof move.from) => ({
      position: p.position.map(round) as [number, number, number],
      target: p.target.map(round) as [number, number, number],
      fov: round(p.fov),
    });
    return { ...shot, camera: pose(move.from), to: pose(move.to), easing: "ease_in_out" };
  });
}

/** The moments of the last play-test, or of a few quick runs when there has been none. */
export function findMoments(doc: SceneDocument, onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<Moment[]> {
  const tested = usePlay.getState().playtest.result?.before.moments;
  if (tested?.length) return Promise.resolve(tested);
  const worker = new Worker(new URL("./moments.worker.ts", import.meta.url), { type: "module", name: "moments" });
  return new Promise<Moment[]>((resolve, reject) => {
    const done = () => worker.terminate();
    signal.addEventListener("abort", () => (done(), reject(new Error("Cancelled"))), { once: true });
    worker.onerror = (event) => (done(), reject(new Error(event.message || "The game worker failed to start.")));
    worker.onmessage = ({ data }: MessageEvent<MomentsReply>) => {
      if ("error" in data) return done(), reject(new Error(data.error));
      if ("moments" in data) return done(), resolve(data.moments);
      onProgress(data.done, data.total);
    };
    const request: MomentsRequest = { project: gameProject(doc), options: usePlay.getState().options };
    worker.postMessage(request);
  });
}
