/**
 * TSL-like nodes that compile to `custom_shader` WGSL slots.
 * Pure TypeScript — the lean wasm player never grows.
 *
 * @example
 * ```ts
 * import { mix, uv, time, sin, float, compileMaterial } from "@motion-sdk/shader";
 * const grass = compileMaterial({
 *   color: mix(float(0.2), float(0.8), uv().y),
 *   transmission: float(0.88),
 * });
 * // → { custom_shader: { color: "base=...", transmission: "sg_t=..." }, transmission: 0.88 }
 * ```
 */

export type WgslType = "f32" | "vec2" | "vec3" | "vec4";

export interface ShaderNode {
  readonly type: WgslType;
  /** Emit a WGSL expression. */
  emit(): string;
}

class Atom implements ShaderNode {
  type: WgslType;
  #expr: string;
  constructor(type: WgslType, expr: string) {
    this.type = type;
    this.#expr = expr;
  }
  emit() {
    return this.#expr;
  }
}

/** Swizzle `.x` / `.y` / `.z` / `.w` as a float. */
export const swizzle = (n: ShaderNode, axis: "x" | "y" | "z" | "w"): ShaderNode =>
  atom("f32", `(${n.emit()}).${axis}`);

const atom = (type: WgslType, expr: string): ShaderNode => new Atom(type, expr);

/** Scalar literal. */
export const float = (n: number): ShaderNode => atom("f32", formatNum(n));
/** vec3 literal from components or a CSS-like hex via components. */
export const vec3 = (x: number | ShaderNode, y?: number | ShaderNode, z?: number | ShaderNode): ShaderNode => {
  if (typeof x !== "number" && y === undefined) return cast(x, "vec3");
  return atom(
    "vec3",
    `vec3<f32>(${emit(x as ShaderNode | number)},${emit(y as ShaderNode | number)},${emit(z as ShaderNode | number)})`,
  );
};
export const vec2 = (x: number | ShaderNode, y: number | ShaderNode): ShaderNode =>
  atom("vec2", `vec2<f32>(${emit(x)},${emit(y)})`);

export const uv = (): ShaderNode => atom("vec2", "cs_uv(in.uv)");
export const time = (): ShaderNode => atom("f32", "cs_time()");
export const position = (): ShaderNode => atom("vec3", "cs_world(in.world_pos)");
export const normal = (): ShaderNode => atom("vec3", "cs_normal(n)");
export const viewDir = (): ShaderNode => atom("vec3", "cs_view(in.world_pos)");
export const sunDir = (): ShaderNode => atom("vec3", "cs_sun()");
/** Procedural sky sun colour × intensity (`frame.sky[4]`). */
export const sunColor = (): ShaderNode => atom("vec3", "cs_sun_color()");
export const cameraPos = (): ShaderNode => atom("vec3", "cs_cam()");

export const add = (a: ShaderNode | number, b: ShaderNode | number): ShaderNode =>
  bin("+", a, b);
export const sub = (a: ShaderNode | number, b: ShaderNode | number): ShaderNode =>
  bin("-", a, b);
export const mul = (a: ShaderNode | number, b: ShaderNode | number): ShaderNode =>
  bin("*", a, b);
export const div = (a: ShaderNode | number, b: ShaderNode | number): ShaderNode =>
  bin("/", a, b);

export const mix = (a: ShaderNode | number, b: ShaderNode | number, t: ShaderNode | number): ShaderNode => {
  const A = asNode(a);
  const B = asNode(b);
  const T = asNode(t);
  const ty = widen(A.type, B.type);
  return atom(ty, `mix(${castEmit(A, ty)},${castEmit(B, ty)},${castEmit(T, "f32")})`);
};

export const sin = (a: ShaderNode | number): ShaderNode =>
  atom("f32", `sin(${castEmit(asNode(a), "f32")})`);
export const cos = (a: ShaderNode | number): ShaderNode =>
  atom("f32", `cos(${castEmit(asNode(a), "f32")})`);
export const pow = (a: ShaderNode | number, e: ShaderNode | number): ShaderNode =>
  atom("f32", `pow(${castEmit(asNode(a), "f32")},${castEmit(asNode(e), "f32")})`);
export const saturate = (a: ShaderNode | number): ShaderNode =>
  atom("f32", `clamp(${castEmit(asNode(a), "f32")},0.0,1.0)`);
export const clamp = (a: ShaderNode | number, lo: number, hi: number): ShaderNode =>
  atom("f32", `clamp(${castEmit(asNode(a), "f32")},${formatNum(lo)},${formatNum(hi)})`);
