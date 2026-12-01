/**
 * examples/benchmarks/city-block.json written as typed TypeScript: the same
 * document (checked by packages/scene/test/ts-examples.test.ts), with the
 * repetitive parts (lamps, building list, car queues) as code.
 *
 *   node examples/ts/city-block.ts > city-block.json
 */
import { defineScene, mesh, type Color, type JsonValue, type Mesh, type Node, type Shot, type Vec3 } from "@motion-sdk/scene";

const box = (size: Vec3 | string, material: string, extra: Omit<Mesh, "geometry" | "material"> = {}): Mesh =>
  // Prefab templates may size boxes with `=` expressions.
  mesh({ box: { size: size as Vec3 } }, { material, ...extra });

const shot = (name: string, duration: number, camera: Shot["camera"], to?: Shot["to"]): Shot =>
  to ? { name, duration, camera, to } : { name, duration, camera };

const polyline = (points: Vec3[], corner_radius?: number) => ({
  polyline: corner_radius === undefined ? { points } : { points, corner_radius },
});

const cycle = [
  { state: "go", duration: 5.5 },
  { state: "caution", duration: 1.5 },
  { state: "stop", duration: 7 },
] as const;

/** Traffic light lamps: shown while their signal is in that state. */
const lamps: Record<string, Node> = {};
for (const [name, y, color, state] of [
  ["red", 6.5, "#ff2a2a", "stop"],
  ["amber", 5.9, "#ffb020", "caution"],
  ["green", 5.3, "#30ff60", "go"],
] as const) {
  lamps[name] = {
    transform: { position: [-4.2, y, 0.32] },
    mesh: { geometry: { box: { size: [0.4, 0.4, 0.06] } }, material: "lamp", cast_shadows: false },
    color,
    show_when: { signal: "=sig", states: [state] },
  };
}

const windows = (span: string, position: string, rotation?: Vec3): JsonValue => ({
  use: "windows",
  params: { span, h: "=h" },
  transform: rotation ? { position, rotation } : { position },
});

type Building = { x: number; z: number; w?: number; d?: number; h: number; c: Color };
const buildings: Building[] = [
  { x: -15, z: 15, w: 14, h: 11, c: "#b24c4a" }, { x: 15, z: 15, d: 14, h: 15, c: "#6e906d" },
  { x: -15, z: -15, w: 14, d: 14, h: 19, c: "#c6a67a" }, { x: 15, z: -15, h: 23, c: "#8b9cb2" },
  { x: -15, z: 34, h: 17, c: "#a06d50" }, { x: 15, z: 35, h: 21, c: "#bba47f" },
  { x: -35, z: 15, h: 22, c: "#7f8fa6" }, { x: 35, z: 15, h: 13, c: "#c08a5c" },
  { x: -35, z: -15, h: 14, c: "#9e5653" }, { x: 35, z: -15, h: 18, c: "#75926f" },
  { x: -15, z: -35, h: 24, c: "#a7b0b8" }, { x: 15, z: -35, h: 16, c: "#b65d4f" },
  { x: -15, z: 54, h: 26, c: "#8d7f6c" }, { x: 15, z: 55, h: 12, c: "#6f8aa0" },
  { x: -15, z: -55, h: 15, c: "#c2a07a" }, { x: 15, z: -55, h: 27, c: "#887a9a" },
  { x: -55, z: 15, h: 16, c: "#a9937a" }, { x: 55, z: -15, h: 24, c: "#93a07b" },
];

/** A queue of cars on one road, stopping for one signal. */
const cars = (route: string, sig: string, queue: [off: number, c: Color][]): Node => ({
  use: "car",
  params: { route, sig },
  repeat: { each: queue.map(([off, c]) => ({ off, c })) },
});

const bus = (extra: Node): Node => ({ parent: "bus", ...extra });

