import { CUBE, LIGHTS, PBR_CAMERA, PBR_MATS, W, H, crowdOffsets, cubeCamera, gridDims, gridPositions, pbrObjects, vectorSvg, wallPositions, WALL_CAMERA } from "./common.js";
import rigWalk from "../../../examples/rig-walk.json" with { type: "json" };

const base = (camera, extra = {}) => ({
  version: "0.1",
  canvas: { width: W, height: H, fps: 60 },
  camera,
  environment: { background: { solid: "#10131a" }, reflections: "studio" },
  lighting: lights(false),
  post: { bloom: 0, vignette: 0, msaa: 4, tone_mapping: "neutral" },
  ...extra,
});
function lights(shadow) {
  const out = {};
  LIGHTS.forEach((l, i) => {
    out[`l${i}`] = l.kind === "ambient"
      ? { ambient: { color: l.color, intensity: l.intensity } }
      : { directional: { color: l.color, intensity: l.intensity, direction: l.direction, cast_shadows: !!(shadow && l.shadow) } };
  });
  return { rig: null, lights: out };
}
const spin = (target, secs, axis = 1) => ({
  duration: secs, loop: "loop",
  tracks: { spin: { target, property: "rotation", keyframes: [
    { t: 0, value: [0, 0, 0], easing: "linear" },
    { t: secs, value: axis === 1 ? [0, 360, 0] : [0, 0, 360] },
  ] } },
});

export function cubesInstanced(n) {
  const s = CUBE.size;
  return base(cubeCamera(n), {
    materials: { m: { color: CUBE.color, metalness: CUBE.metalness, roughness: CUBE.roughness } },
    nodes: { cubes: { mesh: { geometry: { box: { size: [s, s, s] } }, material: "m",
      instances: { grid: { count: gridDims(n), spacing: [CUBE.spacing, CUBE.spacing, CUBE.spacing] } } } } },
    timeline: spin("cubes", 4),
  });
}
export function cubesSeparate(n) {
  const s = CUBE.size, nodes = { g: { transform: { position: [0, 0, 0] } } };
  gridPositions(n).forEach((p, i) => {
    nodes[`c${i}`] = { parent: "g", transform: { position: p }, mesh: { geometry: { box: { size: [s, s, s] } }, material: "m" } };
  });
  return base(cubeCamera(n), {
    materials: { m: { color: CUBE.color, metalness: CUBE.metalness, roughness: CUBE.roughness } },
    nodes, timeline: spin("g", 4),
  });
}
export function pbr() {
  const materials = { ground: { color: "#808890", metalness: 0, roughness: 0.9 } };
  PBR_MATS.forEach((m, i) => (materials[`p${i}`] = { ...m }));
  const nodes = {
    ground: { transform: { position: [0, -0.01, 0] }, mesh: { geometry: { box: { size: [20, 0.02, 20] } }, material: "ground" } },
    g: { transform: { position: [0, 0, 0] } },
  };
  pbrObjects().forEach((o, i) => {
    nodes[`o${i}`] = { parent: "g", transform: { position: o.pos }, mesh: {
      geometry: o.kind === "sphere" ? { sphere: { radius: 0.5, segments: 48 } } : { torus_knot: { p: 2, q: 3, radius: 0.5, tube: 0.15 } },
      material: `p${o.mat}` } };
  });
  return base(PBR_CAMERA, { lighting: { ...lights(true), shadows: { softness: 1, strength: 1, cascades: 1 } }, materials, nodes, timeline: spin("g", 12) });
}
export function vector(p) {
  return base({ projection: "orthographic", ortho_height: 11, position: [0, 0, 10], target: [0, 0, 0] }, {
    environment: { background: { solid: "#f4efe6" }, reflections: "none" },
    nodes: { art: { transform: { position: [0, 0, 0] }, svg: { src: vectorSvg(p), width: 10 } } },
    timeline: spin("art", 20, 2),
  });
}
export function wall() {
  const nodes = {};
  wallPositions().forEach((p, i) => {
    nodes[`c${i}`] = { transform: { position: p }, mesh: { geometry: { box: { size: [0.2, 0.2, 0.2] } }, material: "m" } };
  });
  return base(WALL_CAMERA, { materials: { m: { color: CUBE.color, metalness: CUBE.metalness, roughness: CUBE.roughness } }, nodes });
}

// examples/rig-walk.json (SVG soldier, IK legs on planted goals), copied n times.
const CHAR_IDS = ["soldier", "knee-l", "knee-r", "foot-l", "foot-r", "spear", "grip"];
const ROOTS = ["soldier", "foot-l", "foot-r", "spear"];
export function crowd(n) {
  const src = structuredClone(rigWalk);
  const { out, orthoHeight } = crowdOffsets(n);
  const scene = { ...src, canvas: { width: W, height: H, fps: 60 }, camera: { ...src.camera, ortho_height: orthoHeight },
    timeline: { ...src.timeline, loop: "loop", tracks: {} }, nodes: {} };
  delete scene.exports;
  scene.nodes.field = n === 1 ? src.nodes.field
    : { ...src.nodes.field, transform: { position: [0, 0, -1] }, mesh: { ...src.nodes.field.mesh, geometry: { shape: { rect: [orthoHeight * 2, orthoHeight] } } } };
  if (n === 1) scene.nodes.horizon = src.nodes.horizon;
  out.forEach(([x, y], c) => {
    const pre = (s) => {
      for (const id of CHAR_IDS) if (s === id || s.startsWith(id + "#") || s.startsWith(id + ".")) return `c${c}-${s}`;
      return s;
    };
    const ren = (v) => Array.isArray(v) ? v.map(ren) : v && typeof v === "object"
      ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k === "src" ? k : pre(k), k === "src" ? x : ren(x)]))
      : typeof v === "string" ? pre(v) : v;
    // Planted goals must be roots, so shift absolute positions (nodes and keyed tracks) instead of parenting.
    const shift = (v) => [v[0] + x, v[1] + y, v[2]];
    for (const id of CHAR_IDS) {
      const node = ren(src.nodes[id]);
      if (ROOTS.includes(id)) node.transform = { ...node.transform, position: shift(node.transform.position) };
      scene.nodes[`c${c}-${id}`] = node;
    }
    for (const [k, t0] of Object.entries(src.timeline.tracks)) {
      const t = ren(t0);
      if (t.property === "position" && ROOTS.includes(t0.target)) t.keyframes = t.keyframes.map((f) => ({ ...f, value: shift(f.value) }));
      scene.timeline.tracks[`c${c}-${k}`] = t;
    }
  });
  return scene;
}
/** Diagnostic: no geometry at all, to expose fixed per-frame cost (clear, post, present). */
export function empty() {
  return base({ position: [0, 0, 10], target: [0, 0, 0], fov: 45 }, { nodes: {} });
}
