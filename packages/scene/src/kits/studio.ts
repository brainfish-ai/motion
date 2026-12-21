import type { Camera, Color, Environment, Light, Lighting, Material, Node, PostFx, Scene, Vec3 } from "../generated.ts";
import type { Poly, V2, V3 } from "../model/index.ts";
import { modelMesh } from "../model/index.ts";

export interface CycloramaOptions {
  /** Width across x in metres (default 16). */
  width?: number;
  /** Floor reach toward the camera, from the subject at z = 0 to the front edge (default 9). */
  front?: number;
  /** Distance from the subject back to the wall (default 4). */
  back?: number;
  /** Wall height (default 7). */
  height?: number;
  /** Radius of the curved cove joining floor and wall (default 2.2): bigger reads softer. */
  radius?: number;
  /** Steps around the cove, 2..64 (default 16). */
  segments?: number;
  /** Thickness of the sheet behind the visible face (default 0.1), so the backdrop is a closed solid. */
  thickness?: number;
}

const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));

/**
 * A seamless studio backdrop: a floor that curves up into a back wall through a quarter-circle
 * cove, so there is no horizon line behind the subject. It sits on y = 0 with the subject at the
 * origin, the floor running toward +z (the camera) and the wall at z = -`back`, facing +z. UVs are
 * metres across (u) and metres along the sheet from the front edge (v), so a map runs unbroken
 * through the curve. The sheet has a `thickness` below the floor and behind the wall, closed at
 * the sides, front edge and top, so it is watertight.
 */
export function cyclorama(o: CycloramaOptions = {}): Poly {
  const w = Math.max(0.1, o.width ?? 16);
  const front = Math.max(0, o.front ?? 9);
  const back = Math.max(0.1, o.back ?? 4);
  const height = Math.max(0.1, o.height ?? 7);
  const r = Math.max(0.01, Math.min(o.radius ?? 2.2, height, front + back));
  const seg = clampInt(o.segments ?? 16, 2, 64);
  const t = Math.max(0.001, o.thickness ?? 0.1);
  // Profile as [z, y] pairs (visible face, back face) from the front edge to the top of the wall.
  const zc = -back + r;
  const profile: [V2, V2][] = [[[front, 0], [front, -t]]];
  if (zc < front) profile.push([[zc, 0], [zc, -t]]);
  for (let i = 1; i <= seg; i++) {
    const a = (i / seg) * (Math.PI / 2);
    const at = (rr: number): V2 => [zc - rr * Math.sin(a), r - rr * Math.cos(a)];
    profile.push([at(r), at(r + t)]);
  }
  if (height > r) profile.push([[-back, height], [-back - t, height]]);
  const verts: V3[] = [];
  const uv: V2[] = [];
  let along = 0;
  profile.forEach(([[z, y], [bz, by]], i) => {
    if (i > 0) along += Math.hypot(z - profile[i - 1][0][0], y - profile[i - 1][0][1]);
    verts.push([-w / 2, y, z], [w / 2, y, z], [-w / 2, by, bz], [w / 2, by, bz]);
    uv.push([-w / 2, along], [w / 2, along], [-w / 2, along], [w / 2, along]);
  });
  const faces: number[][] = [[0, 2, 3, 1]];
  for (let i = 0; i < profile.length - 1; i++) {
    const a = 4 * i;
    const b = a + 4;
    faces.push([a, a + 1, b + 1, b], [a + 2, b + 2, b + 3, a + 3], [a, b, b + 2, a + 2], [a + 1, a + 3, b + 3, b + 1]);
  }
  const n = 4 * (profile.length - 1);
  faces.push([n, n + 1, n + 3, n + 2]);
  return { verts, faces, uv };
}

/** A node drawing a {@link cyclorama}: receives shadows, casts none. */
export function cycloramaNode(o: CycloramaOptions & { material?: string; position?: Vec3; rotation?: Vec3 } = {}): Node {
  const { material, position, rotation, ...shape } = o;
  const mesh = modelMesh(cyclorama(shape), { name: "cyclorama", material, cast_shadows: false });
  const transform = { ...(position ? { position } : {}), ...(rotation ? { rotation } : {}) };
  return Object.keys(transform).length ? { transform, mesh } : { mesh };
}

