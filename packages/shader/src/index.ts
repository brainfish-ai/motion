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

// ------------------------------------------------ zero-wasm post presets

export interface PostPassPreset {
  name: string;
  order: number;
  stage: "hdr" | "post";
  params?: number[];
  texture?: string;
  needs_gbuf?: boolean;
  wgsl: string;
}

export interface GlitchPostOptions {
  /** Overall glitch intensity 0..1 (default `0.85`). */
  amount?: number;
  /** Horizontal RGB chromatic shift in UV units (default `0.022`). */
  chromaShift?: number;
  /** Number of horizontal glitch bands / rows (default `36`). */
  bands?: number;
  /** Subtle CRT scanline darkness 0..1 (default `0.18`). */
  scanlines?: number;
  /** Glitch jump rate in Hz (default `12`). */
  rate?: number;
  /** Optional time window `[startSec, endSec]` during which the glitch bursts (default always on). */
  burstWindow?: [number, number];
  /** Optional pass order (default `10`). */
  order?: number;
}

/** Time-driven digital glitch post pass (`stage: "post"`, zero wasm bytes). */
export function glitchPost(options: GlitchPostOptions = {}): PostPassPreset {
  const amt = options.amount ?? 0.85;
  const shift = options.chromaShift ?? 0.022;
  const bands = options.bands ?? 36;
  const scan = options.scanlines ?? 0.18;
  const rate = options.rate ?? 12;
  const bStart = options.burstWindow ? options.burstWindow[0] : -1;
  const bEnd = options.burstWindow ? options.burstWindow[1] : -1;
  return {
    name: "glitch",
    order: options.order ?? 10,
    stage: "post",
    params: [amt, shift, bands, scan, rate, bStart, bEnd],
    wgsl: `
let t_now = post_u.timing.x;
let b_s = post_u.p1.y;
let b_e = post_u.p1.z;
var env = 1.0;
if (b_e > b_s && b_e > 0.0) {
  let mid = 0.5 * (b_s + b_e);
  let half_w = max(0.5 * (b_e - b_s), 0.15);
  let d = abs(t_now - mid) / half_w;
  env = 1.0 - smoothstep(0.45, 1.05, d);
}
let amt = post_u.p0.x * env;
let chroma = post_u.p0.y * amt;
let nbands = max(post_u.p0.z, 4.0);
let scan = post_u.p0.w * (0.25 + 0.75 * env);
let rate = max(post_u.p1.x, 1.0);
let tstep = floor(t_now * rate);
let band = floor(uv.y * nbands);
let row = floor(uv.y * post_u.size.y * 0.5);
let h_band = fract(sin(band * 127.1 + tstep * 311.7) * 43758.5453);
let h_fine = fract(sin(row * 269.5 + tstep * 183.3) * 43758.5453);
let h_burst = fract(sin(floor(uv.y * 9.0) * 91.7 + tstep * 73.1) * 43758.5453);
var dx = 0.0;
if (h_band > 0.72) {
  dx = dx + (h_band - 0.86) * 0.24 * amt;
}
if (h_burst > 0.84) {
  dx = dx + (fract(h_burst * 17.3) - 0.5) * 0.14 * amt;
}
if (h_fine > 0.94) {
  dx = dx + (h_fine - 0.97) * 0.35 * amt;
}
let uv_g = vec2<f32>(clamp(uv.x + dx, 0.0, 1.0), uv.y);
let split = chroma * (0.45 + 1.35 * step(0.66, h_band) + 0.9 * step(0.86, h_burst));
let r_c = pp_sample(vec2<f32>(clamp(uv_g.x + split, 0.0, 1.0), uv_g.y)).r;
let g_c = pp_sample(uv_g).g;
let b_c = pp_sample(vec2<f32>(clamp(uv_g.x - split * 1.15, 0.0, 1.0), uv_g.y)).b;
var out_c = vec3<f32>(r_c, g_c, b_c);
if (amt > 0.15 && h_band > 0.93 && fract(uv.x * 5.0 + h_band * 7.0) > 0.58) {
  let tint = select(vec3<f32>(0.05, 0.95, 1.0), vec3<f32>(1.0, 0.1, 0.35), h_fine > 0.5);
  out_c = mix(out_c, tint, 0.55 * amt);
}
let sl = 1.0 - scan * (0.5 + 0.5 * sin(uv.y * post_u.size.y * 3.14159));
color = out_c * sl;
`.trim(),
  };
}

