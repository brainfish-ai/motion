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
  Aim,
  AnimValue,
  Ao,
  Attach,
  AudioClip,
  Camera,
  Cel,
  Check,
  Checks,
  Color,
  DitherMode,
  Dof,
  Easing,
  Constraint,
  Flipbook,
  Fog,
  Geometry,
  Grade,
  HalftoneMode,
  HiddenLine,
  Html,
  Ik,
  InkMode,
  Keyframe,
  Light,
  LutPreset,
  Shadows,
  Limit,
  LookAt,
  Material,
  Mesh,
  MoveDirection,
  Node,
  NodeTraceData,
  Particles,
  PatchOp,
  Property,
  Riso,
  RotationAxis,
  Scene,
  Shape,
  Spring,
  PixelArt,
  Stylise,
  Svg,
  SvgBone,
  Text,
  TextureMap,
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

/** A deterministic particle emitter (`dust` is sun-lit and shadowed by default). */
export function particles(options: Particles): Particles {
  return options;
}

/** A named material for `scene.materials`. */
export function material(material: Material): Material {
  return material;
}

/**
 * A texture map that shows one frame of a sprite sheet or impostor atlas at a time, for
 * `map`, `alpha_map` or `emissive_map`. Frames run left to right, then top to bottom.
 *
 * - `flipbook("fire", 4, 4, { fps: 24 })` plays and loops on scene time.
 * - `flipbook("knight", 8, 1, { by: "angle" })` picks by the camera's direction around the
 *   node (frame 0 from the front, +z), for turntable impostors and 8-way sprites.
 * - `flipbook("faces", 4, 2, { by: "index", frame: 3 })` holds one frame; switch it
 *   with a patch (`patch.replace("/materials/face/map/flipbook/frame", 5)`).
 */
