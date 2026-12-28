// Outlines and profiles for the machine's parts.

import type { Geometry } from "../../src/engine/types.ts";
import { round } from "../storybook/kit.ts";
import { DEG } from "./math.ts";

type Point = [number, number];

const rounded = (points: Point[]): Point[] => points.map(([x, y]) => [round(x), round(y)]);

export function extrude(points: Point[], depth: number, bevel = 0, holes: Point[][] = []): Geometry {
  return {
    type: "extrude",
    points: rounded(points),
    depth: round(depth),
    ...(bevel > 0 && { bevel: round(bevel) }),
    ...(holes.length > 0 && { holes: holes.map(rounded) }),
  };
}

export const circle = (radius: number, steps = 24, cx = 0, cy = 0): Point[] =>
  Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * Math.PI * 2;
    return [cx + radius * Math.cos(a), cy + radius * Math.sin(a)];
  });

/** A toothed wheel with a bore and `windows` lightening holes. */
export function gear(radius: number, teeth: number, depth: number, windows = 5): Geometry {
  const root = radius * 0.82;
  const step = (Math.PI * 2) / teeth;
  const points: Point[] = [];
  for (let i = 0; i < teeth; i++) {
    for (const [part, r] of [
      [0, root],
      [0.2, radius],
      [0.5, radius],
      [0.7, root],
    ]) {
      const a = (i + part) * step;
      points.push([r * Math.cos(a), r * Math.sin(a)]);
    }
  }
  const holes = [circle(radius * 0.14, 12)];
  for (let i = 0; i < windows; i++) {
    const a = ((i + 0.5) / windows) * Math.PI * 2;
    holes.push(circle(radius * 0.17, 10, radius * 0.47 * Math.cos(a), radius * 0.47 * Math.sin(a)));
  }
  return extrude(points, depth, depth * 0.12, holes);
}

/** A blade along +Y from its quill at the origin to its tip, widest at `belly` of its length. */
export function feather(length: number, width: number, depth: number, belly = 0.62): Geometry {
  const side: Point[] = [];
  const steps = 9;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const u = t < belly ? (t / belly) * 0.5 : 0.5 + ((t - belly) / (1 - belly)) * 0.5;
    side.push([(width / 2) * Math.pow(Math.sin(Math.PI * u), 0.7), t * length]);
  }
  return extrude(
    [[-width * 0.08, 0], [width * 0.08, 0], ...side, [0, length], ...side.map(([x, y]): Point => [-x, y]).reverse()],
    depth,
    depth * 0.4,
  );
}

/** A curved fin hanging along -Y and sweeping back towards -X. */
export function fin(length: number, width: number, sweep: number, depth: number): Geometry {
  const front: Point[] = [];
  const back: Point[] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = -sweep * t * t;
    const w = width * (1 - t * t * 0.85);
    front.push([x + w / 2, -length * t]);
    back.push([x - w / 2, -length * t]);
  }
  return extrude([...front, ...back.reverse()], depth, depth * 0.3);
}

export const fish = (size: number): Geometry =>
  extrude(
    (
      [
        [0.5, 0],
        [0.34, 0.14],
        [0.08, 0.2],
        [-0.2, 0.1],
        [-0.34, 0.03],
        [-0.56, 0.19],
        [-0.48, 0],
        [-0.56, -0.19],
        [-0.34, -0.03],
        [-0.2, -0.1],
        [0.08, -0.16],
        [0.34, -0.11],
      ] as Point[]
    ).map(([x, y]): Point => [x * size, y * size]),
    size * 0.1,
    size * 0.04,
  );

/** A wavy ribbon of weed growing along +Y. */
export function frond(height: number, width: number, waves: number, phase: number): Geometry {
  const left: Point[] = [];
  const right: Point[] = [];
  const steps = 18;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = Math.sin(t * waves * Math.PI * 2 + phase) * width * 0.9 * t;
    const w = width * (0.35 + 0.65 * Math.sin(Math.PI * (0.1 + 0.85 * t)) * (1 + 0.3 * Math.sin(t * 23 + phase)));
    left.push([x - w / 2, t * height]);
    right.push([x + w / 2, t * height]);
  }
  return extrude([...right, ...left.reverse()], width * 0.12);
}

const arc = (radius: number, from: number, to: number, steps: number): Point[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const a = (from + ((to - from) * i) / steps) * DEG;
    return [radius * Math.sin(a), radius * Math.cos(a)];
  });

/** A lathe profile for one domed armour plate, `angle` degrees from its pole to its rim. */
export function plate(outer: number, inner: number, angle: number, segments = 40): Geometry {
  const lip: Point = arc((outer + inner) / 2, angle + 1.2, angle + 1.2, 1)[0];
  return { type: "lathe", points: rounded([...arc(inner, 0, angle, 8), lip, ...arc(outer, angle, 0, 10)]), segments };
}
