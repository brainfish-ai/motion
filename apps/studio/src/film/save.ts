// Writes traced pictures out as one video, through the same exporter as the editor.

import type { SceneDocument } from "../engine/types";
import { transport } from "../transport";
import { exportVideo } from "../viewport3d/export";
import type { FrameSize } from "../viewport3d/frames";
import { loadAsset } from "../viewport3d/load";

export const TITLE_SECONDS = 0.75;

export interface Cut {
  title: string;
  images: string[];
}

/** The pictures of the trailer in order, with a card before each shot when asked. */
export function sequence(cuts: Cut[], fps: number, card: ((title: string) => string) | null): string[] {
  return cuts.flatMap(({ title, images }) =>
    card ? [...new Array<string>(Math.round(TITLE_SECONDS * fps)).fill(card(title)), ...images] : images,
  );
}

export function titleCard({ width, height }: FrameSize): (title: string) => string {
  return (title) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    const style = getComputedStyle(document.documentElement);
    ctx.fillStyle = style.getPropertyValue("--bg-well").trim() || "#0e0f12";
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = style.getPropertyValue("--ink-1").trim() || "#f4f4f5";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const family = style.getPropertyValue("--font-sans").trim() || "system-ui, sans-serif";
    ctx.font = `600 ${Math.round(height / 12)}px ${family}`;
    ctx.fillText(title, width / 2, height / 2, width * 0.86);
    return canvas.toDataURL("image/png");
  };
}

export function saveTrailer(
  doc: SceneDocument,
  name: string,
  pictures: string[],
  size: FrameSize,
  fps: number,
  onProgress: (done: number, total: number) => void,
  signal: AbortSignal,
): Promise<string> {
  const film: SceneDocument = { ...doc, timeline: { fps, frames: pictures.length, markers: [], tracks: [] } };
  return exportVideo(
    film,
    name,
    { width: size.width, height: size.height, fps, format: transport.canExportMp4 ? "mp4" : "webm" },
    transport,
    loadAsset,
    onProgress,
    signal,
    async () => ({
      render: async (frame) => pictures[Math.round(frame)]!,
      missing: [],
      errors: [],
      adapter: "path tracer",
      dispose() {},
    }),
  );
}
