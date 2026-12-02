// Shared, engine-neutral scene parameters so both engines draw the same thing.
export const W = 960, H = 540;

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Grid dims whose product is exactly n.
export function gridDims(n) {
  return { 1000: [10, 10, 10], 10000: [25, 20, 20], 50000: [50, 40, 25] }[n] ?? [n, 1, 1];
}
export const CUBE = { size: 0.15, spacing: 0.3, color: "#4f8ef7", metalness: 0.1, roughness: 0.4 };

// Grid positions centred on the origin (same order Motion's grid uses is irrelevant: the set is identical).
export function gridPositions(n) {
  const [a, b, c] = gridDims(n);
  const s = CUBE.spacing, out = [];
  for (let i = 0; i < a; i++) for (let j = 0; j < b; j++) for (let k = 0; k < c; k++)
    out.push([(i - (a - 1) / 2) * s, (j - (b - 1) / 2) * s, (k - (c - 1) / 2) * s]);
  return out;
}
export function cubeCamera(n) {
  const [a] = gridDims(n);
  return { position: [0, a * 0.12, a * 0.3 * 2.1 + 3], target: [0, 0, 0], fov: 45 };
}

// studio_soft rig, spelled out so Three.js gets identical lights.
export const LIGHTS = [
  { kind: "ambient", color: "#dde4ff", intensity: 0.35 },
  { kind: "directional", color: "#ffffff", intensity: 2.2, direction: [-0.5, -1.0, -0.7], shadow: true },
  { kind: "directional", color: "#c7d2ff", intensity: 0.8, direction: [0.8, -0.3, -0.4] },
  { kind: "directional", color: "#ffffff", intensity: 1.4, direction: [0.0, -0.4, 1.0] },
];

// Lit PBR: a ground plus 5x5 spheres and 5 torus knots, 5 materials, one shadowed sun.
export const PBR_MATS = [
  { color: "#d4af37", metalness: 1.0, roughness: 0.25 },
  { color: "#c0c4c8", metalness: 1.0, roughness: 0.05 },
  { color: "#e0464e", metalness: 0.0, roughness: 0.35 },
  { color: "#3aa76d", metalness: 0.0, roughness: 0.8 },
  { color: "#3d6fd8", metalness: 0.5, roughness: 0.5 },
];
export function pbrObjects() {
  const out = [];
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++)
    out.push({ kind: "sphere", pos: [(i - 2) * 1.4, 0.5, (j - 2) * 1.4], mat: (i + j) % 5 });
  for (let i = 0; i < 5; i++) out.push({ kind: "knot", pos: [(i - 2) * 1.8, 1.6, -4], mat: i });
  return out;
}
export const PBR_CAMERA = { position: [0, 6, 11], target: [0, 0.5, 0], fov: 45 };

// Vector scene: p closed bezier blobs, filled and stroked, in a 1000x1000 viewBox.
export function vectorSvg(p) {
  const r = rng(7);
  let body = "";
  for (let i = 0; i < p; i++) {
    const cx = r() * 1000, cy = r() * 1000, rad = 8 + r() * 40, k = 6;
    const pts = [];
    for (let j = 0; j < k; j++) {
      const a = (j / k) * Math.PI * 2, rr = rad * (0.6 + r() * 0.6);
      pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
    }
    let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let j = 0; j < k; j++) {
      const p0 = pts[j], p1 = pts[(j + 1) % k];
      const mx = (p0[0] + p1[0]) / 2 + (r() - 0.5) * rad, my = (p0[1] + p1[1]) / 2 + (r() - 0.5) * rad;
      d += ` Q${mx.toFixed(1)} ${my.toFixed(1)} ${p1[0].toFixed(1)} ${p1[1].toFixed(1)}`;
    }
    d += " Z";
    const hue = Math.floor(r() * 360);
    const fill = hslHex(hue, 0.65, 0.55);
    body += `<path d="${d}" fill="${fill}" stroke="#1d1d28" stroke-width="2"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">${body}</svg>`;
}
function hslHex(h, s, l) {
  const f = (n) => {
    const k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

// Patch streaming: 1000 cubes in a 40x25 wall; each frame k of them get a new position.
export function wallPositions() {
  const out = [];
  for (let j = 0; j < 25; j++) for (let i = 0; i < 40; i++) out.push([(i - 19.5) * 0.3, (j - 12) * 0.3, 0]);
  return out;
}
export const WALL_CAMERA = { position: [0, 0, 14], target: [0, 0, 0], fov: 45 };
export function wallUpdate(frame, k, t, fn) {
  const base = wallPositions();
  const start = (frame * k) % 1000;
  for (let q = 0; q < k; q++) {
    const i = (start + q) % 1000, p = base[i];
    fn(i, p[0], p[1] + Math.sin(t * 3 + i * 0.1) * 0.1, Math.cos(t * 2 + i) * 0.3);
  }
}

// Character crowd layout (ortho, front view).
export function crowdOffsets(n) {
  const cols = n === 1 ? 1 : 5, rows = Math.ceil(n / cols), out = [];
  for (let i = 0; i < n; i++) out.push([((i % cols) - (cols - 1) / 2) * 2.8, (Math.floor(i / cols) - (rows - 1) / 2) * -5.2]);
  return { out, orthoHeight: n === 1 ? 5.8 : rows * 5.4 };
}
