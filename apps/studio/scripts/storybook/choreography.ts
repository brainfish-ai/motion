// The one continuous shot: ink draws on, layers hinge up, drawings become stone at dusk,
// and the camera glides through the gate before craning back out over the book.

import { DROP_PHASES, DROP_TIERS, FIREFLY_SWARMS, STAR_GROUPS } from "./ambience.ts";
import type { Drawing } from "./ink.ts";
import { ACTS, FRAMES, LAYERS, type LayerName, MOON, POSTS } from "./layout.ts";
import { fade, type Kit, key, seeded, track } from "./kit.ts";
import type { Keyframe } from "../../src/engine/types.ts";

/** `[frame, targetX, targetY, targetZ, distance, elevation°, azimuth°, focal mm]` */
export const CAMERA_PATH: number[][] = [
  [0, 0, 0, 0.14, 29, 85, 0, 85],
  [140, 0, 0, 0.08, 26.5, 83, 0, 85],
  [205, 0, 0.3, 0.0, 19, 55, 0, 70],
  [300, 0, 0.9, -0.5, 10.6, 18, 0, 46],
  [420, 0, 1.0, -0.85, 6.2, 6, 0, 35],
  [505, 0, 1.06, -1.05, 3.7, 1, 0, 30],
  [545, 0, 1.1, -1.15, 2.35, -0.5, 0, 28],
  [578, 0, 1.05, -0.95, 4.0, 5, 3, 29],
  [616, 0, 1.0, -0.75, 5.3, 23, 22, 31],
  [668, 0, 0.85, -0.45, 7.1, 25, 33, 36],
  [719, 0, 0.42, 0.18, 12.4, 31, 19, 40],
];

/** Monotone cubic interpolation, so the camera eases through each mark without overshooting. */
export function easeThrough(points: [number, number][]): (x: number) => number {
  const n = points.length;
  const d = points.slice(1).map(([x, y], i) => (y - points[i][1]) / (x - points[i][0]));
  const m = points.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return (x) => {
    if (x <= points[0][0]) return points[0][1];
    if (x >= points[n - 1][0]) return points[n - 1][1];
    const i = points.findIndex(([px]) => px > x) - 1;
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const h = x1 - x0;
    const t = (x - x0) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m[i + 1];
  };
}

export function cameraAt(frame: number) {
  const [tx, ty, tz, distance, elevation, azimuth, focal] = [1, 2, 3, 4, 5, 6, 7].map((c) => easeThrough(CAMERA_PATH.map((row) => [row[0], row[c]]))(frame));
  const el = (elevation * Math.PI) / 180;
  const az = (azimuth * Math.PI) / 180;
  const position: [number, number, number] = [
    tx + distance * Math.cos(el) * Math.sin(az),
    ty + distance * Math.sin(el),
    tz + distance * Math.cos(el) * Math.cos(az),
  ];
  return { position, target: [tx, ty, tz] as [number, number, number], focal };
}

function camera(k: Kit) {
  const step = 4;
  const frames = [...Array.from({ length: Math.ceil(FRAMES / step) }, (_, i) => i * step), FRAMES - 1];
  const poses = frames.map(cameraAt);
  const axes = ["x", "y", "z"] as const;
  axes.forEach((axis, i) => {
    track(k, "story_camera", `pos.${axis}`, frames.map((f, j) => key(f, poses[j].position[i], "linear")));
    track(k, "story_camera", `cam.target.${axis}`, frames.map((f, j) => key(f, poses[j].target[i], "linear")));
  });
  track(k, "story_camera", "cam.focal_mm", frames.map((f, j) => key(f, poses[j].focal, "linear")));
  track(k, "story_camera", "cam.aperture", [key(0, 16), key(290, 16, "linear"), key(360, 4.2), key(FRAMES - 1, 4.8)]);
}

const LAYER_DRAWING: Record<LayerName, string> = { far: "ink_far", back: "ink_back", mid: "ink_mid", front: "ink_front" };
const LAYER_STONE: Record<LayerName, string> = { far: "court_far", back: "court_back", mid: "court_mid", front: "court_front" };

/** Holds `id` out of sight until `frame`. */
const appear = (frame: number): Keyframe[] => [key(0, -40, "hold"), key(frame, 0)];

/** The frame at which the stone turns opaque. An opaque stone hides its drawing, so the two must cross-fade before it. */
const solid = ([start, end]: readonly [number, number]) => Math.round(start + (end - start) * 0.6);

function becomeStone(k: Kit, id: string, [start, end]: readonly [number, number]) {
  track(k, id, "pos.y", appear(start));
  track(k, id, "scale.z", [key(start, 0.03), key(end, 1)]);
  track(k, id, "opacity", fade(start, solid([start, end])));
}

