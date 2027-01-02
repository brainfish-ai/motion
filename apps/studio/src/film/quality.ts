export type Quality = "draft" | "final";

export interface TraceSettings {
  width: number;
  height: number;
  fps: number;
  /** Traced at this many times the size each way, then averaged down. */
  supersample: number;
  samples: number;
  bounces: number;
  denoisePasses: number;
}

export const QUALITY: Record<Quality, TraceSettings & { label: string; note: string }> = {
  draft: { label: "Draft", note: "480 × 270, 12 fps", width: 480, height: 270, fps: 12, supersample: 2, samples: 2, bounces: 2, denoisePasses: 4 },
  final: { label: "Final", note: "640 × 360, 24 fps", width: 640, height: 360, fps: 24, supersample: 2, samples: 6, bounces: 4, denoisePasses: 3 },
};

/** Seconds of work left, from what each picture has cost so far and how many are traced at once. */
export function secondsLeft(costs: number[], remaining: number, atOnce: number): number | null {
  if (!costs.length) return null;
  const mean = costs.reduce((a, b) => a + b, 0) / costs.length;
  return (mean * Math.ceil(remaining / Math.max(1, atOnce))) / 1000;
}

export function duration(seconds: number): string {
  if (seconds < 90) return `${Math.max(1, Math.round(seconds))} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 90 ? `${minutes} min` : `${(minutes / 60).toFixed(1)} h`;
}
