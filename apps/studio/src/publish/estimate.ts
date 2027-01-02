// A rough phone frame rate from what can be measured here. It is an estimate:
// the assumptions are fixed numbers for a mid-range phone, not a measurement.

export const PHONE = {
  /** How much slower a phone runs the simulation than a desktop. */
  slowdown: 4,
  msPerDraw: 0.03,
  trianglesPerMs: 50_000,
  /** Lighting, post effects and the page, before any geometry. */
  fixedMs: 5,
};

export interface SceneCost {
  /** Distinct shape and material pairs; copies of one pair draw together. */
  draws: number;
  triangles: number;
}

/** The parts of a compiled scene, as the player loads it, that cost frame time. */
export interface ShippedScene {
  nodes: Record<string, { visible?: boolean; mesh?: { geometry: object; material?: string; instances?: { list: readonly unknown[] } } }>;
}

interface Dimensions {
  segments?: number;
  radius?: number;
  circle?: number;
  ellipse?: unknown;
  rect?: unknown;
  src?: string;
}

const sides = (value: number | undefined, fallback: number, max: number) => Math.min(max, Math.max(3, value ?? fallback));

const models = new Map<string, number>();

/** Triangles in a GLB data URI, from the accessor counts in its JSON chunk. */
function glbTriangles(src: string): number {
  let count = models.get(src);
  if (count === undefined) {
    const bytes = Uint8Array.from(atob(src.slice(src.indexOf(",") + 1)), (c) => c.charCodeAt(0));
    const length = new DataView(bytes.buffer).getUint32(12, true);
    const gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length))) as {
      accessors: { count: number }[];
      meshes: { primitives: { indices?: number; attributes: { POSITION: number } }[] }[];
    };
    count = gltf.meshes.flatMap((m) => m.primitives).reduce((sum, p) => sum + gltf.accessors[p.indices ?? p.attributes.POSITION]!.count / 3, 0);
    models.set(src, count);
  }
  return count;
}

/**
 * Triangles the renderer builds for one copy of a shape. Mirrors
 * crates/motion-sdk-render/src/geometry.rs, which has no level of detail of its own.
 */
export function drawnTriangles(geometry: object): number {
  const [kind, size] = Object.entries(geometry)[0] as [string, Dimensions];
  switch (kind) {
    case "box":
      return 12;
    case "rounded_box":
      return size.radius ? 12 * 12 * 12 : 12;
    case "sphere":
      return 4 * sides(size.segments, 48, 256) ** 2;
    case "cylinder":
      return 18 * sides(size.segments, 64, 64);
    case "cone":
      return 17 * sides(size.segments, 64, 64);
    case "capsule":
      return 2 * 64 * 64;
    case "torus":
      return 2 * 96 * 32;
    case "plane":
      return 2;
    case "model":
      return size.src?.startsWith("data:") ? glbTriangles(size.src) : 0;
    default:
      // Flat vector shapes: small next to anything solid.
      return size.rect ? 2 : size.circle != null || size.ellipse ? 64 : 32;
  }
}

export function sceneCost(scene: ShippedScene): SceneCost {
  const draws = new Set<string>();
  let total = 0;
  for (const { visible, mesh } of Object.values(scene.nodes)) {
    if (!mesh || visible === false) continue;
    draws.add(`${JSON.stringify(mesh.geometry)}|${mesh.material ?? ""}`);
    total += drawnTriangles(mesh.geometry) * (mesh.instances?.list.length ?? 1);
  }
  return { draws: draws.size, triangles: total };
}

export interface FrameEstimate {
  frameMs: number;
  /** Capped at a 60 Hz screen. */
  fps: number;
}

export function estimateFrame(simMs: number, cost: SceneCost): FrameEstimate {
  const frameMs = PHONE.fixedMs + simMs * PHONE.slowdown + cost.draws * PHONE.msPerDraw + cost.triangles / PHONE.trianglesPerMs;
  return { frameMs, fps: Math.min(60, Math.round(1000 / frameMs)) };
}

export function median(values: readonly number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}
