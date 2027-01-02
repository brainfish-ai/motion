// The CPU path tracer lights a scene only with its background colour and emissive
// surfaces, and reads material colours as linear light. This restates a compiled
// scene in those terms: lamps become emissive softboxes, unlit surfaces glow, and
// a second flat "guide" scene tells the denoiser where materials and sky are.

import type { SceneDocument, Vec3 } from "../engine/types";

export type Rgb = [number, number, number];

/** The background reaches a bounce ray this many times brighter than its colour. */
const ENV_GAIN = 1.92;
const SOFTBOX_DISTANCE = 60;
/** Half angle of a softbox seen from the scene. Wider is quieter, narrower casts crisper shadows. */
const SOFTBOX_ANGLE = (36 * Math.PI) / 180;
const KEY_GAIN = 1.65;
const FILL_GAIN = 1.1;
/** A softbox lower than this would sit behind whatever surrounds the scene. */
const LOWEST_SUN = (44 * Math.PI) / 180;
/** Small bright bulbs are found only by chance, which shows as stray specks. */
const BRIGHTEST_SURFACE = 1.6;
/** Seeing a translucent, unlit helper as a solid slab is worse than not seeing it. */
const SOLID_ENOUGH = 0.9;

export interface CompiledScene {
  nodes: Record<string, { transform?: Record<string, unknown>; mesh?: Record<string, unknown> & { material?: string }; [key: string]: unknown }>;
  materials: Record<string, Record<string, unknown>>;
  environment: Record<string, unknown>;
  lighting?: { lights?: Record<string, Record<string, Record<string, unknown>>> };
  camera: { position: Vec3; target: Vec3; fov?: number; [key: string]: unknown };
  [key: string]: unknown;
}

export interface SkyColors {
  zenith: Rgb;
  horizon: Rgb;
  ground: Rgb;
  /** Unit vector towards the key light, which the sky glows around. */
  sun: Vec3;
  glow: Rgb;
}

export interface Stage {
  beauty: CompiledScene;
  guide: CompiledScene;
  sky: SkyColors;
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

export function linearRgb(color: unknown, fallback = "#808080"): Rgb {
  const raw = typeof color === "string" && /^#[0-9a-f]{3,8}$/i.test(color) ? color.slice(1) : fallback.slice(1);
  const hex = raw.length < 6 ? [...raw].map((c) => c + c).join("") : raw;
  return [0, 2, 4].map((i) => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255)) as Rgb;
}

const byte = (v: number) =>
  Math.round(Math.min(1, Math.max(0, v)) * 255)
    .toString(16)
    .padStart(2, "0");

/** A hex string whose bytes are the values given: how this tracer reads linear light. */
export const rawHex = (c: Rgb): string => `#${c.map(byte).join("")}`;

/** An emissive colour and intensity that keep precision for dim and very bright values alike. */
function glow(c: Rgb): { emissive: string; emissive_intensity: number } {
  const peak = Math.max(...c, 1e-6);
  return { emissive: rawHex(c.map((v) => v / peak) as Rgb), emissive_intensity: Number(peak.toFixed(5)) };
}

const add = (a: Rgb, b: Rgb): Rgb => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const times = (a: Rgb, k: number): Rgb => [a[0] * k, a[1] * k, a[2] * k];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => add(times(a, 1 - t), times(b, t));

const toSrgbHex = (c: Rgb): string =>
  rawHex(c.map((v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055)) as Rgb);

/** What one material looks like to the tracer: base colour and glow, both linear. */
function surface(material: Record<string, unknown>): { base: Rgb; emit: Rgb } {
  const color = linearRgb(material.color, "#b0b0b0");
  if (material.unlit) return { base: [0, 0, 0], emit: color };
  const strength = Number(material.emissive_intensity ?? 1);
  const emit = material.emissive ? times(linearRgb(material.emissive), strength) : ([0, 0, 0] as Rgb);
  const peak = Math.max(...emit, BRIGHTEST_SURFACE);
  return { base: color, emit: times(emit, BRIGHTEST_SURFACE / peak) };
}

const dropped = (material: Record<string, unknown> | undefined) =>
  !!material?.unlit && Number(material.opacity ?? 1) < SOLID_ENOUGH;