const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Benchmark: 3D city block (Claude 3.7 artifact)",
    description:
      "Hand-written recreation of the Three.js city-block artifact from a viral AI-generated animation: prefab buildings, cars that queue and turn at cycling traffic lights, pedestrians on sidewalk paths, and the original's five shots with hard cuts (13.3 s at 24 fps).",
  },
  seed: 7,
  canvas: { width: 1920, height: 1080, fps: 24 },
  camera: { fov: 55, far: 400 },
  shots: [
    shot("oblique", 2.708333, { position: [-22, 38, 34], target: [0, 0, 8] }, { position: [-18, 36, 30], target: [1, 0, 6] }),
    { name: "bus chase", duration: 2.666667, follow: "bus", camera: { position: [1.2, 4.7, 13], target: [-0.4, 0.9, -14] } },
    shot("corner", 3.625, { position: [-6.6, 8, -21], target: [4, 0, 5] }, { position: [-6.4, 7.8, -20], target: [4.4, 0, 5] }),
    shot("avenue", 2.208333, { position: [1.2, 2, 34], target: [0.5, 3.5, -40] }, { position: [1.2, 2, 27], target: [0.5, 3.5, -47] }),
    shot("top down", 2.125, { position: [0, 66, 0.01], target: [0, 0, 0] }, { position: [0, 58, 0.01] }),
  ],
  lighting: {
    rig: null,
    shadows: { softness: 1.5, strength: 0.55 },
    lights: {
      sky: { ambient: { intensity: 0.9 } },
      sun: { directional: { direction: [-0.45, -1, -0.35], intensity: 1.7, cast_shadows: true } },
    },
  },
  environment: { background: { solid: "#87ceeb" }, reflections: "none" },
  post: { bloom: 0, vignette: 0, tone_mapping: "none", msaa: 4, color_management: "legacy" },
  materials: {
    asphalt: { color: "#242424", shading: "flat" },
    sidewalk: { color: "#999999", shading: "flat" },
    paint: { color: "#ffffff", shading: "flat" },
    facade: { color: "#ffffff", shading: "flat" },
    window: { color: "#7d76c7", shading: "flat" },
    dark: { color: "#222222", shading: "flat" },
    lamp: { color: "#ffffff", unlit: true },
  },
  paths: {
    sn: polyline([[2.4, 0, 110], [2.4, 0, -110]]),
    ns: polyline([[-2.4, 0, -110], [-2.4, 0, 110]]),
    we: polyline([[-110, 0, 2.4], [-2.4, 0, 2.4], [-2.4, 0, 110]], 3),
    ew: polyline([[110, 0, -2.4], [2.4, 0, -2.4], [2.4, 0, -110]], 3),
    walk_e: polyline([[6.8, 1.03, -60], [6.8, 1.03, 60]]),
    walk_w: polyline([[-6.8, 1.03, 60], [-6.8, 1.03, -60]]),
    walk_n: polyline([[-60, 1.03, -6.8], [60, 1.03, -6.8]]),
    walk_s: polyline([[60, 1.03, 6.8], [-60, 1.03, 6.8]]),
  },
  signals: {
    ns: { phases: [...cycle] },
    ew: { phases: [...cycle], offset: 7 },
  },
  prefabs: {
    building: {
      params: { x: 0, z: 0, w: 12, d: 12, h: 15, c: "#b24c4a" },
      root: { transform: { position: "=[x, 0.3, z]" } },
      nodes: {
        body: { transform: { position: "=[0, h/2, 0]" }, mesh: { geometry: { box: { size: "=[w, h, d]" } }, material: "facade" }, color: "=c" },
        s: windows("=w", "=[0, 0, d/2]"),
        n: windows("=w", "=[0, 0, -d/2]", [0, 180, 0]),
        e: windows("=d", "=[w/2, 0, 0]", [0, 90, 0]),
        w: windows("=d", "=[-w/2, 0, 0]", [0, -90, 0]),
      },
    },
    windows: {
      params: { span: 12, h: 15 },
      nodes: {
        grid: {
          transform: { position: "=[0, h/2 + 0.6, 0]" },
          mesh: {
            geometry: { box: { size: [1.4, 1.8, 0.12] } },
            material: "window",
            cast_shadows: false,
            instances: { grid: { count: "=[floor((span - 2) / 3.2), floor((h - 3) / 3.6), 1]", spacing: [3.2, 3.6, 1] } },
          },
        },
      },
    },
    markings: {
      root: { transform: { rotation: "=[0, 90 * i, 0]" } },
      nodes: {
        dashes: { mesh: { ...box([0.25, 0.02, 2.6], "paint", { cast_shadows: false }), instances: { array: { count: 17, start: [0, 0.02, 14], step: [0, 0, 6] } } } },
        edges: { mesh: { ...box([0.2, 0.02, 100], "paint", { cast_shadows: false }), instances: { array: { count: 2, start: [-4.4, 0.02, 58], step: [8.8, 0, 0] } } } },
        crosswalk: { mesh: { ...box([0.6, 0.02, 2.4], "paint", { cast_shadows: false }), instances: { array: { count: 7, start: [-3.6, 0.02, 6.6], step: [1.2, 0, 0] } } } },
      },
    },
    light: {
      params: { x: 6.3, z: 6.3, ry: 0, sig: "ns" },
      root: { transform: { position: "=[x, 0.3, z]", rotation: "=[0, ry, 0]" } },
      nodes: {
        pole: { transform: { position: [0, 3.5, 0] }, mesh: { geometry: { cylinder: { radius: 0.14, height: 7 } }, material: "dark" } },
        arm: { transform: { position: [-2.2, 6.8, 0] }, mesh: { ...box([4.5, 0.18, 0.18], "dark") } },
        head: { transform: { position: [-4.2, 5.9, 0] }, mesh: { ...box([0.7, 1.9, 0.6], "dark") } },
        ...lamps,
      },
    },
    car: {
      params: { route: "sn", sig: "ns", off: 0, c: "#f2c230" },
      root: {
        transform: { scale: [0.7, 0.7, 0.7] },
        follow: { path: "=route", speed: 9, offset: "=off", brake: 1.2, gap: 4.5, stops: [{ at: 100, signal: "=sig" }] },
      },
      nodes: {
        body: { transform: { position: [0, 0.6, 0] }, mesh: { ...box([2, 0.9, 4.2], "facade") }, color: "=c" },
        cab: { transform: { position: [0, 1.4, 0.3] }, mesh: { ...box([1.8, 0.75, 2.2], "facade") }, color: "=c" },
      },
    },
    crowd: {
      params: { walk: "walk_e", sig: "ns" },
      nodes: {
        people: {
          mesh: {
            geometry: { capsule: { radius: 0.28, length: 0.9 } },
            material: "facade",
            instances: {
              path: {
                path: "=walk", count: 6, spacing: 19, offset: 50, speed: 1.4, speed_jitter: 0.2, spread: 0.8,
                brake: 0.4, gap: 0.9, stops: [{ at: 54.2, signal: "=sig" }],
                colors: ["#2e9e5b", "#2a5bd7", "#7a3db8", "#d23a33", "#e6c229", "#2e9e5b"],
              },
            },
          },
        },
      },
    },
  },
  nodes: {
    asphalt: { transform: { position: [0, -0.05, 0] }, mesh: box([240, 0.1, 240], "asphalt", { cast_shadows: false }) },
    sidewalks: {
      transform: { position: [-60, 0.15, -60] },
      repeat: { grid: [2, 1, 2], spacing: [120, 1, 120] },
      mesh: box([110, 0.3, 110], "sidewalk", { cast_shadows: false }),
    },
    markings: { use: "markings", repeat: { count: 4 } },
    buildings: { use: "building", repeat: { each: buildings } },
    lights: {
      use: "light",
      repeat: {
        each: [
          { x: 6.3, z: 6.3, ry: 0, sig: "ns" }, { x: -6.3, z: -6.3, ry: 180, sig: "ns" },
          { x: 6.3, z: -6.3, ry: 90, sig: "ew" }, { x: -6.3, z: 6.3, ry: -90, sig: "ew" },
        ],
      },
    },
    north: cars("sn", "ns", [[85, "#f2c230"], [72, "#d23a33"]]),
    south: cars("ns", "ns", [[88, "#2a5bd7"], [60, "#c7c7c7"], [30, "#5b2a86"], [5, "#e67e22"]]),
    east: cars("we", "ew", [[92, "#2e9e5b"], [75, "#f2c230"], [50, "#d23a33"]]),
    west: cars("ew", "ew", [[90, "#2a5bd7"], [66, "#5b2a86"]]),
    bus: { follow: { path: "sn", speed: 5.5, offset: 60, brake: 1.5, stops: [{ at: 96.5, signal: "ns" }] } },
    bus_body: bus({ transform: { position: [0, 1.7, 0] }, mesh: box([2.7, 3, 10], "facade"), color: "#0f3d8f" }),
    bus_windows: bus({ transform: { position: [0, 2.3, -0.2] }, mesh: box([2.74, 0.9, 9.2], "dark") }),
    bus_lights: bus({
      transform: { position: [-0.9, 0.8, 5.02] },
      mesh: box([0.45, 0.25, 0.08], "lamp", { cast_shadows: false, instances: { array: { count: 2, step: [1.8, 0, 0] } } }),
      color: "#fff2a0",
    }),
    crowds: {
      use: "crowd",
      repeat: {
        each: [
          { walk: "walk_e", sig: "ns" }, { walk: "walk_w", sig: "ns" },
          { walk: "walk_n", sig: "ew" }, { walk: "walk_s", sig: "ew" },
        ],
      },
    },
  },
  timeline: { duration: 13.333333, loop: "once" },
  exports: {
    x: { preset: "x_16x9", fps: 24, duration: 13.333333, seamless_loop: false },
    poster: { preset: "x_image", frame_time: 6.5 },
  },
});

export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
