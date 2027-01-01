// Small builders for scene document objects, materials and tracks.

import type {
  Easing,
  Geometry,
  Keyframe,
  Material,
  ObjectKind,
  SceneObject,
  SvgProps,
  TextProps,
  Track,
  Vec3,
} from "../../src/engine/types.ts";

export interface Kit {
  objects: SceneObject[];
  materials: Material[];
  tracks: Track[];
}

export const kit = (): Kit => ({ objects: [], materials: [], tracks: [] });

export const round = (v: number, places = 4) => Number(v.toFixed(places));
export const vec = (v: Vec3): Vec3 => [round(v[0]), round(v[1]), round(v[2])];

export interface Placement {
  at?: Vec3;
  turn?: Vec3;
  size?: Vec3;
  parent?: string;
  name?: string;
  opacity?: number;
}

function place(k: Kit, id: string, kind: ObjectKind, p: Placement, rest: Partial<SceneObject>): SceneObject {
  if (k.objects.some((o) => o.id === id)) throw new Error(`duplicate object id ${id}`);
  const object: SceneObject = {
    id,
    name: p.name ?? id.split("_").map((w) => w[0].toUpperCase() + w.slice(1)).join("_"),
    kind,
    parent: p.parent ?? "scene_root",
    visible: true,
    locked: false,
    transform: {
      position: vec(p.at ?? [0, 0, 0]),
      rotation: vec(p.turn ?? [0, 0, 0]),
      scale: vec(p.size ?? [1, 1, 1]),
    },
    ...(p.opacity !== undefined && { opacity: p.opacity }),
    ...rest,
  };
  k.objects.push(object);
  return object;
}

export const group = (k: Kit, id: string, p: Placement = {}) => place(k, id, "group", p, {});

export const mesh = (k: Kit, id: string, material: string, geometry: Geometry, p: Placement = {}) =>
  place(k, id, "mesh", p, { material, geometry });

export const svg = (k: Kit, id: string, art: SvgProps, p: Placement = {}) => place(k, id, "svg", p, { svg: art });

export const text = (k: Kit, id: string, material: string, props: TextProps, p: Placement = {}) =>
  place(k, id, "text", p, { material, text: props });

export const object = place;

export const box = (size: Vec3, bevel = 0.012): Geometry => ({
  type: "box",
  size: vec(size),
  bevel: round(Math.min(bevel, Math.min(...size) * 0.45)),
});
export const cylinder = (radius: number, height: number): Geometry => ({ type: "cylinder", radius: round(radius), height: round(height) });
export const sphere = (radius: number): Geometry => ({ type: "sphere", radius: round(radius) });
export const torus = (radius: number, tube: number): Geometry => ({ type: "torus", radius: round(radius), tube: round(tube) });
export const plane = (w: number, d: number): Geometry => ({ type: "plane", size: [round(w), round(d)] });
export const lathe = (points: [number, number][], segments = 40): Geometry => ({
  type: "lathe",
  points: points.map(([r, y]) => [round(r), round(y)]),
  segments,
});
export const polygon = (points: [number, number][]): Geometry => ({
  type: "shape",
  polygon: points.map(([x, y]) => [round(x), round(y)]),
});

export function material(k: Kit, id: string, name: string, base: string, rest: Partial<Material> = {}): string {
  k.materials.push({
    id,
    name,
    kind: rest.kind ?? "standard",
    base_color: base,
    metallic: 0,
    roughness: 0.8,
    anisotropy: 0,
    ...rest,
  });
  return id;
}

/** A self-lit, flat tone: ink on paper, glows and painted light. */
export const unlit = (k: Kit, id: string, name: string, base: string, rest: Partial<Material> = {}) =>
  material(k, id, name, base, { unlit: true, roughness: 1, ...rest });

export const key = (frame: number, value: number, easing?: Easing): Keyframe => ({
  frame: Math.round(frame * 1000) / 1000,
  value: round(value),
  ...(easing && { easing }),
});

export function track(k: Kit, objectId: string, property: string, keys: Keyframe[]): void {
  const base = objectId.split("#")[0];
  const owner = k.objects.find((o) => o.id === base);
  if (!owner) throw new Error(`track on unknown object ${objectId}`);
  const id = `${objectId}:${property}`;
  if (k.tracks.some((t) => t.id === id)) throw new Error(`duplicate track ${id}`);
  const part = objectId.includes("#") ? `#${objectId.split("#")[1]}` : "";
  k.tracks.push({ id, object: objectId, property, label: `${owner.name}${part}.${property}`, keys });
}

/** Holds `from` until `start`, then eases to `to` by `end`. */
export const fade = (start: number, end: number, from = 0, to = 1) => [key(start, from), key(end, to)];

/** Deterministic noise in [0, 1) so every build gives the same scene. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
