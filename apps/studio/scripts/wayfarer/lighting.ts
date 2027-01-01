// The sun is one key light that moves with each act; every act adds its own fill and accents,
// lit only for its six seconds.

import type { Keyframe, SceneObject, Vec3 } from "../../src/engine/types.ts";
import { key, type Kit, object, track } from "../storybook/kit.ts";
import { type Act, ACT_FRAMES, type Lamp } from "./acts/act.ts";

export const KEY_LIGHT = "softbox_key";

const holds = (acts: Act[], value: (act: Act) => number): Keyframe[] => acts.map((act, i) => key(i * ACT_FRAMES, value(act), "hold"));

function light(k: Kit, id: string, name: string, at: Vec3, props: NonNullable<SceneObject["light"]>) {
  object(k, id, "light", { at, name }, { light: props });
}

/** On for its own act and dark for the rest. */
function cue(k: Kit, lamp: Lamp, act: number, acts: number) {
  const { id, name, at, kind, kelvin, color, target = [0, 0, 0] as Vec3, angle } = lamp;
  light(k, id, name, at, {
    kind,
    kelvin,
    intensity: act === 0 ? lamp.intensity : 0,
    target,
    ...(color && { color }),
    ...(angle && { angle }),
  });
  const keys = Array.from({ length: acts }, (_, i) => key(i * ACT_FRAMES, i === act ? lamp.intensity : 0, "hold"));
  track(k, id, "intensity", keys);
}

export function addLights(k: Kit, acts: Act[]): void {
  const sun = acts[0].key;
  light(k, KEY_LIGHT, "Sun_Key", sun.at, { kind: "directional", intensity: sun.intensity, kelvin: sun.kelvin, target: [0, 0, 0] });
  (["x", "y", "z"] as const).forEach((axis, i) => track(k, KEY_LIGHT, `pos.${axis}`, holds(acts, (act) => act.key.at[i])));
  track(k, KEY_LIGHT, "intensity", holds(acts, (act) => act.key.intensity));
  track(k, KEY_LIGHT, "light.kelvin", holds(acts, (act) => act.key.kelvin));
  acts.forEach((act, i) => act.lamps.forEach((lamp) => cue(k, lamp, i, acts.length)));
}