function popUps(k: Kit) {
  for (const name of Object.keys(LAYERS) as LayerName[]) {
    const layer = LAYERS[name];
    const hinge = `pop_${name}`;
    const [up, stood] = layer.rise;
    const [turn] = layer.turn;
    const gone = solid(layer.turn);
    track(k, hinge, "rot.x", [key(up, -90), key(stood - 14, 5, "ease_in_out"), key(stood, 0)]);
    track(k, hinge, "pos.z", [key(up, layer.flatZ), key(stood, layer.standZ)]);
    track(k, hinge, "scale", [key(up, layer.flatScale), key(stood, 1)]);
    track(k, hinge, "pos.y", [key(up, layer.lift), key(stood, 0.02), key(gone - 1, 0.02, "hold"), key(gone, -40)]);
    // Translucent from the frame the stone appears, so the engine never reorders the two mid-fade.
    track(k, LAYER_DRAWING[name], "opacity", [key(turn - 1, 1), key(turn, 0.995), key(gone - 1, 0)]);
    becomeStone(k, LAYER_STONE[name], layer.turn);
  }
  // The floor stays opaque and rises out of the page: a translucent floor paints over whatever stands on it.
  const [floor, laid] = LAYERS.mid.turn;
  track(k, "court_ground", "pos.y", [key(0, -40, "hold"), key(floor, -0.1, "ease_in_out"), key(laid, 0)]);

  const moonRise: [number, number] = [168, 240];
  track(k, "pop_moon", "rot.x", fade(...moonRise, -90, 0));
  track(k, "pop_moon", "pos.x", fade(...moonRise, 2.75, MOON.x));
  track(k, "pop_moon", "pos.y", [key(moonRise[0], 0.01), key(moonRise[1], MOON.y), key(371, MOON.y, "hold"), key(372, -40)]);
  track(k, "pop_moon", "pos.z", fade(...moonRise, -1.9, MOON.z));
  track(k, "pop_moon", "scale", fade(...moonRise, 0.7, 1));
  track(k, "ink_moon", "opacity", fade(324, 371, 1, 0));
  track(k, "moon", "opacity", fade(318, 372));
}

/** `inked` is how much of each stroke is already on the page at the first frame. */
function drawOn(k: Kit, id: string, drawing: Drawing, start: number, length: number, inked = 0) {
  const count = drawing.strokes.length;
  drawing.strokes.forEach((part, i) => {
    const from = start + (i / count) * length * 0.55;
    track(k, `${id}#${part}`, "trim_end", [key(from, inked), key(from + length * 0.45, 1)]);
  });
  if (inked) return;
  const has = (group: string) => drawing.src.includes(`<g id="${group}">`);
  if (has("paper")) track(k, `${id}#paper`, "opacity", fade(start + length * 0.25, start + length * 0.6));
  if (has("wash")) track(k, `${id}#wash`, "opacity", fade(start + length * 0.45, start + length));
  if (has("detail")) track(k, `${id}#detail`, "opacity", fade(start + length * 0.55, start + length * 1.1));
}

export interface Drawings {
  spread: Drawing;
  front: Drawing;
  mid: Drawing;
  back: Drawing;
  far: Drawing;
  moon: Drawing;
}

function ink(k: Kit, drawings: Drawings) {
  drawOn(k, "spread_art", drawings.spread, 0, 96, 0.4);
  drawOn(k, "ink_front", drawings.front, 8, 104);
  drawOn(k, "ink_mid", drawings.mid, 18, 104);
  drawOn(k, "ink_back", drawings.back, 28, 104);
  drawOn(k, "ink_far", drawings.far, 36, 96);
  drawOn(k, "ink_moon", drawings.moon, 56, 70);
}

function twilight(k: Kit) {
  const [dusk, night] = [286, 404];
  track(k, "softbox_key", "light.intensity", fade(dusk, night, 1.3, 0.46));
  track(k, "softbox_key", "light.kelvin", fade(dusk, night, 4600, 12000));
  track(k, "softbox_key", "pos.x", [key(dusk, -5), key(night, -3.4), key(ACTS.crane, -3.4), key(FRAMES - 1, 4.6)]);
  track(k, "desk_fill", "light.intensity", fade(dusk, night - 14, 0.42, 0));
  track(k, "moon_rim", "light.intensity", fade(dusk + 14, night, 0, 0.8));

  const lamps: [string, number, number][] = [
    ["lamp_court_left", 362, 0.22],
    ["lamp_court_right", 374, 0.22],
    ["lamp_door", 342, 0.22],
    ["lamp_fountain", 384, 0.18],
    ["lamp_gate_left", 402, 0.2],
    ["lamp_gate_right", 414, 0.2],
  ];
  for (const [id, on, level] of lamps) {
    track(k, id, "light.intensity", [key(on, 0), key(on + 22, level * 1.2), key(on + 34, level)]);
  }
  track(k, "light_pools", "opacity", fade(348, 432));
  track(k, "sky", "opacity", fade(dusk, night));
}