export function flipbook(
  texture: string,
  columns: number,
  rows: number,
  options: Omit<Flipbook, "columns" | "rows"> & { offset?: [number, number] } = {},
): TextureMap {
  const { offset, ...rest } = options;
  return { texture, ...(offset ? { offset } : {}), flipbook: { columns, rows, ...rest } };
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
  ik_mix: number;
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

/**
 * A 28-colour night palette for `post.pixel_art`: ink blues and purples,
 * magentas, cool greys and a few warm lamp ambers.
 */
export const duskPalette: readonly Color[] = [
  "#07050b", "#0d0a14", "#15101e", "#1e1630", "#2a1d42", "#3a2858", "#4d3470", "#664a8c", "#8a62a8",
  "#2a1020", "#4a1838", "#7a2250", "#b02e72", "#ff4fb0", "#ff9ad8",
  "#10161c", "#1c2630", "#2e3a46", "#465562", "#66777f", "#8c9aa0", "#b8c0c4",
  "#3a2a1a", "#6a4a26", "#b07a34", "#f0b45c", "#ffe0a0", "#243a34",
];

/**
 * The pixel-art look for `post.pixel_art`: the scene is drawn at 1/`size`
 * of the frame (with a 2x2 vote per pixel), snapped to a palette with an
 * ordered dither and shown as crisp squares. Pass `palette` (2..32 colours,
 * such as `duskPalette`) or `levels`; `overrides` win over the defaults.
 */
export function pixelArt(overrides: PixelArt = {}): PixelArt {
  return { size: 4, supersample: 2, vote: true, dither: 0.5, ...overrides };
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

/** Nodes a bone with `joints` or `base` adds: `<bone>.joint1`, `<bone>.base`, ... */
export type LimbNode<Id extends string = string> = `${Id}.joint${number}` | `${Id}.${"base" | "rest" | "shape"}`;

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
  /**
   * Node overrides per part id, e.g. `{ eyes: { opacity: 0 } }`, or per
   * generated limb node (`"leg.joint2"`, `"arm.base"`), e.g. an `ik`.
   */
  with?: Partial<Record<Id | LimbNode<Id>, Node>>;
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

/** An `html` node, remembering its element ids for `parts()`. */
export type HtmlNode<Id extends string = string> = Node & { html: Html; readonly __ids?: Id };

/** Options for `html()`: layout viewport, 3D slab depth, layer step, anchor, material, plus node fields. */
export interface HtmlOptions<Id extends string = string> extends Omit<Node, "html" | "with"> {
  /** Width in world units of the root layout container (default `viewport[0] * 0.005`). */
  width?: number;
  /** CSS layout viewport `[width, height]` in pixels (`0` height = auto). */
  viewport?: [number, number];
  /** Default 3D slab thickness in world units (default `0.06`). */
  depth?: number;
  /** Default Z lift per nested container with a visible surface (default `0.025`). */
  layer_step?: number;
  /** Origin fraction from top-left (default `[0.5, 0.5]`, centred). */
  anchor?: [number, number];
  /** Default base material for generated 3D panels. */
  material?: string;
  /** Node overrides per HTML element `id`, e.g. `{ cta: { interactive: true } }`. */
  with?: Partial<Record<Id, Node>>;
}

/**
 * A node that lays out HTML + CSS (Flexbox/Grid/Block) with `taffy` and
 * expands elements into real 3D `rounded_box` panels and `text` nodes. Every
 * element with an `id` becomes `<node>#<id>` wrapped under `<node>#<id>.rest`,
 * so `parts("ui", card)("cta")` autocompletes `"ui#cta"` for keyframe tracks.
 */
export function html<const S extends string, Id extends string = SvgIds<S>>(
  src: S,
  options: HtmlOptions<NoInfer<Id>> = {},
): HtmlNode<Id> {
  const { width, viewport, depth, layer_step, anchor, material, with: overrides, ...node } = options;
  const spec: Html = { src };
  if (width !== undefined) spec.width = width;
  if (viewport !== undefined) spec.viewport = viewport;
  if (depth !== undefined) spec.depth = depth;
  if (layer_step !== undefined) spec.layer_step = layer_step;
  if (anchor !== undefined) spec.anchor = anchor;
  if (material !== undefined) spec.material = material;
  const out: HtmlNode<Id> = { ...node, html: spec };
  if (overrides && Object.keys(overrides).length) out.with = overrides as Record<string, Node>;
  return out;
}

/** The `id` attributes in HTML markup, in document order. */
export function htmlIds(markup: string): string[] {
  return idAttributes(markup).map(([, id]) => id);
}

/**
 * `[tag, id]` for each start tag with an `id` attribute, in document order.
 * A single linear scan (each tag is read once, quoted values are skipped), so
 * long or malformed markup can't make it backtrack the way a regex over the
 * whole document does.
 */
function idAttributes(markup: string): [string, string][] {
  const out: [string, string][] = [];
  const open = /<([A-Za-z][\w:-]*)\s/g;
  const attr = /\bid\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
  for (let m = open.exec(markup); m; m = open.exec(markup)) {
    let i = open.lastIndex;
    let quote = "";
    let id: string | undefined;
    for (; i < markup.length; i++) {
      const c = markup[i]!;
      if (quote) {
        if (c === quote) quote = "";
      } else if (c === ">") {
        break;
      } else if (id === undefined && c === "i") {
        attr.lastIndex = i;
        const a = attr.exec(markup);
        if (a) {
          id = a[1] ?? a[2] ?? "";
          i = attr.lastIndex - 1;
        }
      } else if (c === '"' || c === "'") {
        quote = c;
      }
    }
    if (id !== undefined) out.push([m[1]!, id]);
    open.lastIndex = i;
  }
  return out;
}

/**
 * Track targets for a drawing's or HTML layout's parts: `parts("pip", pip)("arm")`
 * or `parts("card", ui)("cta")` autocompletes the element ids.
 */
export function parts<N extends string, const S extends string = string, Id extends string = SvgIds<S>>(
  nodeId: N,
  _drawing?: S | SvgNode<Id> | HtmlNode<Id> | SvgFile<Id>,
): <P extends Id>(id: P) => `${N}#${P}` {
  return (id) => `${nodeId}#${id}`;
}

/** The ids in SVG markup, in document order. */
export function svgIds(markup: string): string[] {
  return idAttributes(markup).filter(([tag]) => !DEFS.has(tag)).map(([, id]) => id);
}

// Ids on these aren't drawn parts.
const DEFS = new Set(["linearGradient", "radialGradient", "stop", "clipPath", "mask", "filter", "pattern", "style", "defs"]);

function readSvg(path: string): string {
  const fs = (globalThis as { process?: { getBuiltinModule?: (m: string) => unknown } }).process?.getBuiltinModule?.(
    "node:fs",
  ) as { readFileSync(p: string, e: string): string } | undefined;
  if (!fs) throw new Error(`svg(file("${path}")): files can only be read in Node; pass the markup string instead`);
  try {
    return fs.readFileSync(path, "utf8");
  } catch (err) {
    if (path.includes("%")) return fs.readFileSync(decodeURIComponent(path), "utf8");
    throw err;
  }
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
  for (const id of overrides) {
    // Generated limb nodes: `<bone>.joint1`, `<bone>.base`, `<bone>.rest`, `<bone>.shape`.
    const gen = /^(.+)\.(joint[1-9]\d*|base|rest|shape)$/.exec(id);
    if (gen && rig[gen[1]!]) {
      const k = gen[2]!.startsWith("joint") ? Number(gen[2]!.slice(5)) : 0;
      const n = rig[gen[1]!]!.joints?.length ?? 0;
      if (k > n) throw new Error(`svg: \`with\` part "${id}": bone "${gen[1]}" has ${n} joint${n === 1 ? "" : "s"}`);
      continue;
    }
    known(id, "`with` part");
  }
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

// ------------------------------------------------------------------ rigging

/*
 * Goals drive the rig: put `ik` on a chain's end (an ankle, a wrist), key an
 * empty goal node, and the engine turns the bones so the end reaches it.
 * `plant` holds a goal still while a foot is down; `walk()` keys the goals.
 *
 *   nodes: {
 *     footL: goal([-0.2, -1.6], { plant: [[0, 0.3]] }),
 *     hero: limb(svg(art, { bones }), "legL", { target: "footL", bend: "ccw" }),
 *   }
 */

/** An empty goal node for `ik`, `aim` or `attach`, at `[x, y]` (or `[x, y, z]`). */
export function goal(at: Vec2 | Vec3, options: Omit<Node, "transform"> = {}): Node {
  return { ...options, transform: { position: [at[0], at[1], at[2] ?? 0] } };
}

/** An `ik` block for a chain's end node: reach `target` (`chain` 2 by default). */
export function ik(target: string, options: Omit<Ik, "target"> = {}): Ik {
  return { target, ...options };
}

/**
 * Wire an SVG limb (a bone with `joints`) to reach `target`: adds `ik` on
 * its last joint, turning the part and every joint before the last.
 * Returns a copy of the drawing node.
 */
export function limb<Id extends string>(
  drawing: SvgNode<Id>,
  part: NoInfer<Id>,
  options: Omit<Ik, "chain"> & { chain?: number },
): SvgNode<Id> {
  const joints = drawing.svg.bones?.[part]?.joints?.length ?? 0;
  if (joints < 1) throw new Error(`limb: bone "${part}" has no joints; give it \`joints\` in svg(..., { bones })`);
  const end = `${part}.joint${joints}`;
  const prev = (drawing.with ?? {})[end] ?? {};
  return { ...drawing, with: { ...(drawing.with ?? {}), [end]: { ...prev, ik: { chain: joints, ...options } } } };
}

/** Move with `to` as if parented to it (a spear in a hand, a hand on an oar). */
export function attach(to: string, options: Omit<Attach, "to"> = {}): Constraint {
  return { attach: { to, ...options } };
}

/** Turn so the node's +x (or `axis`) points at `at`. */
export function aim(at: string, options: Omit<Aim, "at"> = {}): Constraint {
  return { aim: { at, ...options } };
}

/** Turn in 3D so the node's +z (or `axis`) points at `at`, keeping its up axis toward `up` (default +y). */
export function lookAt(at: string, options: Omit<LookAt, "at"> = {}): Constraint {
  return { look_at: { at, ...options } };
}

/** Clamp the node's turn relative to its parent to `[min, max]` degrees. */
export function limit(rotation: [number, number], options: Omit<Limit, "rotation"> = {}): Constraint {
  return { limit: { rotation, ...options } };
}

/**
 * Follow-through: a copy of `track` that trails it by `delay` seconds and
 * overshoots by about `overshoot` (0..0.9) before settling. Point it at
 * another node with `target` (a spear tip, a plume, a sleeve).
 */
export function lag(track: Track, options: { delay?: number; overshoot?: number; target?: string } = {}): Track {
  const delay = options.delay ?? 0.08;
  const os = Math.min(Math.max(options.overshoot ?? 0.2, 1e-3), 0.9);
  const zeta = -Math.log(os) / Math.sqrt(Math.PI ** 2 + Math.log(os) ** 2);
  const stiffness = 170;
  return {
    ...track,
    target: options.target ?? track.target,
    keyframes: (track.keyframes ?? []).map((k) => ({ ...k, t: k.t + delay })),
    spring: { stiffness, damping: Math.round(2 * zeta * Math.sqrt(stiffness) * 100) / 100 },
  };
}

/** Which way a walk is seen. */
export type WalkView = "side" | "front" | "three-quarter";

/** Options for {@link walk}. */
export interface WalkOptions {
  /** Goal node ids for the left and right foot (the ankles' `ik` targets). Created by `walk()`. */
  feet: [string, string];
  /** Node that travels, bobs and sways (the character's root). */
  body: string;
  /** Body position at `start` (`[x, y]`; z is kept 0). */
  from: Vec2;
  /** Height of the ground the feet plant on at `start`. */
  ground: number;
  /** Seconds the walk starts (default 0). */
  start?: number;
  /** Seconds of walking. */
  duration: number;
  /** `side` (default) travels along x, `front` toward the camera (down the screen), `three-quarter` both. */
  view?: WalkView;
  /** +1 walks right (default), -1 left (side and three-quarter views). */
  direction?: 1 | -1;
  /** Step length in world units (default 0.5). */
  stride?: number;
  /** Steps per second (default 2). */
  cadence?: number;
  /** Fraction of each foot's cycle spent planted, 0.5..0.8 (default 0.62). */
  stance?: number;
  /**
   * Swing foot lift above its path between plants (default 0.3 x stride
   * side, 0.38 front, 0.35 three-quarter: front views need more to read
   * under an orthographic camera). IK bends the knee to follow.
   */
  lift?: number;
  /**
   * Front and three-quarter views: scale of the `ankles` at the top of each
   * swing (default 1.12), easing back to 1 by the strike, so the swing foot
   * reads as coming toward the camera. 1 turns it off; side views ignore it.
   */
  footScale?: number;
  /**
   * How long the passing pose (mid-swing, foot highest) lingers, 0..0.8
   * (default 0.35): the swing slows through the middle and speeds up at
   * lift-off and strike.
   */
  passHold?: number;
  /** Body drop at each contact (default 0.06 x stride). */
  bob?: number;
  /** Body sway toward the planted foot (default 0 in side view, 0.04 x stride otherwise). */
  sway?: number;
  /** Feet apart across the body (default 0.1 side, 0.35 front, 0.25 three-quarter). */
  spread?: number;
  /** Screen travel per world step in front views, 0..1 (default 0.3): approaching reads as moving down. */
  depth?: number;
  /** Shift the cycle by a fraction of a stride pair (default 0), for crowds. */
  phase?: number;
  /** Parts to swing opposite the feet (left, right arm), rotated about z (x in front view). */
  arms?: [string | undefined, string | undefined];
  /** Arm swing in degrees either way (default 18). */
  armSwing?: number;
  /** Nodes to check with `planted` (default: the foot goals), e.g. the ankles. */
  ankles?: [string, string];
}

/** What {@link walk} makes: spread `nodes` and `tracks` into the scene and pass `checks` to `checks()`. */
export interface Walk {
  nodes: Record<string, Node>;
  tracks: Record<string, Track>;
  checks: Check[];
  /** Plant windows per foot, `[start, end]` seconds. */
  plants: [Window[], Window[]];
  /** Whole swing windows per foot (lift-off to strike), for `expect(ankle).lifts(...)`. */
  swings: [Window[], Window[]];
}

/**
 * A walk: keys the two foot goals (planted during each contact, arcing
 * through each swing), the body's travel, bob and sway, and an arm
 * counter-swing. IK does the legs, so feet can't slide. Front and
 * three-quarter views fake depth by moving down the screen.
 */
export function walk(o: WalkOptions): Walk {
  const view = o.view ?? "side";
  const dir = o.direction ?? 1;
  const stride = o.stride ?? 0.5;
  const cadence = o.cadence ?? 2;
  const stance = Math.min(Math.max(o.stance ?? 0.62, 0.5), 0.8);
  const start = o.start ?? 0;
  const end = start + o.duration;
  const T = 2 / cadence;
  const depth = o.depth ?? 0.3;
  // Screen travel per world unit walked.
  const travel: Vec2 =
    view === "side" ? [dir, 0] : view === "front" ? [0, -depth] : [0.8 * dir, -0.6 * depth];
  const speed = stride * cadence;
  const lift = o.lift ?? (view === "side" ? 0.3 : view === "front" ? 0.38 : 0.35) * stride;
  const footScale = view === "side" ? 1 : (o.footScale ?? 1.12);
  const hold = Math.min(Math.max(o.passHold ?? 0.35, 0), 0.8);
  const bob = o.bob ?? 0.06 * stride;
  const sway = o.sway ?? (view === "side" ? 0 : 0.04 * stride);
  const spread = o.spread ?? (view === "side" ? 0.1 : view === "front" ? 0.35 : 0.25);
  const at = (t: number): Vec2 => {
    const d = speed * (t - start);
    return [o.from[0] + travel[0] * d, o.from[1] + travel[1] * d];
  };
  const r = (v: number) => Math.round(v * 1e4) / 1e4;
  const tracks: Record<string, Track> = {};
  const nodes: Record<string, Node> = {};
  const plants: [Window[], Window[]] = [[], []];
  const swings: [Window[], Window[]] = [[], []];
  const across = view === "side" ? 0 : 1;
  ([0, 1] as const).forEach((k) => {
    const side = k === 0 ? -1 : 1;
    const off = (o.phase ?? 0) + k * 0.5;
    const keys: TypedKeyframe<Vec3>[] = [];
    const scale: TypedKeyframe<Vec3>[] = [];
    const foot = (t: number): Vec3 => {
      // Planted spot: under the body at mid-stance.
      const p = at(t);
      return [r(p[0] + side * (spread / 2) * across), r(o.ground + (p[1] - o.from[1])), 0];
    };
    const first = Math.floor(-off) - 1;
    for (let n = first; ; n++) {
      const strike = start + (n + off) * T;
      if (strike > end) break;
      const lift0 = strike + stance * T;
      const spot = foot(strike + (stance * T) / 2);
      const next = foot(strike + T + (stance * T) / 2);
      const a = Math.max(strike, start);
      const b = Math.min(lift0, end);
      if (b > a) {
        keys.push(key(r(a), spot, "linear"), key(r(b), spot, "linear"));
        plants[k].push([r(a), r(b)]);
        if (footScale !== 1) scale.push(key(r(a), [1, 1, 1], "linear"), key(r(b), [1, 1, 1], "linear"));
      }
      const strikeNext = lift0 + (1 - stance) * T;
      // Whole swings only: a cut-off one may end before its highest point.
      if (lift0 >= start && strikeNext <= end) swings[k].push([r(lift0), r(strikeNext)]);
      // Swing: ease across, arc up, lingering at the passing pose. In front
      // views the step toward the camera (down the screen) comes late, after
      // the foot has risen, so the lift reads.
      const steps = 12;
      for (let s = 1; s < steps; s++) {
        const u = s / steps;
        const t = lift0 + u * (1 - stance) * T;
        if (t <= start || t >= end) continue;
        const v = u + (hold * Math.sin(2 * Math.PI * u)) / (2 * Math.PI);
        const e = v * v * (3 - 2 * v);
        const ey = across ? e * e : e;
        const h = Math.sin(Math.PI * v) * lift;
        keys.push(key(r(t), [r(spot[0] + (next[0] - spot[0]) * e), r(spot[1] + (next[1] - spot[1]) * ey + h), 0], "linear"));
        if (footScale !== 1) {
          const f = r(1 + (footScale - 1) * Math.sin(Math.PI * v));
          scale.push(key(r(t), [f, f, 1], "linear"));
        }
      }
    }
    keys.sort((x, y) => x.t - y.t);
    nodes[o.feet[k]] = goal(keys[0]?.value ?? [o.from[0], o.ground], { plant: plants[k] });
    tracks[`${o.feet[k]}.walk`] = track(o.feet[k], "position", keys);
    const ankle = o.ankles?.[k];
    if (ankle && scale.length) {
      scale.sort((x, y) => x.t - y.t);
      tracks[`${ankle}.step`] = track(ankle, "scale", scale);
    }
  });
  // Body: travel, a dip at each contact, sway toward the planted foot.
  const body: TypedKeyframe<Vec3>[] = [];
  const n = Math.ceil(o.duration * 12);
  for (let s = 0; s <= n; s++) {
    const t = start + (o.duration * s) / n;
    const c = ((t - start) / T - (o.phase ?? 0)) * 2 * Math.PI;
    const p = at(t);
    // Lowest in the middle of each double support, highest mid-stance.
    const dip = -bob * (0.5 + 0.5 * Math.cos(2 * (c - Math.PI * (stance - 0.5))));
    // Over the left foot at its mid-stance, the right half a cycle later.
    const lean = -sway * Math.cos(c - Math.PI * stance) * across;
    body.push(key(r(t), [r(p[0] + lean), r(p[1] + dip), 0], "linear"));
  }
  tracks[`${o.body}.walk`] = track(o.body, "position", body, { curve: "smooth" });
  // Arms swing against the feet.
  const swing = o.armSwing ?? 18;
  (o.arms ?? []).forEach((arm, k) => {
    if (!arm) return;
    const keys: TypedKeyframe<Vec3>[] = [];
    for (let s = 0; s <= n; s++) {
      const t = start + (o.duration * s) / n;
      const c = ((t - start) / T - (o.phase ?? 0)) * 2 * Math.PI + (k === 1 ? Math.PI : 0);
      // Back as the same-side foot strikes ahead.
      const a = r(view === "front" ? swing * Math.cos(c) : -swing * Math.cos(c) * dir);
      keys.push(key(r(t), view === "front" ? [a, 0, 0] : [0, 0, a], "linear"));
    }
    tracks[`${arm}.swing`] = track(arm, "rotation", keys, { curve: "smooth" });
  });
  const checks: Check[] = [];
  ([0, 1] as const).forEach((k) => {
    const id = (o.ankles ?? o.feet)[k];
    for (const w of plants[k]) if (w[1] - w[0] > 1e-3) checks.push(expect(id).planted({ during: w }));
  });
  return { nodes, tracks, checks, plants, swings };
}

/**
 * Several walkers out of step: `walk()` for each, with seeded jitter on
 * phase (fraction of a cycle), cadence and stride (fractions), merged.
 */
export function crowd(
  walkers: WalkOptions[],
  options: { jitter?: { phase?: number; cadence?: number; stride?: number }; seed?: number } = {},
): Walk {
  let seed = (options.seed ?? 1) >>> 0 || 1;
  const rand = () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return ((seed >>> 0) / 0xffffffff) * 2 - 1;
  };
  const j = options.jitter ?? { phase: 0.25, cadence: 0.05, stride: 0.05 };
  const out: Walk = { nodes: {}, tracks: {}, checks: [], plants: [[], []], swings: [[], []] };
  for (const w of walkers) {
    const one = walk({
      ...w,
      phase: (w.phase ?? 0) + rand() * (j.phase ?? 0),
      cadence: (w.cadence ?? 2) * (1 + rand() * (j.cadence ?? 0)),
      stride: (w.stride ?? 0.5) * (1 + rand() * (j.stride ?? 0)),
    });
    Object.assign(out.nodes, one.nodes);
    Object.assign(out.tracks, one.tracks);
    out.checks.push(...one.checks);
    out.plants[0].push(...one.plants[0]);
    out.plants[1].push(...one.plants[1]);
    out.swings[0].push(...one.swings[0]);
    out.swings[1].push(...one.swings[1]);
  }
  return out;
}

/** Finger names of a {@link HandRig}. */
export type Finger = "thumb" | "index" | "middle" | "ring" | "pinky";
/** Hand poses: `bend` degrees per finger (curl through each finger's joints). */
export type HandPose = "open" | "relaxed" | "fist" | "point" | "grip" | "pinch";
/** Finger parts (SVG bones with `joints`, or `skin` bones) that `bend` curls. */
export type HandRig = Partial<Record<Finger, string>>;
/** One pose at one time, for {@link hand}.tracks. */
export interface PoseKey {
  t: number;
  bends: Record<Finger, number>;
  /** Seconds to ease in from the previous pose (default 0.15). */
  blend: number;
}

const HAND_POSES: Record<HandPose, Record<Finger, number>> = {
  open: { thumb: 0, index: 0, middle: 0, ring: 0, pinky: 0 },
  relaxed: { thumb: 15, index: 20, middle: 28, ring: 34, pinky: 40 },
  fist: { thumb: 60, index: 100, middle: 100, ring: 100, pinky: 100 },
  point: { thumb: 50, index: 0, middle: 100, ring: 100, pinky: 100 },
  grip: { thumb: 45, index: 80, middle: 80, ring: 80, pinky: 80 },
  pinch: { thumb: 40, index: 50, middle: 15, ring: 20, pinky: 25 },
};

/** Hand poses as `bend` tracks: `hand.tracks(rig, [hand.pose("fist", 0), hand.pose("point", 1)])`. */
export const hand = {
  /** The six poses, `bend` degrees per finger. */
  poses: HAND_POSES,
  /** `name` at `t` seconds, eased in over `blend` seconds. */
  pose(name: HandPose, t: number, options: { blend?: number } = {}): PoseKey {
    return { t, bends: { ...HAND_POSES[name] }, blend: options.blend ?? 0.15 };
  },
  /** Blend two poses: 0 is `a`, 1 is `b`. */
  mix(a: HandPose, b: HandPose, amount: number): Record<Finger, number> {
    const out = { ...HAND_POSES[a] };
    for (const f of Object.keys(out) as Finger[]) out[f] += (HAND_POSES[b][f] - out[f]) * amount;
    return out;
  },
  /** `bend` tracks for each finger in `rig`, named `<part>.pose`. */
  tracks(rig: HandRig, keys: PoseKey[]): Record<string, Track> {
    const sorted = [...keys].sort((a, b) => a.t - b.t);
    const out: Record<string, Track> = {};
    for (const [f, part] of Object.entries(rig) as [Finger, string][]) {
      const k: TypedKeyframe<number>[] = [];
      sorted.forEach((p, i) => {
        if (i > 0 && p.blend > 0) k.push(key(Math.max(p.t - p.blend, sorted[i - 1]!.t), sorted[i - 1]!.bends[f]));
        k.push(key(p.t, p.bends[f]));
      });
      out[`${part}.pose`] = track(part, "bend", k);
    }
    return out;
  },
};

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
  /** Slides at most `tolPx` canvas pixels on screen (default 4): a planted foot. */
  planted(options?: DuringOptions & { tolPx?: number }): Check;
  /** An IK end sits on its goal `target`, within `tolPx` pixels (default 2). */
  reaches(target: string, options?: DuringOptions & { tolPx?: number }): Check;
  /** Keeps its offset from `to` as if parented to it, within `tolPx` pixels (default 2). */
  attachedTo(to: string, options?: DuringOptions & { tolPx?: number }): Check;
  /**
   * Rises on screen through `during` (one swing, lift-off to strike) by at
   * least `min`, a fraction of the frame height (default 0.02): a walk that
   * visibly lifts its feet. `walk()` returns the swing windows as `swings`.
   */
  lifts(options?: DuringOptions & { min?: number }): Check;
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
    planted: (o = {}) => ({ planted: clean({ node, during: o.during, tol_px: o.tolPx }) }),
    lifts: (o = {}) => ({ lifts: clean({ node, during: o.during, min: o.min }) }),
    reaches: (target, o = {}) => ({ reaches: clean({ node, target, during: o.during, tol_px: o.tolPx }) }),
    attachedTo: (to, o = {}) => ({ attached: clean({ node, to, during: o.during, tol_px: o.tolPx }) }),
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

// --------------------------------------------------- visual-language styles
// Line, shading, print, camera, surface and timing helpers inspired by
// Peter Gostev's `cpp-3d-styles` (MIT). All return plain JSON fragments.

export interface InkLinesOptions {
  /** Edge detector (`"depth_normal"` default, `"silhouette"`, `"crease"`, `"all"`, `"luma"`). */
  mode?: InkMode;
  /** Stroke opacity 0..1 (default `1`). */
  strength?: number;
  /** Stroke width in reference pixels at 1080p (default `2.0`). */
  width?: number;
  /** Silhouette & primary ink colour (default `"#141114"`). */
  color?: Color;
  /** Optional lighter/tinted colour for interior normal creases. */
  creaseColor?: Color;
  /** Relative depth jump threshold (default `0.06`). */
  depthThreshold?: number;
  /** Normal discontinuity threshold `1 - dot(n0, n1)` (default `0.38`). */
  normalThreshold?: number;
  /** Weight on interior creases relative to silhouettes 0..1 (default `0.7`). */
  crease?: number;
  /** Also outline where two distinct objects meet (default `true`). */
  objectId?: boolean;
  /** Also ink boundaries between distinct material IDs (default `false`). */
  materialId?: boolean;
  /** Minimum dihedral crease angle in degrees (`0..180`; overrides `normalThreshold` when > 0). */
  creaseAngle?: number;
  /** Nib pressure width modulation 0..1: thicker on underside, finer on top (default `0`). */
  pressure?: number;
}

/** Depth + normal + object-ID ink contours for `post.stylise`. */
export function inkLines(options: InkLinesOptions = {}): Stylise {
  const out: Stylise = {
    ink: options.strength ?? 1,
    ink_mode: options.mode ?? "depth_normal",
    ink_width: options.width ?? 2.0,
    ink_color: options.color ?? "#141114",
    ink_depth_threshold: options.depthThreshold ?? 0.06,
    ink_normal_threshold: options.normalThreshold ?? 0.38,
    ink_crease: options.crease ?? 0.7,
    ink_id: options.objectId ?? true,
    ink_pressure: options.pressure ?? 0,
  };
  if (options.materialId !== undefined) out.ink_material_id = options.materialId;
  if (options.creaseAngle !== undefined) out.ink_crease_angle = options.creaseAngle;
  if (options.creaseColor !== undefined) out.ink_color_crease = options.creaseColor;
  return out;
}

export interface CelOptions extends Cel {
  /** Base surface colour. */
  color?: Color;
  /** Inverted-hull outline thickness in world units (optional). */
  outline?: number;
  /** Inverted-hull outline colour (optional). */
  outlineColor?: Color;
  /** Flat-shaded per-triangle normals (great for low-poly cel). */
  flat?: boolean;
  /** Emissive colour & intensity (optional). */
  emissive?: Color;
  emissiveIntensity?: number;
  /** Roughness (default `0.9` for matte cel surfaces). */
  roughness?: number;
}

/**
 * Cel-shaded material combining explicit diffuse band thresholds / colour ramp,
 * hard specular cutoff, grazing rim light, and optional inverted-hull outline.
 */
export function cel(options: CelOptions = {}): Material {
  const {
    color,
    outline,
    outlineColor,
    flat,
    emissive,
    emissiveIntensity,
    roughness,
    ...celSpec
  } = options;
  const mat: Material = {
    shading: flat ? "flat" : "toon",
    roughness: roughness ?? 0.9,
    metalness: 0,
    cel: {
      thresholds: celSpec.thresholds ?? [0.184, 0.689],
      softness: celSpec.softness ?? 0.025,
      ...celSpec,
    },
  };
  if (color !== undefined) mat.color = color;
  if (outline !== undefined) {
    mat.outline = { width: outline, ...(outlineColor !== undefined ? { color: outlineColor } : {}) };
  }
  if (emissive !== undefined) mat.emissive = emissive;
  if (emissiveIntensity !== undefined) mat.emissive_intensity = emissiveIntensity;
  return mat;
}

/** Post-process stylisation preset for inked cel / anime / comic looks. */
export function celPost(
  options: InkLinesOptions & { boil?: number; boilFps?: number; paper?: number } = {},
): Stylise {
  const { boil, boilFps, paper, ...ink } = options;
  return {
    ...inkLines({ width: 2.2, pressure: 0.35, ...ink }),
    ...(boil !== undefined ? { boil } : {}),
    ...(boilFps !== undefined ? { boil_fps: boilFps } : {}),
    ...(paper !== undefined ? { paper } : {}),
  };
}

export interface HalftoneOptions {
  /** `"object"` (triplanar anchored to 3D forms), `"light"` (editorial angled dot screen), `"cmyk"`, or `"screen"`. */
  mode?: HalftoneMode;
  /** Blend strength 0..1 (default `0.85`). */
  strength?: number;
  /** Cell size in reference pixels (or inverse object frequency in `"object"` mode; default `6`). */
  scale?: number;
  /** Screen rotation in degrees (default `45`). */
  angle?: number;
  /** Explicit dot ink colour (default: darkened surface). */
  dotColor?: Color;
  /** Explicit paper background colour (default: surface colour). */
  paperColor?: Color;
}

/** Object-space, light-space, CMYK, or screen-space halftone for `post.stylise`. */
export function halftone(options: HalftoneOptions = {}): Stylise {
  const out: Stylise = {
    halftone: options.strength ?? 0.85,
    halftone_mode: options.mode ?? "light",
    halftone_scale: options.scale ?? 6,
    halftone_angle: options.angle ?? 45,
  };
  if (options.dotColor !== undefined) out.halftone_dot_color = options.dotColor;
  if (options.paperColor !== undefined) out.halftone_paper_color = options.paperColor;
  return out;
}

/** Risograph 2- or 3-drum spot-colour overprint with plate misregistration for `post.stylise`. */
export function riso(options: Partial<Riso> & { paperTexture?: number } = {}): Stylise {
  const { paperTexture, ...spec } = options;
  return {
    paper: paperTexture ?? 0.35,
    riso: {
      paper: spec.paper ?? "#faf5db",
      ink_a: spec.ink_a ?? "#2a52be",
      offset_a: spec.offset_a ?? [-2.2, 1.1],
      ink_b: spec.ink_b ?? "#d93678",
      offset_b: spec.offset_b ?? [2.4, -1.2],
      overprint: spec.overprint ?? 1.08,
      grain: spec.grain ?? 0.38,
      ...(spec.ink_c !== undefined ? { ink_c: spec.ink_c } : {}),
      ...(spec.offset_c !== undefined ? { offset_c: spec.offset_c } : {}),
    },
  };
}

export interface OneBitDitherOptions {
  /** Ink colour for dark dots (default `"#0c1218"`). */
  ink?: Color;
  /** Paper colour for lit dots (default `"#f4f1e6"`). */
  paper?: Color;
  /** Dither cell pixel size (default `2`). */
  scale?: number;
  /** 4×4 or 8×8 Bayer matrix (default `8`). */
  matrix?: 4 | 8;
  /** Luminance bias `-0.5..0.5` (default `0`). */
  bias?: number;
  /** Strength 0..1 (default `1`). */
  strength?: number;
}

/** Strictly 2-colour ordered Bayer dithering (classic Macintosh / lighthouse style). */
export function oneBitDither(options: OneBitDitherOptions = {}): Stylise {
  const mode: DitherMode = options.matrix === 4 ? "one_bit_bayer4" : "one_bit_bayer8";
  return {
    dither: options.strength ?? 1,
    dither_mode: mode,
    dither_scale: options.scale ?? 2,
    dither_ink: options.ink ?? "#0c1218",
    dither_paper: options.paper ?? "#f4f1e6",
    dither_bias: options.bias ?? 0,
  };
}

export interface BayerDitherOptions {
  /** Number of quantisation levels per channel (default `5`). */
  levels?: number;
  /** Dither cell pixel size (default `2`). */
  scale?: number;
  /** 4×4 or 8×8 Bayer matrix (default `4`). */
  matrix?: 4 | 8;
  /** Luminance bias `-0.5..0.5` (default `0`). */
  bias?: number;
  /** Strength 0..1 (default `1`). */
  strength?: number;
}

/** Multi-level ordered Bayer dithering for retro indexed-colour looks. */
export function bayerDither(options: BayerDitherOptions = {}): Stylise {
  const mode: DitherMode = options.matrix === 8 ? "bayer8" : "bayer4";
  return {
    posterize: options.levels ?? 5,
    dither: options.strength ?? 1,
    dither_mode: mode,
    dither_scale: options.scale ?? 2,
    dither_bias: options.bias ?? 0,
  };
}

export interface IsometricPixelCamOptions {
  /** World point framed at the centre of the viewport (default `[0, 0, 0]`). */
  target?: Vec3;
  /** Vertical world span visible in the viewport (default `12`). */
  height?: number;
  /** Distance from `target` along the isometric ray (default `40`). */
  distance?: number;
  /** Horizontal azimuth in degrees (default `45`, classic 3/4 isometric). */
  azimuth?: number;
  /** Elevation angle in degrees (default `35.264` true isometric; use `30` for 2:1 dimetric pixel art). */
  elevation?: number;
  near?: number;
  far?: number;
}

/** Orthographic isometric / 2:1 dimetric pixel-art camera. */
export function isometricPixelCam(options: IsometricPixelCamOptions = {}): Camera {
  const target = options.target ?? [0, 0, 0];
  const dist = options.distance ?? 40;
  const az = ((options.azimuth ?? 45) * Math.PI) / 180;
  const el = ((options.elevation ?? 35.264) * Math.PI) / 180;
  const ce = Math.cos(el);
  const pos: Vec3 = [
    target[0] + dist * ce * Math.sin(az),
    target[1] + dist * Math.sin(el),
    target[2] + dist * ce * Math.cos(az),
  ];
  return {
    projection: "orthographic",
    ortho_height: options.height ?? 12,
    position: pos,
    target,
    near: options.near ?? 0.5,
    far: options.far ?? dist * 4,
  };
}

export interface PixelArtPostOptions {
  /** Pixel block size in output pixels (default `3`). */
  size?: number;
  /** Supersamples per virtual pixel (default `1` for crisp pixel art). */
  supersample?: number;
  /** Internal depth-contour ink strength 0..1 (default `0.85`). */
  depthContour?: number;
  /** Relative depth jump threshold for internal contours (default `0.035`). */
  depthThreshold?: number;
  /** Contour ink colour (default `"#241918"`). */
  contourColor?: Color;
  /** Optional explicit palette of hex colours. */
  palette?: Color[];
  /** Colour quantisation levels per channel when no palette is supplied. */
  levels?: number;
  /** Ordered Bayer dithering between quantised palette entries 0..1. */
  dither?: number;
  /** Silhouette dark outline strength 0..1. */
  outline?: number;
}

/** Crisp pixel-art post pass with internal near-side depth contours. */
export function pixelArtPost(options: PixelArtPostOptions = {}): PixelArt {
  const out: PixelArt = {
    size: options.size ?? 3,
    supersample: options.supersample ?? 1,
    depth_contour: options.depthContour ?? 0.85,
    depth_threshold: options.depthThreshold ?? 0.035,
    contour_color: options.contourColor ?? "#241918",
  };
  if (options.palette !== undefined) out.palette = options.palette;
  if (options.levels !== undefined) out.levels = options.levels;
  if (options.dither !== undefined) out.dither = options.dither;
  if (options.outline !== undefined) out.outline = options.outline;
  return out;
}

/** Explicit 3-tone colour ramp `[shadow, mid, highlight]` for `cel({ ramp })`. */
export function threeToneRamp(shadow: Color, mid: Color, highlight: Color): Color[] {
  return [shadow, mid, highlight];
}

/** Hue-shifted pixel-art colour ramp `[shadow, mid, highlight]` from a base hex `#rrggbb`. */
export function pixelRamp(
  baseHex: Color,
  options: { shadow?: number; highlight?: number } = {},
): [Color, Color, Color] {
  const m = /^#?([0-9a-f]{6})$/i.exec(baseHex.trim());
  if (!m) return [baseHex, baseHex, baseHex];
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const sAmt = options.shadow ?? 0.42;
  const hAmt = options.highlight ?? 0.34;
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const hex = (rr: number, gg: number, bb: number): Color =>
    `#${[clamp(rr), clamp(gg), clamp(bb)]
      .map((x) => x.toString(16).padStart(2, "0"))
      .join("")}`;
  const shadow = hex(r * (1 - sAmt) + 18 * sAmt, g * (1 - sAmt) + 16 * sAmt, b * (1 - sAmt * 0.72) + 46 * sAmt);
  const highlight = hex(r + (255 - r) * hAmt, g + (248 - g) * hAmt * 0.92, b + (222 - b) * hAmt * 0.72);
  return [shadow, `#${m[1].toLowerCase()}` as Color, highlight];
}

export interface TiltShiftOptions {
  /** `[tx, ty]` screen-space tilt gradient (default `[0.06, 0.85]`). */
  tilt?: Vec2;
  /** `[cx, cy]` focus-band centre in UV `0..1` (default `[0.5, 0.52]`). */
  center?: Vec2;
  /** World-space focus plane normal (overrides screen-space tilt if given). */
  planeNormal?: Vec3;
  /** Focus distance along camera forward axis (default `12`). */
  distance?: number;
  /** Sharp in-focus half-band width `0..1` (default `0.09`). */
  range?: number;
  /** Aperture intensity (default `2.2`). */
  aperture?: number;
  /** Maximum bokeh blur radius as fraction of screen height `0..0.08` (default `0.042`). */
  maxBlur?: number;
}

/** Miniature tilt-shift depth of field for `post.dof`. */
export function tiltShift(options: TiltShiftOptions = {}): Dof {
  const out: Dof = {
    distance: options.distance ?? 12,
    aperture: options.aperture ?? 2.2,
    range: options.range ?? 0.09,
    max_blur: options.maxBlur ?? 0.042,
    tilt: options.tilt ?? [0.06, 0.85],
    tilt_center: options.center ?? [0.5, 0.52],
  };
  if (options.planeNormal !== undefined) out.plane_normal = options.planeNormal;
  return out;
}

/** Depth-occluded hidden-line wireframe or engineering blueprint material. */
export function hiddenLine(options: Partial<HiddenLine> = {}): Material {
  return {
    hidden_line: {
      mode: options.mode ?? "grid",
      color: options.color ?? "#1a1715",
      fill: options.fill ?? "#f7f4ec",
      divisions: options.divisions ?? [16, 10],
      width: options.width ?? 1.35,
      glow: options.glow ?? 0,
      ...(options.back_color !== undefined ? { back_color: options.back_color } : {}),
      ...(options.dash !== undefined ? { dash: options.dash } : {}),
    },
  };
}

/** Engineering blueprint material: white surface lines + dashed ice-blue occluded back lines on cobalt blue. */
export function blueprintMaterial(options: Partial<HiddenLine> = {}): Material {
  return hiddenLine({
    mode: "blueprint",
    color: "#ffffff",
    fill: "#0d4a8e",
    back_color: "#8cc2f8",
    divisions: [16, 8],
    width: 1.45,
    glow: 1.0,
    dash: [7, 5],
    ...options,
  });
}

export interface WetStreetOptions {
  /** Base wet asphalt colour (default `"#11151d"`). */
  color?: Color;
  /** Surface roughness (default `0.14`). */
  roughness?: number;
  /** Vertical anisotropy stretch of streetlamp/neon reflections (default `1.9`). */
  roughnessStretch?: number;
  /** Raindrop concentric ripple intensity `0..2` (default `1.0`). */
  ripples?: number;
  /** Puddle coverage `0..1` (default `0.65`). */
  puddles?: number;
  /** Base wave chop `0..1` (default `0.06`). */
  waves?: number;
  /** Planar reflection strength `0..1` (default `1.0`). */
  reflect?: number;
  /** Ripple/wave animation speed (default `1.0`). */
  speed?: number;
}

/** Wet nocturnal street material with roughness-stretched planar reflections & raindrop ripples. */
export function wetStreet(options: WetStreetOptions = {}): Material {
  return {
    color: options.color ?? "#11151d",
    roughness: options.roughness ?? 0.14,
    metalness: 0.05,
    water: {
      waves: options.waves ?? 0.06,
      scale: 1.4,
      speed: options.speed ?? 1.0,
      reflect: options.reflect ?? 1.0,
      roughness_stretch: options.roughnessStretch ?? 1.9,
      ripples: options.ripples ?? 1.0,
      puddles: options.puddles ?? 0.65,
    },
  };
}

/** Spread onto `Timeline` or `Track` to step playback at `fps` (default 12 fps = on twos at 24 fps). */
export function onTwos(fps = 12): { hold_fps: number } {
  return { hold_fps: fps };
}

/** Spread onto `Stylise` for hand-drawn line boil at `fps` (default 8 fps). */
export function lineBoil(fps = 8, amount = 0.35): Pick<Stylise, "boil" | "boil_fps"> {
  return { boil: amount, boil_fps: fps };
}

export interface AmbientOcclusionOptions {
  /** Occlusion darkening strength `0..2` (default `0.75`). */
  strength?: number;
  /** World-space sampling radius in metres (default `0.6`). */
  radius?: number;
  /** Normal-plane bias `0..0.5` (default `0.04`). */
  bias?: number;
  /** Falloff curve exponent `0.5..4` (default `1.5`). */
  power?: number;
  /** Screen-space contact shadows toward the key light `0..1` (default `0.5`). */
  contactShadows?: number;
  /** World-space contact shadow ray length in metres (default `0.45`). */
  contactLength?: number;
}

/** Screen-space GTAO and contact shadows (`post.ao`: native, WebGL2 and `print` builds). */
export function ambientOcclusion(options: AmbientOcclusionOptions = {}): Ao {
  return {
    strength: options.strength ?? 0.75,
    radius: options.radius ?? 0.6,
    bias: options.bias ?? 0.04,
    power: options.power ?? 1.5,
    contact_shadows: options.contactShadows ?? 0.5,
    contact_length: options.contactLength ?? 0.45,
  };
}

export interface SoftShadowsOptions {
  /** Area-light radius for PCSS soft penumbras `0..16` (default `2.5`). */
  lightSize?: number;
  /** Blur multiplier `0..8` (default `1.2`). */
  softness?: number;
  /** Shadow darkness `0..1` (default `0.85`). */
  strength?: number;
  /** Cascade count `0..4`. */
  cascades?: number;
  /** Cascade reach distance. */
  distance?: number;
}

/** PCSS soft penumbra shadow configuration (`lighting.shadows`, `print` builds). */
export function softShadows(options: SoftShadowsOptions = {}): Shadows {
  const out: Shadows = {
    softness: options.softness ?? 1.2,
    strength: options.strength ?? 0.85,
    light_size: options.lightSize ?? 2.5,
  };
  if (options.cascades !== undefined) out.cascades = options.cascades;
  if (options.distance !== undefined) out.distance = options.distance;
  return out;
}

export interface AtmosphericFogOptions {
  /** Fog / mist colour. */
  color?: Color;
  /** Optical density `0..1` (default `0.08`). */
  density?: number;
  /** World Y where height mist is at full density. */
  height?: number;
  /** Metres above `height` over which mist fades (default `2.0`). */
  heightFalloff?: number;
  /** Distance from camera where fog begins in metres. */
  start?: number;
  /** Maximum fog opacity `0..1` (default `0.85`). */
  maxOpacity?: number;
  /** Point/spot light scatter `0..10`. */
  scatter?: number;
  /** Volumetric directional light shafts `0..5`. */
  shafts?: number;
  /** Tint colour for volumetric shafts. */
  shaftColor?: Color;
  /** Henyey-Greenstein Mie forward-scattering anisotropy `-0.9..0.95` (default `0.65`). */
  anisotropy?: number;
}

/** Height-band mist and volumetric light shafts (`environment.fog`, `print` builds). */
export function atmosphericFog(options: AtmosphericFogOptions = {}): Fog {
  const out: Fog = {
    density: options.density ?? 0.08,
  };
  if (options.color !== undefined) out.color = options.color;
  if (options.height !== undefined) {
    out.height = options.height;
    out.height_falloff = options.heightFalloff ?? 2.0;
  } else if (options.heightFalloff !== undefined) {
    out.height_falloff = options.heightFalloff;
  }
  if (options.start !== undefined) out.start = options.start;
  if (options.maxOpacity !== undefined) out.max_opacity = options.maxOpacity;
  if (options.scatter !== undefined) out.scatter = options.scatter;
  if (options.shafts !== undefined) out.shafts = options.shafts;
  if (options.shaftColor !== undefined) out.shaft_color = options.shaftColor;
  if (options.anisotropy !== undefined) out.anisotropy = options.anisotropy;
  return out;
}

export interface ColorGradeOptions {
  contrast?: number;
  saturation?: number;
  temperature?: number;
  tint?: number;
  shadows?: Color;
  highlights?: Color;
  split?: number;
  splitBalance?: number;
  lift?: Vec3;
  gamma?: Vec3;
  gain?: Vec3;
  lut?: LutPreset;
  lutStrength?: number;
}

/** Filmic colour grade with ASC-CDL lift/gamma/gain, split-tone balance, and 3D LUT presets (`post.grade`). */
export function colorGrade(options: ColorGradeOptions = {}): Grade {
  const out: Grade = {
    contrast: options.contrast ?? 1.0,
    saturation: options.saturation ?? 1.0,
    temperature: options.temperature ?? 0.0,
    tint: options.tint ?? 0.0,
    split: options.split ?? 0.3,
  };
  if (options.shadows !== undefined) out.shadows = options.shadows;
  if (options.highlights !== undefined) out.highlights = options.highlights;
  if (options.splitBalance !== undefined) out.split_balance = options.splitBalance;
  if (options.lift !== undefined) out.lift = options.lift;
  if (options.gamma !== undefined) out.gamma = options.gamma;
  if (options.gain !== undefined) out.gain = options.gain;
  if (options.lut !== undefined) out.lut = options.lut;
  if (options.lutStrength !== undefined) out.lut_strength = options.lutStrength;
  return out;
}