export interface AsciiPostOptions {
  /** Character grid columns across the frame width (default `160`). */
  cols?: number;
  /** Colour saturation multiplier: `1.25` vivid full-colour ASCII, `0.0` monochrome (default `1.25`). */
  color?: number;
  /** Contrast / brightness boost for glyphs (default `1.35`). */
  boost?: number;
  /** Background darkness RGB `0..1` (default `[0.01, 0.015, 0.02]`). */
  bg?: [number, number, number];
  /** Monochrome tint RGB `0..1` used when `color === 0` (default `[0.25, 1.0, 0.55]`). */
  tint?: [number, number, number];
  /** Optional pass order (default `20`). */
  order?: number;
}

/** Procedural 5×7 monospace bitmap ASCII renderer with sub-cell feature preservation (`stage: "post"`, zero wasm bytes). */
export function asciiPost(options: AsciiPostOptions = {}): PostPassPreset {
  const cols = options.cols ?? 160;
  const sat = options.color ?? 1.25;
  const boost = options.boost ?? 1.35;
  const bg = options.bg ?? [0.01, 0.015, 0.02];
  const tint = options.tint ?? [0.25, 1.0, 0.55];
  return {
    name: "ascii",
    order: options.order ?? 20,
    stage: "post",
    params: [cols, sat, boost, bg[0], bg[1], bg[2], tint[0], tint[1]],
    wgsl: `
let cols = max(post_u.p0.x, 24.0);
let aspect = post_u.size.x / max(post_u.size.y, 1.0);
let rows = max(floor(cols / aspect * 0.62), 16.0);
let grid = vec2<f32>(cols, rows);
let cell = floor(uv * grid);
let sub = fract(uv * grid);
let step_uv = vec2<f32>(1.0) / grid;
let c0 = pp_sample((cell + vec2<f32>(0.5, 0.5)) / grid).rgb;
let c1 = pp_sample((cell + vec2<f32>(0.2, 0.25)) / grid).rgb;
let c2 = pp_sample((cell + vec2<f32>(0.8, 0.25)) / grid).rgb;
let c3 = pp_sample((cell + vec2<f32>(0.2, 0.75)) / grid).rgb;
let c4 = pp_sample((cell + vec2<f32>(0.8, 0.75)) / grid).rgb;
let c5 = pp_sample((cell + vec2<f32>(0.5, 0.15)) / grid).rgb;
let c6 = pp_sample((cell + vec2<f32>(0.5, 0.85)) / grid).rgb;
let avg_c = (c0 * 2.0 + c1 + c2 + c3 + c4 + c5 + c6) * 0.125;
let l_avg = dot(avg_c, vec3<f32>(0.2126, 0.7152, 0.0722));
var max_c = c0;
var max_l = dot(c0, vec3<f32>(0.2126, 0.7152, 0.0722));
let s1 = dot(c1, vec3<f32>(0.2126, 0.7152, 0.0722)); if (s1 > max_l) { max_l = s1; max_c = c1; }
let s2 = dot(c2, vec3<f32>(0.2126, 0.7152, 0.0722)); if (s2 > max_l) { max_l = s2; max_c = c2; }
let s3 = dot(c3, vec3<f32>(0.2126, 0.7152, 0.0722)); if (s3 > max_l) { max_l = s3; max_c = c3; }
let s4 = dot(c4, vec3<f32>(0.2126, 0.7152, 0.0722)); if (s4 > max_l) { max_l = s4; max_c = c4; }
let s5 = dot(c5, vec3<f32>(0.2126, 0.7152, 0.0722)); if (s5 > max_l) { max_l = s5; max_c = c5; }
let s6 = dot(c6, vec3<f32>(0.2126, 0.7152, 0.0722)); if (s6 > max_l) { max_l = s6; max_c = c6; }
// Preserve thin bright strokes (like cat whiskers) on dark backgrounds as crisp horizontal glyphs.
let is_thin = (max_l > 0.14) && (l_avg < max_l * 0.62);
let sample_c = select(avg_c, max_c, is_thin);
let lum = clamp(select(l_avg, max_l, is_thin) * post_u.p0.z, 0.0, 1.0);
let lvl = select(i32(clamp(floor(lum * 10.99), 0.0, 10.0)), 3, is_thin);
let gx = i32(floor(sub.x * 6.0));
let gy = i32(floor(sub.y * 8.0));
var bit = 0u;
if (gx < 5 && gy < 7) {
  let ry = min(gy, 5);
  var mask = 0u;
  if (lvl == 1) { mask = 0x00004000u; }      // .
  else if (lvl == 2) { mask = 0x00400400u; } // :
  else if (lvl == 3) { mask = 0x0001f000u; } // - (full horizontal whisker dash!)
  else if (lvl == 4) { mask = 0x003e0f80u; } // =
  else if (lvl == 5) { mask = 0x0047c400u; } // +
  else if (lvl == 6) { mask = 0x0151c540u; } // *
  else if (lvl == 7) { mask = 0x01151150u; } // x
  else if (lvl == 8) { mask = 0x00e8c620u; } // o
  else if (lvl == 9) { mask = 0x0a7f5f4au; } // #
  else if (lvl >= 10) { mask = 0x1b5f775bu; } // @
  let idx = u32(ry * 5 + gx);
  bit = (mask >> idx) & 1u;
}
let bg_c = vec3<f32>(post_u.p0.w, post_u.p1.x, post_u.p1.y);
let mono = vec3<f32>(post_u.p1.z, post_u.p1.w, 0.55) * (0.25 + 0.9 * lum);
let l0 = dot(sample_c, vec3<f32>(0.299, 0.587, 0.114));
let vivid = max(vec3<f32>(0.0), mix(vec3<f32>(l0), sample_c, post_u.p0.y)) * (0.35 + 0.95 * post_u.p0.z);
let fg_c = mix(mono, vivid, clamp(post_u.p0.y, 0.0, 1.0));
let fill_bg = select(bg_c + fg_c * 0.06, bg_c, is_thin);
color = select(fill_bg, fg_c, bit == 1u);
`.trim(),
  };
}

