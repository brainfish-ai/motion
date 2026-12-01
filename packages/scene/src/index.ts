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
  Check,
  Checks,
  Color,
  Easing,
  Geometry,
  Keyframe,
  Light,
  Material,
  Mesh,
  MoveDirection,
  Node,
  NodeTraceData,
  PatchOp,
  Property,
  RotationAxis,
  Scene,
  Shape,
  Spring,
  Stylise,
  Svg,
  SvgBone,
  Text,
  Track,
  TraceData,
  Vec2,
  Vec3,
  VerifyFailure,
  Wiggle,
} from "./generated.ts";

export type * from "./generated.ts";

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
  bend: number;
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
 * emissive_intensity/morph/trim_start/trim_end/bend, a hex color for color.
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

/**
 * Seeded noise on a track (`track(id, "rotation", [], { wiggle: wiggle([0, 0, 3]) })`):
 * hand-held drift, shake or flicker. `hold: true` jumps between values
 * (12 fps on twos reads as line boil). Plays on the browser's authoring bundle.
 */
export function wiggle(amount: AnimValue, options: Omit<Wiggle, "amount"> = {}): Wiggle {
  return { amount, ...options };
}

/**
 * The inked-print look for `post.stylise` (or a shot's `stylise`): hatching
 * in the shadows, ink edges, paper, a dithered posterize and line boil, with
 * `overrides` on top. All effects are off unless set.
 */