export const smoothstep = (e0: number, e1: number, x: ShaderNode | number): ShaderNode =>
  atom("f32", `smoothstep(${formatNum(e0)},${formatNum(e1)},${castEmit(asNode(x), "f32")})`);
export const max = (a: ShaderNode | number, b: ShaderNode | number): ShaderNode =>
  atom("f32", `max(${castEmit(asNode(a), "f32")},${castEmit(asNode(b), "f32")})`);
export const min = (a: ShaderNode | number, b: ShaderNode | number): ShaderNode =>
  atom("f32", `min(${castEmit(asNode(a), "f32")},${castEmit(asNode(b), "f32")})`);
export const dot = (a: ShaderNode, b: ShaderNode): ShaderNode =>
  atom("f32", `dot(${a.emit()},${b.emit()})`);
export const normalize = (a: ShaderNode): ShaderNode => atom(a.type, `normalize(${a.emit()})`);

/** Cheap value-noise stand-in (hash of xz). */
export const noise = (coord: ShaderNode): ShaderNode => {
  const c = castEmit(coord, "vec2");
  return atom(
    "f32",
    `fract(sin(dot(${c},vec2<f32>(127.1,311.7)))*43758.5453)`,
  );
};

export interface MaterialHooks {
  displace?: ShaderNode;
  color?: ShaderNode;
  normal?: ShaderNode;
  emissive?: ShaderNode;
  transmission?: ShaderNode;
  alpha?: ShaderNode;
}

export interface CompiledMaterial {
  custom_shader: {
    displace?: string;
    color?: string;
    normal?: string;
    emissive?: string;
    transmission?: string;
    alpha?: string;
  };
  /** Convenience: also set material.transmission when the slot is a constant. */
  transmission?: number;
}

/** Compile hook nodes to `custom_shader` WGSL assign statements. */
export function compileMaterial(hooks: MaterialHooks): CompiledMaterial {
  const custom_shader: CompiledMaterial["custom_shader"] = {};
  let transmission: number | undefined;
  if (hooks.displace) custom_shader.displace = `disp=${castEmit(hooks.displace, "vec3")}`;
  if (hooks.color) custom_shader.color = `base=${castEmit(hooks.color, "vec3")}`;
  if (hooks.normal) custom_shader.normal = `n=normalize(${castEmit(hooks.normal, "vec3")})`;
  if (hooks.emissive) custom_shader.emissive = `emissive=${castEmit(hooks.emissive, "vec3")}`;
  if (hooks.transmission) {
    custom_shader.transmission = `sg_t=${castEmit(hooks.transmission, "f32")}`;
    const lit = hooks.transmission.emit();
    if (/^-?\d+(\.\d+)?$/.test(lit)) transmission = Number(lit);
  }
  if (hooks.alpha) custom_shader.alpha = `opacity=${castEmit(hooks.alpha, "f32")}`;
  return transmission !== undefined ? { custom_shader, transmission } : { custom_shader };
}

/** Compile a full-screen post body that assigns `color`. */
export function compilePostPass(
  name: string,
  body: ShaderNode,
  order = 0,
): { name: string; order: number; wgsl: string } {
  return {
    name,
    order,
    wgsl: `color=${castEmit(body, "vec3")}`,
  };
}

function emit(n: ShaderNode | number): string {
  return typeof n === "number" ? formatNum(n) : n.emit();
}
function asNode(n: ShaderNode | number): ShaderNode {
  return typeof n === "number" ? float(n) : n;
}
function formatNum(n: number): string {
  if (Number.isInteger(n)) return `${n}.0`;
  return String(n);
}
function widen(a: WgslType, b: WgslType): WgslType {
  const rank = { f32: 1, vec2: 2, vec3: 3, vec4: 4 } as const;
  return rank[a] >= rank[b] ? a : b;
}
function cast(n: ShaderNode, ty: WgslType): ShaderNode {
  if (n.type === ty) return n;
  return atom(ty, castEmit(n, ty));
}
function castEmit(n: ShaderNode, ty: WgslType): string {
  if (n.type === ty) return n.emit();
  if (ty === "f32") return `(${n.emit()}).x`;
  if (n.type === "f32") {
    if (ty === "vec2") return `vec2<f32>(${n.emit()})`;
    if (ty === "vec3") return `vec3<f32>(${n.emit()})`;
    return `vec4<f32>(${n.emit()})`;
  }
  return n.emit();
}
function bin(op: string, a: ShaderNode | number, b: ShaderNode | number): ShaderNode {
  const A = asNode(a);
  const B = asNode(b);
  const ty = widen(A.type, B.type);
  return atom(ty, `(${castEmit(A, ty)}${op}${castEmit(B, ty)})`);
}