export interface BlueprintGridPostOptions {
  /** Grid minor cell size in pixels (default `24`). */
  minorPx?: number;
  /** Major grid stride in minor cells (default `4`). */
  majorStride?: number;
  /** Grid line opacity 0..1 (default `0.26`). */
  gridOpacity?: number;
  /** Border margin in pixels (default `20`). */
  marginPx?: number;
  /** Optional pass order (default `15`). */
  order?: number;
}

/** Technical engineering blueprint sheet overlay (`stage: "post"`, zero wasm bytes). */
export function blueprintGridPost(options: BlueprintGridPostOptions = {}): PostPassPreset {
  const minor = options.minorPx ?? 24;
  const stride = options.majorStride ?? 4;
  const opacity = options.gridOpacity ?? 0.26;
  const margin = options.marginPx ?? 20;
  return {
    name: "blueprint-grid",
    order: options.order ?? 15,
    stage: "post",
    needs_gbuf: true,
    params: [minor, stride, opacity, margin],
    wgsl: `
let minor = max(post_u.p0.x, 8.0);
let stride = max(post_u.p0.y, 2.0);
let gop = post_u.p0.z;
let margin = post_u.p0.w;
let px = uv * post_u.size.xy;
let depth = pp_local(uv).w;
var out_c = color;
let ink = vec3<f32>(0.78, 0.91, 1.0);
if (depth <= 0.0001) {
  let m0 = abs(fract(px / minor + 0.5) - 0.5) * minor;
  let m1 = abs(fract(px / (minor * stride) + 0.5) - 0.5) * (minor * stride);
  let g_min = 1.0 - smoothstep(0.45, 1.15, min(m0.x, m0.y));
  let g_maj = 1.0 - smoothstep(0.65, 1.35, min(m1.x, m1.y));
  out_c = mix(out_c, ink, max(g_min * gop * 0.55, g_maj * gop * 1.15));
}
let has_frame = step(0.5, margin);
let d_edge = min(min(px.x, post_u.size.x - px.x), min(px.y, post_u.size.y - px.y));
let b_outer = 1.0 - smoothstep(0.5, 1.4, abs(d_edge - margin));
let b_inner = 1.0 - smoothstep(0.5, 1.3, abs(d_edge - (margin + 5.0)));
let in_frame = step(margin, px.x) * step(px.x, post_u.size.x - margin) * step(margin, px.y) * step(px.y, post_u.size.y - margin);
let bx = post_u.size.x - margin - 180.0;
let by = post_u.size.y - margin - 52.0;
let tb_h = (1.0 - smoothstep(0.5, 1.3, abs(px.y - by))) * step(bx, px.x) * step(px.x, post_u.size.x - margin);
let tb_v = (1.0 - smoothstep(0.5, 1.3, abs(px.x - bx))) * step(by, px.y) * step(px.y, post_u.size.y - margin);
let tb_mid = (1.0 - smoothstep(0.5, 1.2, abs(px.y - (by + 24.0)))) * step(bx, px.x) * step(px.x, post_u.size.x - margin);
let line_a = has_frame * max(max(b_outer * 0.72, b_inner * 0.35 * in_frame), max(max(tb_h, tb_v), tb_mid * 0.6) * 0.7);
color = mix(out_c, vec3<f32>(0.92, 0.97, 1.0), line_a);
`.trim(),
  };
}