export function inked(overrides: Stylise = {}): Stylise {
  return { hatch: 0.6, hatch_threshold: 0.45, cross_threshold: 0.22, ink: 0.45, paper: 0.6, posterize: 12, dither: 0.9, boil: 1, boil_fps: 12, ...overrides };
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

// ---------------------------------------------------------------- svg drawings

/**
 * The `id="..."` values in SVG markup, as a union of string literals, so a
 * drawing written inline `as const` (or any literal string) autocompletes
 * its part ids. Wider strings (or files) give `string`.
 */
export type SvgIds<S extends string> = string extends S ? string : Ids<S, never>;
type Ids<S extends string, Acc extends string> = S extends `${string}${" " | "\n" | "\t"}id="${infer I}"${infer R}`
  ? Ids<R, Acc | I>
  : S extends `${string}${" " | "\n" | "\t"}id='${infer I}'${infer R}`
    ? Ids<R, Acc | I>
    : Acc;

/** An SVG file for `svg()`, read when the scene is built (Node, Bun, Deno). */
export interface SvgFile<Id extends string = string> {
  readonly file: string;
  /** Type-only: the part ids (see `npm run gen:svg-ids`). */
  readonly ids?: Id;
}

/**
 * An `.svg` file for `svg()`. Pass its ids for autocomplete, e.g. the type
 * `npm run gen:svg-ids -- art/hero.svg` writes: `file<HeroIds>("art/hero.svg")`.
 * A relative path resolves against `base` (default: the working directory).
 */
export function file<Id extends string = string>(path: string, base?: string | URL): SvgFile<Id> {
  return { file: base === undefined ? path : new URL(path, base).pathname };
}

/** A bone: the pivot (viewBox units) a part turns about and the part it hangs from. */
export interface Bone<Id extends string = string> extends Omit<SvgBone, "parent" | "pivot" | "base"> {
  pivot?: Vec2;
  /** A point in the parent part that holds the limb's base in place. */
  base?: Vec2;
  parent?: Id;
}

/** Options for `svg()`. */
export interface SvgOptions<Id extends string = string> extends Omit<Node, "svg" | "with"> {
  /** Width in world units (height follows the viewBox). */
  width?: number;
  /** Point of the viewBox at the node's origin, as fractions (default `[0.5, 0.5]`). */
  anchor?: Vec2;
  /** One material for every part (default: unlit, exact SVG colours). */
  material?: string;
  /** Parts that move as bones: see `bones()`. */
  bones?: Partial<Record<Id, Bone<Id>>>;
  /**
   * Shape morphs: part id -> ids of shapes it morphs into (keep them in
   * `<defs>`). Animate it with `track(part(id), "morph", ...)`: 1 = first target.
   */
  morph?: Partial<Record<Id, Id[]>>;
  /** Node overrides per part id, e.g. `{ eyes: { opacity: 0 } }`. */
  with?: Partial<Record<Id, Node>>;
}

/** An `svg` node, remembering its part ids for `parts()` and `bones()`. */
export type SvgNode<Id extends string = string> = Node & { svg: Svg; readonly __ids?: Id };

/**
 * A node that draws SVG markup (or an `.svg` file) as flat shapes: paths,
 * groups, transforms, fills, strokes, gradients. Every element with an `id`
 * becomes a node `<node>#<id>` that tracks can animate. Throws on rig
 * mistakes the types can't see: unknown ids, bad pivots, parent loops.
 */
export function svg<const S extends string, Id extends string = SvgIds<S>>(
  src: S | SvgFile<Id>,
  options: SvgOptions<NoInfer<Id>> = {},
): SvgNode<Id> {
  const markup = typeof src === "string" ? src : readSvg(src.file);
  const { width, anchor, material, bones, morph, with: overrides, ...node } = options;
  checkRig(markup, (bones ?? {}) as Record<string, Bone>, Object.keys(overrides ?? {}), (morph ?? {}) as Record<string, string[]>);
  const spec: Svg = { src: markup };
  if (width !== undefined) spec.width = width;
  if (anchor !== undefined) spec.anchor = anchor;
  if (material !== undefined) spec.material = material;
  if (bones && Object.keys(bones).length) spec.bones = bones as Record<string, SvgBone>;
  if (morph && Object.keys(morph).length) spec.morph = morph as Record<string, string[]>;
  const out: SvgNode<Id> = { ...node, svg: spec };
  if (overrides && Object.keys(overrides).length) out.with = overrides as Record<string, Node>;
  return out;
}

/** A typed rig for `svg(..., { bones })`: part id -> pivot and parent. */
export function bones<const S extends string, Id extends string = SvgIds<S>>(
  _drawing: S | SvgFile<Id>,
  rig: Partial<Record<NoInfer<Id>, Bone<NoInfer<Id>>>>,
): Partial<Record<Id, Bone<Id>>> {
  return rig;
}

/**
 * Track targets for a drawing's parts: `parts("pip", pip)("arm")` is
 * `"pip#arm"`, autocompleting the drawing's ids.
 */
export function parts<N extends string, const S extends string = string, Id extends string = SvgIds<S>>(
  nodeId: N,
  _drawing?: S | SvgNode<Id> | SvgFile<Id>,
): <P extends Id>(id: P) => `${N}#${P}` {
  return (id) => `${nodeId}#${id}`;
}

/** The ids in SVG markup, in document order. */
export function svgIds(markup: string): string[] {
  return [...markup.matchAll(/<([A-Za-z][\w:-]*)\s[^>]*?\bid\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].filter((m) => !DEFS.has(m[1]!)).map((m) => m[2] ?? m[3] ?? "");
}

// Ids on these aren't drawn parts.
const DEFS = new Set(["linearGradient", "radialGradient", "stop", "clipPath", "mask", "filter", "pattern", "style", "defs"]);

function readSvg(path: string): string {
  const fs = (globalThis as { process?: { getBuiltinModule?: (m: string) => unknown } }).process?.getBuiltinModule?.(
    "node:fs",
  ) as { readFileSync(p: string, e: string): string } | undefined;
  if (!fs) throw new Error(`svg(file("${path}")): files can only be read in Node; pass the markup string instead`);
  return fs.readFileSync(path, "utf8");
}

function checkRig(markup: string, rig: Record<string, Bone>, overrides: string[], morph: Record<string, string[]>): void {
  const ids = new Set(svgIds(markup));
  const known = (id: string, what: string) => {
    if (ids.has(id)) return;
    const near = [...ids].sort((a, b) => distance(id, a) - distance(id, b))[0];
    const hint = near !== undefined && distance(id, near) <= 2 ? ` (did you mean "${near}"?)` : "";
    throw new Error(`svg: ${what} "${id}" is not an id in the SVG${hint}`);
  };
  for (const [id, bone] of Object.entries(rig)) {
    known(id, "bone");
    if (bone.parent !== undefined) known(bone.parent, `parent of bone "${id}",`);
    const point = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
    if (bone.pivot !== undefined && !point(bone.pivot)) {
      throw new Error(`svg: bone "${id}" has a bad pivot ${JSON.stringify(bone.pivot)}; use [x, y] in viewBox units`);
    }
    if (bone.base !== undefined && !point(bone.base)) {
      throw new Error(`svg: bone "${id}" has a bad base ${JSON.stringify(bone.base)}; use [x, y] in viewBox units`);
    }
    if (bone.joints !== undefined && !bone.joints.every(point)) {
      throw new Error(`svg: bone "${id}" has a bad joint in ${JSON.stringify(bone.joints)}; use [[x, y], ...] in viewBox units`);
    }
    const seen = new Set([id]);
    for (let up = bone.parent; up !== undefined; up = rig[up]?.parent) {
      if (seen.has(up)) throw new Error(`svg: bone "${id}" hangs from itself through "${up}"`);
      seen.add(up);
    }
  }
  for (const id of overrides) known(id, "`with` part");
  for (const [id, targets] of Object.entries(morph)) {
    known(id, "morph part");
    for (const t of targets) known(t, `morph target of "${id}",`);
  }
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, k) => k);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cur = row[j]!;
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return row[b.length]!;
}