export function skyColors(doc: SceneDocument, sun: Vec3): SkyColors {
  const sky = doc.environment?.sky;
  const flat = doc.environment?.cyclorama_color ?? "#3a3f55";
  return {
    zenith: linearRgb(sky?.zenith, flat),
    horizon: linearRgb(sky?.horizon, flat),
    ground: linearRgb(sky?.ground, flat),
    sun,
    glow: linearRgb(doc.environment?.sky?.horizon, "#ffd0a0"),
  };
}

/** `exposure` is in stops; every light in the scene is scaled, which is what a lens would do. */
/** `direction` swung up to at least the lowest sun, keeping its compass bearing. */
function raised([x, y, z]: Vec3): Vec3 {
  if (y >= Math.sin(LOWEST_SUN)) return [x, y, z];
  const flat = Math.hypot(x, z) || 1;
  const across = Math.cos(LOWEST_SUN) / flat;
  return [x * across, Math.sin(LOWEST_SUN), z * across];
}

export function stageScene(compiled: CompiledScene, doc: SceneDocument, exposure = 0): Stage {
  const stop = 2 ** exposure;
  const lights = Object.values(compiled.lighting?.lights ?? {});
  const suns = lights.flatMap((light) => (light.directional ? [light.directional] : []));
  const key = [...suns].sort((a, b) => Number(b.intensity) - Number(a.intensity))[0];
  const toward = (direction: unknown): Vec3 => {
    const [x, y, z] = direction as Vec3;
    const length = Math.hypot(x, y, z) || 1;
    return [-x / length, -y / length, -z / length];
  };
  const base = skyColors(doc, key ? toward(key.direction) : [0, 1, 0]);
  const sky: SkyColors = { ...base, zenith: times(base.zenith, stop), horizon: times(base.horizon, stop), ground: times(base.ground, stop), glow: times(base.glow, stop) };

  const materials: Record<string, Record<string, unknown>> = {};
  const guide: Record<string, Record<string, unknown>> = {};
  for (const [name, material] of Object.entries(compiled.materials)) {
    const { base: albedo, emit } = surface(material);
    const lit = Math.max(...emit) > 0;
    materials[name] = {
      color: rawHex(albedo),
      roughness: material.roughness ?? 0.8,
      metalness: material.metalness ?? 0,
      ...(lit && glow(times(emit, stop))),
    };
    // Offset so that nothing in the guide is as black as the sky behind it.
    guide[name] = { color: "#000000", roughness: 1, ...glow(add(add([0.06, 0.06, 0.06], times(albedo, 0.7)), times(emit, 0.15))) };
  }

  const nodes: CompiledScene["nodes"] = {};
  for (const [id, node] of Object.entries(compiled.nodes)) {
    const material = node.mesh?.material;
    if (material && dropped(compiled.materials[material])) {
      const { mesh: _mesh, ...group } = node;
      nodes[id] = group;
    } else nodes[id] = node;
  }

  const softboxes: CompiledScene["nodes"] = {};
  const target = compiled.camera.target;
  const solid = Math.PI * Math.sin(SOFTBOX_ANGLE) ** 2;
  suns.forEach((light, i) => {
    const direction = raised(toward(light.direction));
    const irradiance = times(linearRgb(light.color, "#ffffff"), Number(light.intensity) * (light === key ? KEY_GAIN : FILL_GAIN) * stop);
    materials[`__softbox_${i}`] = { color: "#000000", roughness: 1, ...glow(times(irradiance, 1 / solid)) };
    softboxes[`__softbox_${i}`] = {
      transform: { position: direction.map((v, axis) => target[axis]! + v * SOFTBOX_DISTANCE) },
      mesh: { geometry: { sphere: { radius: SOFTBOX_DISTANCE * Math.sin(SOFTBOX_ANGLE), segments: 16 } }, material: `__softbox_${i}` },
    };
  });

  // The light of the open sky: cooler than the horizon, with a floor so shade still reads.
  const ambient = times(add(mix(base.zenith, base.horizon, 0.25), [0.16, 0.17, 0.22]), stop);
  const environment = { background: { solid: toSrgbHex(times(ambient, 1 / ENV_GAIN)) } };

  return {
    beauty: { ...compiled, materials, nodes: { ...nodes, ...softboxes }, environment, lighting: {} },
    guide: { ...compiled, materials: guide, nodes, environment: { background: { solid: "#000000" } }, lighting: {} },
    sky,
  };
}