/**
 * Backdrop colourways. `white` is a light paper that stays below clipping under the key,
 * `grey` a neutral mid-grey, `charcoal` and `black` dark sets for metals, glass and glow.
 */
export type StudioTone = "white" | "grey" | "charcoal" | "black";

interface ToneLook {
  backdrop: Color;
  /** Exposure in stops for the whole set. */
  exposure: number;
  /** Brightness of the wash on the wall behind the subject. */
  wash: number;
  ambient: number;
}

const TONES: Record<StudioTone, ToneLook> = {
  white: { backdrop: "#e6e4df", exposure: -1, wash: 3.2, ambient: 0.12 },
  grey: { backdrop: "#8d9096", exposure: -1.1, wash: 3, ambient: 0.1 },
  charcoal: { backdrop: "#2a2d32", exposure: -1, wash: 4.5, ambient: 0.08 },
  black: { backdrop: "#0c0d0f", exposure: -1, wash: 5.5, ambient: 0.06 },
};

export interface StudioOptions {
  /** Backdrop colourway (default `white`). */
  tone?: StudioTone;
  /** Backdrop colour, overriding the tone's. */
  color?: Color;
  /**
   * Size of the subject in metres (default 1): about its height, standing on y = 0 at the origin.
   * The backdrop, lights and camera scale with it, and light falloff is compensated so the
   * subject stays equally bright at any size.
   */
  size?: number;
  /** Multiplier on the key, fill and rim (default 1). */
  intensity?: number;
  /** Exposure in stops, replacing the tone's. */
  exposure?: number;
  /** Backdrop shape, in metres for a subject of size 1. */
  cyclorama?: CycloramaOptions;
  /**
   * Add screen-space contact shadows (`post.ao`, with broad occlusion off) and soft penumbras
   * (`lighting.shadows.light_size`). Those fields exist only in `print` builds: the native CLI
   * always has them; in the browser pass `print: true` to `createPlayer`.
   */
  print?: boolean;
  /** Prefix for node, light and material ids (default `studio`). */
  id?: string;
}

/** The pieces {@link studio} returns: spread them into a scene, or use {@link studioScene}. */
export interface StudioStage {
  camera: Camera;
  environment: Environment;
  lighting: Lighting;
  post: PostFx;
  materials: Record<string, Material>;
  nodes: Record<string, Node>;
}

/** Spot `intensity` for a light that should land like `effective` on a target `d` metres away at size 1. */
function falloff(effective: number, at: Vec3, target: Vec3, size: number): number {
  const d2 = (at[0] - target[0]) ** 2 + (at[1] - target[1]) ** 2 + (at[2] - target[2]) ** 2;
  return Number((effective * (1 + 0.08 * d2 * size * size)).toFixed(3));
}

const scaled = (v: Vec3, s: number): Vec3 => [v[0] * s, v[1] * s, v[2] * s].map((x) => Number(x.toFixed(4))) as Vec3;

/**
 * A product studio in one call: a seamless {@link cyclorama} backdrop in a matte paper material,
 * a three-point rig (warm key with soft shadows from the front left, cool fill from the right,
 * rim from behind) plus a soft wash on the wall, a long-lens camera, studio reflections, and AgX
 * tone mapping with exposure and bloom set so white paper never clips and highlights roll off
 * gently. Everything uses fields every build accepts unless `print` is set.
 *
 * Put the subject at the origin standing on y = 0 and pass its `size`. The camera suits a still
 * or a short `dolly_in` / `arc`; for a turntable spin the subject, not the camera, so the open
 * sides of the set stay out of frame.
 */