// ------------------------------------------------------------------- checks

/*
 * Typed expectations about a scene's motion, verified by `motion-sdk verify`
 * (or `verify()` from `@motion-sdk/scene/verify`):
 *
 *   checks([
 *     expect("ball").movesRight({ during: [0, 1] }),
 *     expect("ball").endsAt([4, 0], { tol: 0.1 }),
 *     expect("title").appearsBefore("subtitle"),
 *   ])
 *
 * Each method returns one plain `Check` object (the JSON form).
 */

/** `[start, end]` seconds on the scene timeline. */
export type Window = [number, number];

export interface DuringOptions {
  /** `[start, end]` seconds (default: the whole timeline). */
  during?: Window;
}

export interface MoveOptions extends DuringOptions {
  /** Least distance in world units (default: 2% of the frame height at the node). */
  min?: number;
}

/** Drop `undefined` fields so the JSON stays minimal. */
function clean<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/** Expectations about one node. Every method returns a single `Check`. */
export interface Expectation<N extends string = string> {
  readonly node: N;
  /** Net movement over the window, as seen from the camera. */
  moves(direction: MoveDirection, options?: MoveOptions): Check;
  movesRight(options?: MoveOptions): Check;
  movesLeft(options?: MoveOptions): Check;
  movesUp(options?: MoveOptions): Check;
  movesDown(options?: MoveOptions): Check;
  /** Toward the camera. */
  movesToward(options?: MoveOptions): Check;
  /** Away from the camera. */
  movesAway(options?: MoveOptions): Check;
  /** World position changes by at most `tol` (default 0.5% of the frame height). */
  staysStill(options?: DuringOptions & { tol?: number }): Check;
  /** World position at the end of the timeline. `[x, y]` ignores z. */
  endsAt(position: Vec2 | Vec3, options?: { tol?: number }): Check;
  /** World position at time 0. */
  startsAt(position: Vec2 | Vec3, options?: { tol?: number }): Check;
  /** World position at time `at`. */
  isAt(position: Vec2 | Vec3, at: number, options?: { tol?: number }): Check;
  /** Signed change of rotation in degrees (default axis `z`, positive is counter-clockwise in 2D). */
  rotates(degrees: number, options?: DuringOptions & { axis?: RotationAxis; tol?: number }): Check;
  /** End scale divided by start scale. */
  scales(factor: number, options?: DuringOptions & { tol?: number }): Check;
  /** Scale at the end of the window. */
  scalesTo(to: number, options?: DuringOptions & { tol?: number }): Check;
  /** Shown at every sample of the window. */
  visibleDuring(during: Window): Check;
  /** Shown at one instant. */
  visibleAt(t: number): Check;
  /** Hidden at every sample of the window. */
  hiddenDuring(during: Window): Check;
  /** Hidden at one instant. */
  hiddenAt(t: number): Check;
  /** Opacity from <= 0.1 to >= 0.9 over the window. */
  fadesIn(options?: DuringOptions): Check;
  /** Opacity from >= 0.9 to <= 0.1 over the window. */
  fadesOut(options?: DuringOptions): Check;
  /** First shown before `other` is first shown. */
  appearsBefore(other: string, options?: { gap?: number }): Check;
  /** Finishes animating before `other` starts. */
  before(other: string, options?: { gap?: number }): Check;
  /** On-screen bounds touch at some sample (every sample with `throughout`). */
  overlaps(other: string, options?: DuringOptions & { throughout?: boolean }): Check;
  /** On-screen bounds never touch. */
  doesNotOverlap(other: string, options?: DuringOptions): Check;
  rightOf(other: string, options?: DuringOptions): Check;
  leftOf(other: string, options?: DuringOptions): Check;
  above(other: string, options?: DuringOptions): Check;
  below(other: string, options?: DuringOptions): Check;
  /** Closer to the camera than `other`. */
  inFrontOf(other: string, options?: DuringOptions): Check;
  /** Further from the camera than `other`. */
  behind(other: string, options?: DuringOptions): Check;
  /** On-screen bounds stay inside the frame (less `margin`, a fraction of the frame) while shown. */
  staysInFrame(options?: DuringOptions & { margin?: number }): Check;
  /** Color at `at`, or at every sample of the window. */
  colorIs(color: Color, options?: DuringOptions & { at?: number; tol?: number }): Check;
}

