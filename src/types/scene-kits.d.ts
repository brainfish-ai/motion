// The kit sources don't pass this project's unused-variable checks, so TypeScript reads this
// declaration instead (see `paths` in tsconfig.json). Bundlers still load the real module.
import type { Poly } from "@motion-sdk/scene/model";

export interface CycloramaOptions {
  width?: number;
  front?: number;
  back?: number;
  height?: number;
  radius?: number;
  segments?: number;
  thickness?: number;
}

export function cyclorama(o?: CycloramaOptions): Poly;
