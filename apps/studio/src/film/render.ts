// Path traces a shot picture by picture. The desktop app traces on its own core;
// the web preview uses the CPU tracer in a few workers.

import type { CameraPose, ReplayFrame } from "@motion-sdk/game";
import type { SceneDocument } from "../engine/types";
import { transport } from "../transport";
import { activeCamera, verticalFov } from "../viewport3d/camera";
import { emptyLibrary } from "../viewport3d/compile";
import { defaultFilmSettings, FILM_PRESETS, filmScene } from "../viewport3d/film";
import { loadAsset } from "../viewport3d/load";
import { prepareTextures } from "../viewport3d/textures";
import { ease, evaluate } from "../viewport3d/timeline";
import { sampleShot } from "./moves";
import { TracePool, traceWorkers } from "./pool";
import { QUALITY, type Quality, type TraceSettings } from "./quality";
import { REPLAY_FPS, replays } from "./replay";
import { shotTimes, type TrailerShot } from "./shots";
import { stageScene, type CompiledScene } from "./stage";
import { trackedDocument } from "./tracks";

const ASPECT = 16 / 9;

/** The shot as an animated document at `fps`, which is what every picture of it is drawn from. */
export async function shotDocument(doc: SceneDocument, shot: TrailerShot, fps: number): Promise<SceneDocument> {
  if (!shot.source) return authored(doc, shot, fps);
  const [full] = await replays(doc, [shot]);
  const step = Math.max(1, Math.round(REPLAY_FPS / fps));
  const { frames, cameras } = sampleShot(shot.preset, doc, full!, shotTimes(shot, fps).length, step);
  return trackedDocument(doc, frames, cameras, fps, ASPECT);
}

/** A shot with no replay behind it holds the scene still and makes its own camera move. */
function authored(doc: SceneDocument, shot: TrailerShot, fps: number): SceneDocument {
  const camera = activeCamera(doc);
  const own: CameraPose = {
    position: camera?.transform.position ?? [0, 2, 10],
    target: camera?.camera?.target ?? [0, 0, 0],
    fov: verticalFov(camera?.camera?.focal_mm ?? 35, ASPECT),
  };
  const pose = (p: TrailerShot["camera"], or: CameraPose): CameraPose => ({
    position: p?.position ?? or.position,
    target: p?.target ?? or.target,
    fov: p?.fov ?? or.fov,
  });
  const from = pose(shot.camera, own);
  const to = pose(shot.to, from);
  const count = shotTimes(shot, fps).length;
  const blend = (a: number, b: number, t: number) => a + (b - a) * t;
  const cameras = Array.from({ length: count }, (_, i): CameraPose => {
    const t = ease("ease_in_out", count > 1 ? i / (count - 1) : 0);
    return {
      position: from.position.map((v, k) => blend(v, to.position[k]!, t)) as CameraPose["position"],
      target: from.target.map((v, k) => blend(v, to.target[k]!, t)) as CameraPose["target"],
      fov: blend(from.fov, to.fov, t),
    };
  });
  const still = cameras.map((camera, i): ReplayFrame => ({ time: i / fps, pose: new Float32Array(0), ids: [], camera }));
  return trackedDocument(doc, still, cameras, fps, ASPECT);
}

export const traceSize = (quality: Quality): TraceSettings => {
  const settings = QUALITY[quality];
  // The desktop tracer is fast enough for a sharper final picture.
  return transport.film && quality === "final" ? { ...settings, width: 1280, height: 720 } : settings;
};

/** How many pictures are in flight at once. */
export const atOnce = (): number => (transport.film ? 1 : traceWorkers());

function toDataUrl(pixels: Uint8Array, width: number, height: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  return canvas.toDataURL("image/png");
}

export interface TraceShot {
  doc: SceneDocument;
  shot: TrailerShot;
  quality: Quality;
  signal: AbortSignal;
  /** Each finished picture, in whatever order they land, with what it cost in milliseconds. */
  onFrame: (index: number, image: string, ms: number, count: number) => void;
}

export async function traceShot({ doc, shot, quality, signal, onFrame }: TraceShot): Promise<string[]> {
  const settings = traceSize(quality);
  const animated = await shotDocument(doc, shot, settings.fps);
  const count = animated.timeline.frames;
  const cancelled = () => new Error("Cancelled");
  if (signal.aborted) throw cancelled();
  const images: string[] = new Array(count);
  const film = transport.film;

  if (film) {
    const library = await prepareTextures(animated, loadAsset);
    const job = `trailer-${Date.now().toString(36)}`;
    const stop = () => void film.cancel(job);
    signal.addEventListener("abort", stop, { once: true });
    const { samples, bounces } = FILM_PRESETS[quality === "draft" ? 0 : 1]!;
    try {
      for (let i = 0; i < count; i++) {
        if (signal.aborted) throw cancelled();
        const started = performance.now();
        const { scene, exposure } = filmScene(animated, i, ASPECT, library);
        const filmSettings = { ...defaultFilmSettings(animated), samples, bounces, exposure };
        const { image } = await film.render(
          { job, scene: JSON.stringify(scene), time: i / settings.fps, width: settings.width, height: settings.height, settings: filmSettings },
          () => {},
        );
        images[i] = image;
        onFrame(i, image, performance.now() - started, count);
      }
    } finally {
      signal.removeEventListener("abort", stop);
    }
    return images;
  }

  const pool = new TracePool();
  const stop = () => pool.dispose();
  signal.addEventListener("abort", stop, { once: true });
  try {
    await Promise.all(
      Array.from({ length: count }, async (_, i) => {
        const { pixels, ms } = await pool.trace(() => {
          const posed = evaluate(animated, i);
          const { scene, exposure } = filmScene(animated, i, ASPECT, emptyLibrary());
          const stage = stageScene(scene as unknown as CompiledScene, posed, exposure);
          const { position, target, fov } = stage.beauty.camera;
          return {
            beauty: JSON.stringify(stage.beauty),
            guide: JSON.stringify(stage.guide),
            lens: { position, target, fov: fov ?? 40 },
            sky: stage.sky,
            settings,
          };
        });
        images[i] = toDataUrl(pixels, settings.width, settings.height);
        onFrame(i, images[i]!, ms, count);
      }),
    );
  } catch (error) {
    throw signal.aborted ? cancelled() : error;
  } finally {
    signal.removeEventListener("abort", stop);
    pool.dispose();
  }
  return images;
}