/** Start an expectation about node `node` (generated ids such as `painter#arm` work too). */
export function expect<const N extends string>(node: N): Expectation<N> {
  const moves = (direction: MoveDirection, o: MoveOptions = {}): Check => ({
    moves: clean({ node, direction, during: o.during, min_distance: o.min }),
  });
  const position = (value: Vec2 | Vec3, at: number | undefined, tol?: number): Check => ({
    position: clean({ node, value: [...value], at, tol }),
  });
  const side =
    (s: "right_of" | "left_of" | "above" | "below" | "in_front" | "behind") =>
    (other: string, o: DuringOptions = {}): Check => ({ relative: clean({ node, side: s, other, during: o.during }) });
  return {
    node,
    moves,
    movesRight: (o) => moves("right", o),
    movesLeft: (o) => moves("left", o),
    movesUp: (o) => moves("up", o),
    movesDown: (o) => moves("down", o),
    movesToward: (o) => moves("toward", o),
    movesAway: (o) => moves("away", o),
    staysStill: (o = {}) => ({ stays_still: clean({ node, during: o.during, tol: o.tol }) }),
    endsAt: (p, o = {}) => position(p, undefined, o.tol),
    startsAt: (p, o = {}) => position(p, 0, o.tol),
    isAt: (p, at, o = {}) => position(p, at, o.tol),
    rotates: (degrees, o = {}) => ({ rotates: clean({ node, degrees, axis: o.axis, during: o.during, tol: o.tol }) }),
    scales: (factor, o = {}) => ({ scales: clean({ node, factor, during: o.during, tol: o.tol }) }),
    scalesTo: (to, o = {}) => ({ scales: clean({ node, to, during: o.during, tol: o.tol }) }),
    visibleDuring: (during) => ({ visible: { node, during } }),
    visibleAt: (t) => ({ visible: { node, during: [t, t] } }),
    hiddenDuring: (during) => ({ hidden: { node, during } }),
    hiddenAt: (t) => ({ hidden: { node, during: [t, t] } }),
    fadesIn: (o = {}) => ({ fades_in: clean({ node, during: o.during }) }),
    fadesOut: (o = {}) => ({ fades_out: clean({ node, during: o.during }) }),
    appearsBefore: (other, o = {}) => ({ appears_before: clean({ node, other, gap: o.gap }) }),
    before: (other, o = {}) => ({ before: clean({ node, other, gap: o.gap }) }),
    overlaps: (other, o = {}) => ({
      overlaps: clean({ node, other, during: o.during, throughout: o.throughout || undefined }),
    }),
    doesNotOverlap: (other, o = {}) => ({ does_not_overlap: clean({ node, other, during: o.during }) }),
    rightOf: side("right_of"),
    leftOf: side("left_of"),
    above: side("above"),
    below: side("below"),
    inFrontOf: side("in_front"),
    behind: side("behind"),
    staysInFrame: (o = {}) => ({ stays_in_frame: clean({ node, during: o.during, margin: o.margin }) }),
    colorIs: (value, o = {}) => ({ color: clean({ node, value, at: o.at, during: o.during, tol: o.tol }) }),
  };
}