export function studio(o: StudioOptions = {}): StudioStage {
  const tone = TONES[o.tone ?? "white"];
  const s = Math.max(0.01, o.size ?? 1);
  const k = Math.max(0, o.intensity ?? 1);
  const id = o.id ?? "studio";
  const cyc = o.cyclorama ?? {};
  const back = cyc.back ?? 4;
  const target: Vec3 = [0, 0.45, 0];
  const spot = (
    effective: number,
    at: Vec3,
    aim: Vec3,
    angle: number,
    penumbra: number,
    color: Color,
    cast_shadows = false,
  ): Light => ({
    spot: { color, intensity: falloff(effective, at, aim, s), position: scaled(at, s), target: scaled(aim, s), angle, penumbra, cast_shadows },
  });
  const lights: Record<string, Light> = {
    [`${id}_key`]: spot(7.5 * k, [-2.6, 3.4, 2.8], target, 38, 0.85, "#fff3e6", true),
    [`${id}_fill`]: spot(1.6 * k, [3.4, 1.6, 3.0], target, 46, 1, "#dde6ff"),
    [`${id}_rim`]: spot(7 * k, [1.6, 2.4, -2.8], [0, 0.85, 0], 28, 0.7, "#ffffff"),
    [`${id}_wash`]: spot(tone.wash, [0, 3.2, 1.5], [0, 1.4, -back], 52, 1, "#ffffff"),
    [`${id}_ambient`]: { ambient: { color: "#e8edff", intensity: tone.ambient } },
  };
  const post: PostFx = {
    tone_mapping: "agx",
    exposure: o.exposure ?? tone.exposure,
    bloom: 0.12,
    bloom_threshold: 1.6,
    bloom_radius: 0.35,
    vignette: 0.12,
    grade: { contrast: 1.06, saturation: 1.08 },
  };
  const lighting: Lighting = { lights, shadows: { softness: 2, strength: 1 } };
  if (o.print) {
    // Contact shadows only: occlusion (`strength`) bands across a smooth backdrop seen from afar.
    post.ao = { strength: 0, radius: Number((0.35 * s).toFixed(4)), contact_shadows: 0.7, contact_length: Number((0.3 * s).toFixed(4)) };
    lighting.shadows = { ...lighting.shadows, light_size: 3 };
  }
  const shape: CycloramaOptions = {
    width: (cyc.width ?? 16) * s,
    front: (cyc.front ?? 9) * s,
    back: back * s,
    height: (cyc.height ?? 7) * s,
    radius: (cyc.radius ?? 2.2) * s,
    segments: cyc.segments,
    thickness: (cyc.thickness ?? 0.1) * s,
  };
  const backdrop = o.color ?? tone.backdrop;
  return {
    camera: { position: scaled([0, 0.9, 5.4], s), target: scaled([0, 0.5, 0], s), fov: 30, far: Math.max(200, 60 * s) },
    environment: { background: { solid: backdrop }, reflections: "studio" },
    lighting,
    post,
    materials: { [`${id}_backdrop`]: { color: backdrop, roughness: 0.92, metalness: 0, specular: 0.25 } },
    nodes: { [`${id}_cyclorama`]: cycloramaNode({ ...shape, material: `${id}_backdrop` }) },
  };
}

/**
 * `scene` placed in a {@link studio}: the stage fills in camera, environment, lighting, post,
 * materials and nodes, and anything the scene sets wins (its `camera` replaces the stage's whole;
 * lights, materials, nodes and post fields merge by key).
 *
 * ```ts
 * defineScene(studioScene({ nodes: { watch: { mesh: mesh({ cylinder: { radius: 0.4, height: 0.12 } }, { material: "preset:brushed_metal" }) } } }, { tone: "grey", size: 0.5 }));
 * ```
 */
export function studioScene(scene: Scene, o: StudioOptions = {}): Scene {
  const st = studio(o);
  return {
    ...scene,
    camera: scene.camera ?? st.camera,
    environment: { ...st.environment, ...scene.environment },
    lighting: { ...st.lighting, ...scene.lighting, lights: { ...st.lighting.lights, ...scene.lighting?.lights } },
    post: { ...st.post, ...scene.post },
    materials: { ...st.materials, ...scene.materials },
    nodes: { ...st.nodes, ...scene.nodes },
  };
}
