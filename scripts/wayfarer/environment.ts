// Sky and haze for each act, as cues on the timeline.

import type { Environment } from "../../src/engine/types.ts";
import { type Act, ACT_FRAMES } from "./acts/act.ts";

export function environment(acts: Act[]): Environment {
  const [first] = acts;
  return {
    intensity: 1,
    rotation: 0,
    cyclorama_color: first.sky.horizon,
    sky: first.sky,
    haze: first.haze,
    ...(first.puffs?.length && { puffs: first.puffs }),
    ...(first.underwater && { underwater: first.underwater }),
    cues: acts.map((act, i) => ({
      frame: i * ACT_FRAMES,
      sky: act.sky,
      haze: act.haze,
      puffs: act.puffs ?? [],
      underwater: act.underwater ?? { enabled: false, water_y: 0 },
    })),
  };
}