/**
 * `expect` limited to a scene's node ids, so a typo is a compile error:
 * `const expect = expectIn(scene)`. Pass a scene declared `as const` or
 * with `satisfies Scene` to keep its literal keys.
 */
export function expectIn<S extends { nodes?: { [id: string]: unknown } }>(_scene: S) {
  return <const N extends keyof NonNullable<S["nodes"]> & string>(node: N): Expectation<N> => expect(node);
}

// ------------------------------------------------------------ custom checks

/** One node at one sample of a {@link Trace}. */
export interface TracePoint {
  /** Seconds. */
  t: number;
  /** World position of the node's origin. */
  position: Vec3;
  /** Local Euler rotation in degrees, relative to the parent. */
  rotation: Vec3;
  /** Local scale. */
  scale: Vec3;
  /** Opacity multiplied down the hierarchy; 0 when hidden. */
  opacity: number;
  /** Opacity above 0.01 (the built-in checks' "shown"). */
  shown: boolean;
  /** `#rrggbb`. */
  color: string;
  /** `[r, g, b]`, 0..1. */
  rgb: Vec3;
  /** On-screen bounds `[x0, y0, x1, y1]` as frame fractions (y from the top), or `null` when nothing with a size is shown. */
  bounds: [number, number, number, number] | null;
  /** Centre of `bounds`, or `null`. */
  center: Vec2 | null;
  /** Frame height in world units at the node's depth. */
  frameHeight: number;
}

/** A number per sample: a component, opacity, or a rate (world units or degrees per second). */
export type TraceScalar =
  | "x"
  | "y"
  | "z"
  | "rotation.x"
  | "rotation.y"
  | "rotation.z"
  | "scale.x"
  | "scale.y"
  | "scale.z"
  | "opacity"
  | "speed"
  | "angularSpeed";

/** A scalar key or a function of the sample. */
export type TraceMeasure = TraceScalar | ((p: TracePoint, node: NodeTrace) => number);

const hex2 = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, "0");

