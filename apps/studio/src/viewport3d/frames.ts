// Renders exact frames of a scene off screen, for export, review and the headless recorder.

import type { SceneDocument } from "../engine/types";
import { compileScene } from "./compile";
import { SceneRenderer } from "./renderer";
import { prepareTextures, type AssetLoader } from "./textures";
import { evaluate } from "./timeline";

export interface FrameSize {
  width: number;
  height: number;
}

export interface FrameSource {
  /** A PNG data URL of the timeline at `frame`, which may be fractional. */
  render(frame: number): Promise<string>;
  /** Bound assets that could not be read. */
  missing: string[];
  /** Messages the engine reported. */
  errors: string[];
  adapter: string;
  dispose(): void;
}

export async function createFrameSource(doc: SceneDocument, load: AssetLoader, size: FrameSize): Promise<FrameSource> {
  const library = await prepareTextures(doc, load);
  const aspect = size.width / size.height;
  const compile = (frame: number) =>
    compileScene(evaluate(doc, frame), { aspect, outputAspect: aspect, quality: "final", library });

  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  host.style.cssText = `position:fixed;left:-100000px;top:0;width:${size.width}px;height:${size.height}px;`;
  const canvas = document.createElement("canvas");
  canvas.style.cssText = `display:block;width:${size.width}px;height:${size.height}px;`;
  host.append(canvas);
  document.body.append(host);

  const errors: string[] = [];
  let renderer: SceneRenderer;
  try {
    renderer = await SceneRenderer.create(canvas, compile(0), {
      maxPixelRatio: 1,
      onError: (message) => errors.push(message),
    });
  } catch (error) {
    host.remove();
    throw error;
  }
  await renderer.settled();
  return {
    async render(frame) {
      renderer.update(compile(frame));
      renderer.seek(frame / Math.max(1, doc.timeline.fps || 24));
      return renderer.capture();
    },
    missing: library.missing,
    errors,
    adapter: renderer.adapter,
    dispose() {
      renderer.destroy();
      host.remove();
    },
  };
}
