/** Scripted runs used for gameplay captures (see e2e/capture.ts). */
import type { Step } from "./autopilot";

export const ROUTES: Record<string, Step[]> = {
  m1: [
    { wait: 20 },
    { walk: [200.2, 206.5] },
    { enter: true },
    { wait: 15 },
    { drive: [[195.2, 196], [190, 188.8], [160, 188.8], [147.2, 182], [147.2, 152], [154, 147.2], [228, 147.2], [236.8, 156], [236.8, 228], [228, 236.8], [170, 236.8]], speed: 32 },
    { exit: true },
    { walk: [170, 246], run: true },
    { wait: 60 },
  ],
};
