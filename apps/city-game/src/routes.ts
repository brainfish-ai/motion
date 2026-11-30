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
  m2: [
    { wait: 20 },
    { walk: [195.2, 222] },
    { hijack: true },
    { wait: 10 },
    { drive: [[195.2, 150], [190, 140.8], [160, 140.8], [147.2, 132], [147.2, 100], [154, 99.2], [228, 99.2], [236.8, 110], [236.8, 200]], speed: 24, reach: 7 },
    { wait: 60 },
  ],
  m3: [
    { heat: 2.2 },
    { wait: 10 },
    { walk: [200.2, 206.5] },
    { enter: true },
    { wait: 70 },
    { drive: [[195.2, 196], [190, 188.8], [160, 188.8], [147.2, 182], [147.2, 152], [154, 147.2], [200, 147.2]], speed: 30 },
    { stop: 600 },
  ],
  m4: [
    { wait: 20 },
    { walk: [201.6, 221.2], run: true },
    { job: true, speed: 30 },
    { wait: 120 },
  ],
};
