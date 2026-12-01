// SVG drawings: `svg()` nodes, typed part ids, rigs and part targets.
import type { Node, Svg, SvgBone, Vec2 } from "./generated.ts";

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
export interface Bone<Id extends string = string> extends Omit<SvgBone, "parent" | "pivot"> {
  pivot?: Vec2;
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
  const { width, anchor, material, bones, with: overrides, ...node } = options;
  checkRig(markup, (bones ?? {}) as Record<string, Bone>, Object.keys(overrides ?? {}));
  const spec: Svg = { src: markup };
  if (width !== undefined) spec.width = width;
  if (anchor !== undefined) spec.anchor = anchor;
  if (material !== undefined) spec.material = material;
  if (bones && Object.keys(bones).length) spec.bones = bones as Record<string, SvgBone>;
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

function checkRig(markup: string, rig: Record<string, Bone>, overrides: string[]): void {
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
    if (bone.pivot !== undefined && !(bone.pivot.length === 2 && bone.pivot.every(Number.isFinite))) {
      throw new Error(`svg: bone "${id}" has a bad pivot ${JSON.stringify(bone.pivot)}; use [x, y] in viewBox units`);
    }
    const seen = new Set([id]);
    for (let up = bone.parent; up !== undefined; up = rig[up]?.parent) {
      if (seen.has(up)) throw new Error(`svg: bone "${id}" hangs from itself through "${up}"`);
      seen.add(up);
    }
  }
  for (const id of overrides) known(id, "`with` part");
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
