// Path traces one picture on the CPU, off the main thread.

import { renderPathTraced } from "@motion-sdk/core/path-trace";
import { denoise, halve, paintSky } from "./picture";
import type { TraceJob, TraceResult } from "./pool";

async function trace({ beauty, guide, lens, sky, settings }: TraceJob): Promise<Uint8Array> {
  const scale = settings.supersample;
  const width = settings.width * scale;
  const height = settings.height * scale;
  const flat = await renderPathTraced(guide, { width, height, samples: 1, bounces: 1 });
  const lit = await renderPathTraced(beauty, { width, height, samples: settings.samples, bounces: settings.bounces });
  const image = denoise(lit.data, flat.data, width, height, settings.denoisePasses);
  paintSky(image, flat.data, width, height, lens, sky);
  return scale === 2 ? halve(image, width, height) : image;
}

self.onmessage = ({ data }: MessageEvent<TraceJob>) => {
  const started = performance.now();
  const post = (message: TraceResult, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(message, transfer);
  trace(data).then(
    (pixels) => post({ pixels, ms: performance.now() - started }, [pixels.buffer as ArrayBuffer]),
    (error: unknown) => post({ error: error instanceof Error ? error.message : String(error) }),
  );
};