/** One node over the timeline. Every `during` defaults to the whole timeline. */
export class NodeTrace {
  readonly id: string;
  readonly trace: Trace;
  readonly #d: NodeTraceData;
  constructor(trace: Trace, id: string, data: NodeTraceData) {
    this.trace = trace;
    this.id = id;
    this.#d = data;
  }
  #point(i: number): TracePoint {
    const d = this.#d;
    const b = d.bounds[i] ?? null;
    return {
      t: this.trace.times[i],
      position: d.position[i],
      rotation: d.rotation[i],
      scale: d.scale[i],
      opacity: d.opacity[i],
      shown: d.opacity[i] > 0.01,
      color: `#${d.color[i].map(hex2).join("")}`,
      rgb: d.color[i],
      bounds: b,
      center: b ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : null,
      frameHeight: d.frame_height[i],
    };
  }
  /** The sample nearest to `t`. */
  at(t: number): TracePoint {
    return this.#point(this.trace.index(t));
  }
  /** Every sample in the window. */
  points(during?: Window): TracePoint[] {
    return this.trace.indices(during).map((i) => this.#point(i));
  }
  /** World velocity at `t` (central difference over neighbouring samples). */
  velocity(t: number): Vec3 {
    const [a, b] = this.trace.neighbours(this.trace.index(t));
    const dt = this.trace.times[b] - this.trace.times[a] || 1;
    const p = this.#d.position;
    return [0, 1, 2].map((k) => (p[b][k] - p[a][k]) / dt) as Vec3;
  }
  /** World speed at `t`, world units per second. */
  speed(t: number): number {
    return Math.hypot(...this.velocity(t));
  }
  /** Rotation speed at `t` about `axis` (default `z`), degrees per second, unsigned. */
  angularSpeed(t: number, axis: "x" | "y" | "z" = "z"): number {
    const k = { x: 0, y: 1, z: 2 }[axis];
    const [a, b] = this.trace.neighbours(this.trace.index(t));
    const dt = this.trace.times[b] - this.trace.times[a] || 1;
    return Math.abs(this.#d.rotation[b][k] - this.#d.rotation[a][k]) / dt;
  }
  /** One value per sample in the window. */
  series(key: "position" | "rotation" | "scale", during?: Window): Vec3[];
  series(key: TraceMeasure, during?: Window): number[];
  series(key: TraceMeasure | "position" | "rotation" | "scale", during?: Window): number[] | Vec3[] {
    const idx = this.trace.indices(during);
    if (key === "position" || key === "rotation" || key === "scale") return idx.map((i) => this.#d[key][i]);
    return idx.map((i) => this.measure(key, this.#point(i)));
  }
  /** A measure of one sample. */
  measure(key: TraceMeasure, p: TracePoint): number {
    if (typeof key === "function") return key(p, this);
    switch (key) {
      case "x":
        return p.position[0];
      case "y":
        return p.position[1];
      case "z":
        return p.position[2];
      case "opacity":
        return p.opacity;
      case "speed":
        return this.speed(p.t);
      case "angularSpeed":
        return this.angularSpeed(p.t);
      default: {
        const [v, c] = key.split(".") as ["rotation" | "scale", "x" | "y" | "z"];
        return p[v][{ x: 0, y: 1, z: 2 }[c]];
      }
    }
  }
  /** Largest value in the window and when. */
  max(key: TraceMeasure, during?: Window): { t: number; value: number } {
    return this.#extreme(key, during, (a, b) => a > b);
  }
  /** Smallest value in the window and when. */
  min(key: TraceMeasure, during?: Window): { t: number; value: number } {
    return this.#extreme(key, during, (a, b) => a < b);
  }
  #extreme(key: TraceMeasure, during: Window | undefined, better: (a: number, b: number) => boolean) {
    let best = { t: NaN, value: NaN };
    for (const p of this.points(during)) {
      const v = this.measure(key, p);
      if (Number.isNaN(best.value) || better(v, best.value)) best = { t: p.t, value: v };
    }
    return best;
  }
  /** First sample time where `pred` holds, or `undefined`. */
  firstTime(pred: (p: TracePoint) => boolean, during?: Window): number | undefined {
    return this.points(during).find(pred)?.t;
  }
  /** Last sample time where `pred` holds, or `undefined`. */
  lastTime(pred: (p: TracePoint) => boolean, during?: Window): number | undefined {
    const ps = this.points(during);
    for (let i = ps.length - 1; i >= 0; i--) if (pred(ps[i])) return ps[i].t;
    return undefined;
  }
  /** `pred` holds at every sample. */
  every(pred: (p: TracePoint) => boolean, during?: Window): boolean {
    return this.points(during).every(pred);
  }
  /** `pred` holds at some sample. */
  some(pred: (p: TracePoint) => boolean, during?: Window): boolean {
    return this.points(during).some(pred);
  }
  /** Times of local maxima (a flat top counts once, at its start, a top held to the end counts too); `prominence` ignores wiggles smaller than it. */
  peaks(key: TraceMeasure, options: { during?: Window; prominence?: number } = {}): number[] {
    return turning(this.points(options.during).map((p) => [p.t, this.measure(key, p)]), 1, options.prominence ?? 0);
  }
  /** Times of local minima, such as the floor contacts of a bounce. */
  valleys(key: TraceMeasure, options: { during?: Window; prominence?: number } = {}): number[] {
    return turning(this.points(options.during).map((p) => [p.t, this.measure(key, p)]), -1, options.prominence ?? 0);
  }
}

/** Turning points of a series: `sign` 1 for maxima, -1 for minima. */
function turning(series: [number, number][], sign: 1 | -1, prominence: number): number[] {
  const out: number[] = [];
  const v = series.map(([, y]) => y * sign);
  for (let i = 1; i < v.length - 1; i++) {
    if (!(v[i] > v[i - 1])) continue;
    let j = i;
    while (j + 1 < v.length && v[j + 1] === v[i]) j++;
    // A turn held to the end counts (a ball that lands and stays down).
    const held = j + 1 >= v.length;
    if (!held && !(v[j + 1] < v[i])) continue;
    let left = v[i], right = v[i];
    for (let k = i - 1; k >= 0 && v[k] <= v[i]; k--) left = Math.min(left, v[k]);
    for (let k = j + 1; k < v.length && v[k] <= v[i]; k++) right = Math.min(right, v[k]);
    if (v[i] - (held ? left : Math.max(left, right)) >= prominence) out.push(series[i][0]);
    i = j;
  }
  return out;
}

/** The sampled timeline (from `motion-sdk verify --trace`), for custom checks. */
export class Trace {
  readonly data: TraceData;
  constructor(data: TraceData) {
    this.data = data;
  }
  get times(): number[] {
    return this.data.times;
  }
  get duration(): number {
    return this.data.duration;
  }
  get fps(): number {
    return this.data.fps;
  }
  /** Canvas width over height. */
  get aspect(): number {
    return this.data.aspect;
  }
  /** Node ids in the trace. */
  ids(): string[] {
    return Object.keys(this.data.nodes);
  }
  has(id: string): boolean {
    return id in this.data.nodes;
  }
  /** A node; throws with the closest ids when it isn't in the trace. */
  node(id: string): NodeTrace {
    const d = this.data.nodes[id];
    if (!d) {
      const near = this.ids()
        .map((k) => [editDistance(id, k), k] as const)
        .filter(([dist, k]) => dist <= Math.max(2, Math.floor(Math.max(id.length, k.length) / 2)))
        .sort((a, b) => a[0] - b[0])
        .slice(0, 3)
        .map(([, k]) => `\`${k}\``);
      throw new Error(`node \`${id}\` is not in the trace${near.length ? ` (did you mean ${near.join(", ")}?)` : ""}`);
    }
    return new NodeTrace(this, id, d);
  }
  /** Sample times in the window. */
  during(w?: Window): number[] {
    return this.indices(w).map((i) => this.times[i]);
  }
  /** Index of the sample nearest `t`. */
  index(t: number): number {
    const ts = this.times;
    let best = 0;
    for (let i = 1; i < ts.length; i++) if (Math.abs(ts[i] - t) < Math.abs(ts[best] - t)) best = i;
    return best;
  }
  /** Sample indices in the window. */
  indices(w?: Window): number[] {
    const [a, b] = w ?? [0, this.duration];
    const out: number[] = [];
    this.times.forEach((t, i) => {
      if (t >= a - 1e-9 && t <= b + 1e-9) out.push(i);
    });
    return out;
  }
  /** Neighbouring indices around `i` for derivatives. */
  neighbours(i: number): [number, number] {
    const n = this.times.length;
    return [Math.max(0, i - 1), Math.min(n - 1, i + 1)];
  }
}

function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 0; i < a.length; i++) {
    const cur = [i + 1];
    for (let j = 0; j < b.length; j++) cur.push(Math.min(prev[j] + (a[i] === b[j] ? 0 : 1), prev[j + 1] + 1, cur[j] + 1));
    prev = cur;
  }
  return prev[b.length];
}

/** What a custom check returns when it fails; the fields match the built-in report. */
export interface CustomFailure {
  /** One sentence: expected versus actual. */
  message: string;
  /** A concrete next edit to the scene. */
  hint?: string;
  node?: string;
  other?: string;
  /** First failing time, seconds. */
  at?: number;
  window?: Window;
  expected?: unknown;
  actual?: unknown;
}

/** `true`, `undefined` or `null` pass; `false` or a {@link CustomFailure} fail. May be async. */
export type CustomResult = boolean | void | null | undefined | CustomFailure;

/** A check written as code over the {@link Trace}. */
export interface CustomCheck {
  readonly custom: string;
  readonly run: (trace: Trace) => CustomResult | Promise<CustomResult>;
}

/**
 * A check the built-ins can't express, written as a function over the
 * sampled timeline. Return `true` to pass, or `{ message, hint, ... }` to
 * fail. A thrown error becomes a `custom_check_error` failure.
 *
 * ```ts
 * custom("arm swings faster than head", (trace) => {
 *   const arm = trace.node("arm").max("angularSpeed");
 *   const head = trace.node("head").max("angularSpeed");
 *   return arm.value > head.value || { message: `arm peaks at ${arm.value} deg/s, head at ${head.value}`, hint: "widen the arm's rotation keys" };
 * })
 * ```
 */
export function custom(name: string, run: (trace: Trace) => CustomResult | Promise<CustomResult>): CustomCheck {
  return { custom: name, run };
}

const CUSTOM = Symbol.for("motion-sdk.custom-checks");

/** Custom checks carried by a checks document (not part of its JSON). */
export interface CustomChecks {
  /** `[position in the list, check]`. */
  checks: [number, CustomCheck][];
  /** Position in the list of each built-in check, by its index in `checks`. */
  builtins: number[];
}

/** The custom checks inside a document made by {@link checks}, if any. */
export function customChecksOf(doc: Checks): CustomChecks | undefined {
  return (doc as Checks & { [CUSTOM]?: CustomChecks })[CUSTOM];
}

const isCustom = (c: Check | CustomCheck): c is CustomCheck => typeof (c as CustomCheck).run === "function";

/**
 * The checks document: `{ checks: [...] }` (nested arrays are flattened).
 * `custom()` checks ride along off the JSON (`JSON.stringify` drops them);
 * `verify()` from `@motion-sdk/scene/verify` runs them.
 */
export function checks(list: (Check | CustomCheck | (Check | CustomCheck)[])[], options: { fps?: number } = {}): Checks {
  const flat = list.flat();
  const doc = clean({ fps: options.fps, checks: flat.filter((c): c is Check => !isCustom(c)) });
  const customs: [number, CustomCheck][] = [];
  const builtins: number[] = [];
  flat.forEach((c, i) => (isCustom(c) ? customs.push([i, c]) : builtins.push(i)));
  if (customs.length) Object.defineProperty(doc, CUSTOM, { value: { checks: customs, builtins }, enumerable: false });
  return doc;
}

/**
 * Run the custom checks of `doc` against a trace. Returns one failure per
 * failed check (code `custom_check_failed` or `custom_check_error`), with
 * `index` set to the check's position in the list.
 */
export async function runCustomChecks(doc: Checks, trace: Trace | TraceData): Promise<VerifyFailure[]> {
  const t = trace instanceof Trace ? trace : new Trace(trace);
  const failures: VerifyFailure[] = [];
  for (const [index, c] of customChecksOf(doc)?.checks ?? []) {
    let result: CustomResult;
    try {
      result = await c.run(t);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      failures.push({
        index,
        code: "custom_check_error",
        check: "custom",
        name: c.custom,
        expected: "the check returns true or a failure",
        actual: message,
        message: `custom check "${c.custom}" threw: ${message}`,
        hint: /not in the trace/.test(message)
          ? "use a node id from the scene (the error lists the closest ones)"
          : "fix the check's code: it must return true, false or { message, hint }",
      });
      continue;
    }
    if (result === true || result === undefined || result === null) continue;
    const f: CustomFailure = result === false ? { message: `custom check "${c.custom}" failed` } : result;
    failures.push(
      clean({
        index,
        code: "custom_check_failed" as const,
        check: "custom",
        name: c.custom,
        node: f.node,
        other: f.other,
        window: f.window,
        at: f.at,
        expected: f.expected ?? null,
        actual: f.actual ?? null,
        message: f.message,
        hint: f.hint ?? `change the scene so "${c.custom}" holds`,
      }),
    );
  }
  return failures;
}
