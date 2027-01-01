// The page the headless recorder drives (`?harness=render`): the same renderer the app uses,
// without the app around it.

import type { SceneDocument } from "../engine/types";
import { createFrameSource, type FrameSource } from "./frames";

export interface HarnessOptions {
  document: SceneDocument;
  /** Project asset path to data URL. */
  assets: Record<string, string>;
  width: number;
  height: number;
}

export interface Harness {
  open(options: HarnessOptions): Promise<{ adapter: string; missing: string[] }>;
  frame(index: number): Promise<string>;
  errors(): string[];
  close(): void;
}

declare global {
  interface Window {
    motionHarness?: Harness;
  }
}

export function installHarness() {
  let source: FrameSource | null = null;
  window.motionHarness = {
    async open({ document, assets, width, height }) {
      source?.dispose();
      source = await createFrameSource(document, async (path) => assets[path] ?? null, { width, height });
      return { adapter: source.adapter, missing: source.missing };
    },
    async frame(index) {
      if (!source) throw new Error("open a project first");
      return source.render(index);
    },
    errors: () => source?.errors ?? [],
    close() {
      source?.dispose();
      source = null;
    },
  };
}
