// Still and video export: every frame is rendered exactly, then written as MP4 frames or
// recorded to WebM from a canvas at the timeline's own pace.

import type { SceneDocument } from "../engine/types";
import type { Transport } from "../transport/types";
import { createFrameSource, type FrameSize, type FrameSource } from "./frames";
import type { AssetLoader } from "./textures";

export const RESOLUTIONS: (FrameSize & { label: string })[] = [
  { label: "1280 × 720", width: 1280, height: 720 },
  { label: "1920 × 1080", width: 1920, height: 1080 },
];

/** Opens whatever draws the frames of one export, named by `job`. */
export type OpenFrames = (doc: SceneDocument, load: AssetLoader, size: FrameSize, job: string) => Promise<FrameSource>;

export interface VideoOptions extends FrameSize {
  fps: number;
  format: "webm" | "mp4";
  audioPath?: string | null;
  fadeOutSec?: number;
  beatMarkers?: number[];
}

/** Parses comma- or space-separated beat timestamps (seconds) into sorted finite values. */
export function parseBeatMarkers(raw: string): number[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const values = trimmed
    .split(/[\s,;]+/)
    .map((part) => Number(part))
    .filter((n) => Number.isFinite(n) && n >= 0);
  return [...new Set(values)].sort((a, b) => a - b);
}

/** Converts beat timestamps in seconds into timeline frame indices. */
export function beatMarkersToFrames(beats: number[], fps: number): number[] {
  return beats.map((t) => Math.round(t * fps));
}

/** The timeline frame shown by each exported frame; rates may differ. */
export function exportFrames(doc: SceneDocument, fps: number): number[] {
  const { frames, fps: timelineFps } = doc.timeline;
  const count = Math.max(1, Math.round((frames * fps) / timelineFps));
  return Array.from({ length: count }, (_, i) => (i * timelineFps) / fps);
}

export function videoMimeType(supported: (type: string) => boolean): string | null {
  return (
    ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"].find(supported) ?? null
  );
}

function check(source: { missing: string[]; errors: string[] }) {
  if (source.missing.length) throw new Error(`Missing images: ${source.missing.join(", ")}`);
  if (source.errors.length) throw new Error(`The renderer failed: ${source.errors[0]}`);
}

const jobId = () => `export-${Date.now().toString(36)}`;

export async function renderStill(
  doc: SceneDocument,
  frame: number,
  size: FrameSize,
  load: AssetLoader,
  open: OpenFrames = createFrameSource,
): Promise<string> {
  const source = await open(doc, load, size, jobId());
  try {
    const image = await source.render(frame);
    check(source);
    return image;
  } finally {
    source.dispose();
  }
}

/** Plays rendered frames into a recorder in real time, so the video's timing is exact. */
async function record(frames: Blob[], size: FrameSize, fps: number, signal: AbortSignal): Promise<Blob> {
  const type = videoMimeType((t) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error("This system cannot record video");
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d")!;
  const stream = canvas.captureStream(0);
  const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 16_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => event.data.size && chunks.push(event.data);
  const stopped = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));
  const images = await Promise.all(frames.map((f) => createImageBitmap(f)));
  ctx.drawImage(images[0], 0, 0);
  recorder.start();
  const started = performance.now();
  for (let i = 0; i < images.length && !signal.aborted; i++) {
    ctx.drawImage(images[i], 0, 0);
    track.requestFrame();
    const wait = started + ((i + 1) * 1000) / fps - performance.now();
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, wait)));
  }
  recorder.stop();
  await stopped;
  images.forEach((i) => i.close());
  track.stop();
  return new Blob(chunks, { type: type.split(";")[0] });
}

export async function exportVideo(
  doc: SceneDocument,
  name: string,
  options: VideoOptions,
  transport: Transport,
  load: AssetLoader,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
  open: OpenFrames = createFrameSource,
): Promise<string> {
  const timeline = exportFrames(doc, options.fps);
  const job = jobId();
  const source = await open(doc, load, options, job);
  const recorded: Blob[] = [];
  try {
    for (let i = 0; i < timeline.length; i++) {
      if (signal.aborted) throw new Error("Export cancelled");
      const image = await source.render(timeline[i]);
      check(source);
      if (options.format === "mp4") await transport.exportVideoFrame(job, i, image);
      else recorded.push(await (await fetch(image)).blob());
      onProgress(i + 1, timeline.length);
    }
  } finally {
    source.dispose();
  }
  if (signal.aborted) throw new Error("Export cancelled");
  if (options.format === "mp4") {
    return transport.exportVideo(job, options.fps, "mp4", name, null, {
      audioPath: options.audioPath,
      fadeOutSec: options.fadeOutSec,
      beatMarkers: options.beatMarkers,
    });
  }
  const video = await record(recorded, options, options.fps, signal);
  if (signal.aborted) throw new Error("Export cancelled");
  return transport.exportVideo(job, options.fps, "webm", name, video);
}
