/**
 * @motion-sdk/scene: typed Motion SDK scenes for TypeScript.
 *
 * ```ts
 * import { defineScene, mesh, track, key, spring } from "@motion-sdk/scene";
 *
 * export default defineScene({
 *   materials: { chrome: { preset: "chrome" } },
 *   nodes: { orb: { mesh: mesh({ sphere: { radius: 1 } }, { material: "chrome" }) } },
 *   timeline: {
 *     duration: 3,
 *     tracks: { bob: track("orb", "position", [key(0, [0, 0, 0]), key(1.5, [0, 1, 0], spring({ damping: 10 }))]) },
 *   },
 * });
 * ```
 *
 * Every type is generated from the Rust spec (`crates/motion-sdk-spec`), so
 * hover docs, enums and required fields match what the engine accepts. The
 * helpers are identity-like functions that only add types: the result is
 * the plain JSON document (`JSON.stringify` it, or pass it to
 * `createPlayer`). Plain object literals work too: `{...} satisfies Scene`.
 */
import type {
  AnimValue,
  AudioClip,
  Camera,
  Color,
  Easing,
  Geometry,
  Keyframe,
  Light,
  Material,
  Mesh,
  Node,
  PatchOp,
  Property,
  Scene,
  Shape,
  Spring,
  Text,
  Track,
  Vec3,
} from "./generated.ts";

export type * from "./generated.ts";
export { bones, file, parts, svg, svgIds } from "./svg.ts";
export type { Bone, SvgFile, SvgIds, SvgNode, SvgOptions } from "./svg.ts";

// ---------------------------------------------------------------- documents

/** A complete scene. Returns `scene` unchanged; it exists for the types (and hover docs). */
export function defineScene(scene: Scene): Scene {
  return scene;
}

/**
 * An audio clip: a WAV path, or `silence`, `tone(hz)` or `clicks` (a
 * metronome on `timeline.beats`). MP4 exports mux the mix in.
 */
export function sound(src: string, options: Omit<AudioClip, "src"> = {}): AudioClip {
  return { src, ...options };
}

/** A scene node (mesh, text, particles, group, prefab placement, ...). */
export function node(node: Node): Node {
  return node;
}

/** A mesh: `geometry` plus a material name and shadow options. */
export function mesh(geometry: Geometry, options: Omit<Mesh, "geometry"> = {}): Mesh {
  return { geometry, ...options };
}

/** A 2D vector shape (rect, circle, ellipse, polygon, bezier, line) drawn as a mesh. */
export function shape(shape: Shape, options: Omit<Mesh, "geometry"> = {}): Mesh {
  return { geometry: { shape }, ...options };
}

/** Brush-stroke options for {@link brush}: everything on `Shape` except the outline itself. */
export type BrushOptions = Omit<Shape, "rect" | "circle" | "ellipse" | "polygon" | "bezier" | "line" | "stroke">;

/**
 * A brush-ink line through `points`, `width` wide: smoothed into a curve and
 * tapered at both ends by default (`taper: [0.2, 0.4]`). Override with
 * `pressure`, `wobble`, `seed`, `taper` or `smooth: false`.
 */
export function brush(points: [number, number][], width: number, options: BrushOptions = {}): Shape {
  return { line: points, stroke: width, smooth: true, taper: [0.2, 0.4], ...options };
}

/** A procedural paper-grain texture `src`, `amount` 0..1 (`paper(0.3)`). */
export function paper(amount: number, seed?: number): string {
  return pattern("paper", amount, seed);
}

/** A procedural watercolour-wash texture `src`, `amount` 0..1 (`watercolor(0.4)`). */
export function watercolor(amount: number, seed?: number): string {
  return pattern("watercolor", amount, seed);
}

/** A procedural dry-brush texture `src` for brush strokes, `amount` 0..1 (`bristle(0.6)`). */
export function bristle(amount: number, seed?: number): string {
  return pattern("bristle", amount, seed);
}

function pattern(kind: string, amount: number, seed?: number): string {
  return seed === undefined ? `${kind}(${amount})` : `${kind}(${amount}, ${Math.trunc(seed)})`;
}

/**
 * A chain of empty bone nodes for `skin.bones`: `names[0]` at `origin`
 * (under `parent`, if given), each next bone `lengths[k]` along +x from the one
 * before (rotate the chain with the first bone's transform). Spread the
 * result into `nodes` and list `names` in each limb's `skin.bones`.
 */
export function boneChain(
  names: string[],
  lengths: number[],
  options: { parent?: string; origin?: Vec3 } = {},
): Record<string, Node> {
  const nodes: Record<string, Node> = {};
  names.forEach((name, k) => {
    const parent = k === 0 ? options.parent : names[k - 1];
    const position: Vec3 = k === 0 ? (options.origin ?? [0, 0, 0]) : [lengths[k - 1] ?? 0, 0, 0];
    nodes[name] = { ...(parent ? { parent } : {}), transform: { position } };
  });
  return nodes;
}