function water(k: Kit) {
  track(k, "water", "opacity", fade(384, 420));
  const period = 18;
  const begin = 360;
  for (const tier of DROP_TIERS) {
    for (const phase of DROP_PHASES) {
      const id = `drops_${tier.id}_${phase + 1}`;
      const spread = tier.r1 / tier.r0;
      const fall: Keyframe[] = [];
      const out: Keyframe[] = [];
      const shine: Keyframe[] = [];
      for (let s = begin + (phase * period) / 3; s + period - 1 < FRAMES; s += period) {
        fall.push(key(s, tier.y0, "ease_in"), key(s + period - 1, tier.y1, "hold"));
        out.push(key(s, 1, "linear"), key(s + period - 1, spread, "hold"));
        shine.push(key(s, 0, "linear"), key(s + 3, 1, "linear"), key(s + period - 5, 0.9, "linear"), key(s + period - 1, 0, "hold"));
      }
      track(k, id, "pos.y", fall);
      track(k, id, "scale.x", out);
      track(k, id, "scale.z", out.map((frame) => ({ ...frame })));
      track(k, id, "opacity", shine);
    }
  }
  for (let i = 0; i < 3; i++) {
    const size: Keyframe[] = [];
    const shine: Keyframe[] = [];
    for (let s = begin + i * 12; s + 35 < FRAMES; s += 36) {
      size.push(key(s, 0.3, "linear"), key(s + 35, 1.07, "hold"));
      shine.push(key(s, 0, "linear"), key(s + 6, 0.75, "linear"), key(s + 35, 0, "hold"));
    }
    track(k, `ripple_${i + 1}`, "scale.x", size);
    track(k, `ripple_${i + 1}`, "scale.z", size.map((frame) => ({ ...frame })));
    track(k, `ripple_${i + 1}`, "opacity", shine);
  }
}

const range = (from: number, to: number, step: number) => [
  ...Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => from + i * step),
  to,
];

function life(k: Kit) {
  const rand = seeded(131);
  track(k, "fireflies", "opacity", fade(384, 450));
  for (let s = 0; s < FIREFLY_SWARMS; s++) {
    const id = `swarm_${s + 1}`;
    const home = k.objects.find((o) => o.id === id)!.transform.position;
    for (const [axis, i, reach] of [["x", 0, 0.5], ["y", 1, 0.32], ["z", 2, 0.4]] as const) {
      track(k, id, `pos.${axis}`, range(360, FRAMES - 1, 48).map((f) => key(f, home[i] + (rand() - 0.5) * reach)));
    }
    track(k, id, "opacity", range(380 + s * 5, FRAMES - 1, 17 + s * 2).map((f, i) => key(f, i % 2 ? 0.35 : 1)));
  }
  for (let g = 0; g < STAR_GROUPS; g++) {
    track(k, `stars_${g + 1}`, "opacity", range(360 + g * 13, FRAMES - 1, 26).map((f, i) => key(f, i % 2 ? 0.45 : 1)));
  }
  POSTS.forEach((_, i) => {
    const phase = i * 1.7;
    track(k, `lantern_${i + 1}`, "rot.z", range(300, FRAMES - 1, 10).map((f) => key(f, Math.sin((f / 78) * Math.PI * 2 + phase) * 6)));
  });
  for (const [tag, base, phase] of [["left", 180, 0], ["right", 0, 2.1]] as const) {
    track(k, `pennant_${tag}`, "rot.y", range(240, FRAMES - 1, 7).map((f, i) => key(f, base + Math.sin((f / 46) * Math.PI * 2 + phase) * 22 + (i % 2 ? 5 : -5))));
  }
  for (const [i, f0] of [[1, 0], [2, 1.4]] as const) {
    track(k, `cypress_${i}`, "rot.z", range(400, FRAMES - 1, 30).map((f) => key(f, Math.sin(f / 34 + f0) * 1.3)));
  }
  track(k, "candle_flame", "scale.y", range(0, FRAMES - 1, 6).map((f) => key(f, 0.9 + rand() * 0.22)));
  track(k, "gate_leaf_left", "rot.y", fade(436, 510, 0, 84));
  track(k, "gate_leaf_right", "rot.y", fade(436, 510, 0, -84));
}

export function choreograph(k: Kit, drawings: Drawings) {
  camera(k);
  popUps(k);
  ink(k, drawings);
  twilight(k);
  water(k);
  life(k);
}