export interface InkWashPostOptions {
  /** Paper tooth strength 0..1 (default `0.45`). */
  paper?: number;
  /** Wet sumi-e bleed radius in pixels (default `1.8`). */
  bleed?: number;
  /** Optional pass order (default `18`). */
  order?: number;
}

/** Xuan rice-paper fibre & soft sumi-e ink bleed post pass (`stage: "post"`, zero wasm bytes). */
export function inkWashPost(options: InkWashPostOptions = {}): PostPassPreset {
  const paper = options.paper ?? 0.45;
  const bleed = options.bleed ?? 1.8;
  return {
    name: "ink-wash",
    order: options.order ?? 18,
    stage: "post",
    params: [paper, bleed],
    wgsl: `
let paper = post_u.p0.x;
let r = post_u.p0.y * post_u.size.zw;
let c0 = color;
let c1 = pp_sample(uv + vec2<f32>(r.x, 0.0)).rgb;
let c2 = pp_sample(uv - vec2<f32>(r.x, 0.0)).rgb;
let c3 = pp_sample(uv + vec2<f32>(0.0, r.y)).rgb;
let c4 = pp_sample(uv - vec2<f32>(0.0, r.y)).rgb;
let avg = (c0 * 2.0 + c1 + c2 + c3 + c4) / 6.0;
let l0 = dot(c0, vec3<f32>(0.299, 0.587, 0.114));
let la = dot(avg, vec3<f32>(0.299, 0.587, 0.114));
let edge_pool = clamp((la - l0) * 1.4, 0.0, 0.25);
let px = uv * post_u.size.xy;
let f1 = fract(sin(dot(floor(px * vec2<f32>(0.25, 1.0)), vec2<f32>(127.1, 311.7))) * 43758.5453);
let f2 = fract(sin(dot(floor(px * vec2<f32>(1.0, 0.2)), vec2<f32>(269.5, 183.3))) * 43758.5453);
let tooth = ((f1 + f2) * 0.5 - 0.5) * 0.14 * paper;
let warm = vec3<f32>(0.97, 0.945, 0.89);
var out_c = mix(c0, avg, 0.35) * (1.0 - edge_pool);
out_c = out_c * (1.0 + tooth) * mix(vec3<f32>(1.0), warm, paper * 0.4);
color = max(out_c, vec3<f32>(0.0));
`.trim(),
  };
}