/** A text block. */
export function text(content: string, options: Omit<Text, "content"> = {}): Text {
  return { content, ...options };
}

/** A named material for `scene.materials`. */
export function material(material: Material): Material {
  return material;
}

/** A light for `scene.lighting.lights`: `{ point: {...} }`, `{ spot: {...} }`, ... */
export function light(light: Light): Light {
  return light;
}

/** The scene camera. */
export function camera(camera: Camera): Camera {
  return camera;
}

// ---------------------------------------------------------------- animation

/** The value type each animatable property takes. */
export interface PropertyValues {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  opacity: number;
  color: Color;
  emissive_intensity: number;
  look_at: Vec3;
  fov: number;
  morph: number;
  trim_start: number;
  trim_end: number;
}
// Fails to compile when the spec gains a property this map does not cover.
type Exact<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
export type _PropertyValuesCoverSpec = Assert<Exact<Property, keyof PropertyValues>>;
type Assert<T extends true> = T;

/** A keyframe whose value is typed by the property it animates. */
export interface TypedKeyframe<V extends AnimValue = AnimValue> extends Omit<Keyframe, "value"> {
  value: V;
}

/** A keyframe: `value` at `t` seconds, eased into the next key with `easing`. */
export function key<V extends AnimValue>(t: number, value: V, easing?: Easing): TypedKeyframe<V> {
  return easing === undefined ? { t, value } : { t, value, easing };
}

/**
 * A timeline track animating `property` of `target` (a node id or
 * `"$camera"`). Keyframe values must match the property: `[x, y, z]` for
 * position/rotation/scale/look_at, a number for opacity/fov/
 * emissive_intensity/morph/trim_start/trim_end, a hex color for color.
 */
export function track<P extends Property>(
  target: string,
  property: P,
  keyframes: TypedKeyframe<PropertyValues[P]>[],
  options: Omit<Track, "target" | "property" | "keyframes"> = {},
): Track {
  return { target, property, keyframes, ...options };
}

/** A custom damped spring easing (overshoots and settles). */
export function spring(params: Spring = {}): Easing {
  return { spring: params };
}

/** A CSS-style cubic bezier easing. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): Easing {
  return { cubic_bezier: [x1, y1, x2, y2] };
}

/** Jump between keys in `n` discrete steps. */
export function steps(n: number): Easing {
  return { steps: n };
}

// ---------------------------------------------------------------- patches

type Child<T, S extends string> = T extends readonly (infer U)[]
  ? S extends `${number}` | "-"
    ? U
    : never
  : T extends object
    ? S extends keyof T
      ? Exclude<T[S], undefined>
      : string extends keyof T
        ? T[string & keyof T]
        : never
    : never;

/**
 * The type at JSON Pointer `P` inside `T` (default `Scene`), or `never`
 * when no such path exists: `PathValue<"/nodes/orb/transform/position">`
 * is `Vec3`.
 */
export type PathValue<P extends string, T = Scene> = P extends ""
  ? T
  : P extends `/${infer S}/${infer R}`
    ? PathValue<`/${R}`, Child<T, S>>
    : P extends `/${infer S}`
      ? Child<T, S>
      : never;

/** `P` when it points into a scene, else a readable error string type. */
export type ScenePath<P extends string> = [PathValue<P>] extends [never] ? `not a scene path: ${P}` : P;

/**
 * RFC 6902 operations with paths checked against the scene types. Values
 * are typed by their path: `patch.replace("/nodes/orb/transform/position", [0, 1, 0])`.
 * Pass the result (or an array of them) to `player.patch()`.
 */
export const patch = {
  add<P extends string>(path: ScenePath<P>, value: PathValue<P>): PatchOp {
    return { op: "add", path, value } as PatchOp;
  },
  replace<P extends string>(path: ScenePath<P>, value: PathValue<P>): PatchOp {
    return { op: "replace", path, value } as PatchOp;
  },
  remove<P extends string>(path: ScenePath<P>): PatchOp {
    return { op: "remove", path };
  },
  move<F extends string, P extends string>(from: ScenePath<F>, path: ScenePath<P>): PatchOp {
    return { op: "move", from, path };
  },
  copy<F extends string, P extends string>(from: ScenePath<F>, path: ScenePath<P>): PatchOp {
    return { op: "copy", from, path };
  },
  test<P extends string>(path: ScenePath<P>, value: PathValue<P>): PatchOp {
    return { op: "test", path, value } as PatchOp;
  },
};
