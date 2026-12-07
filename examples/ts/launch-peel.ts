/** Peel mesh: a gridded sticker quad with 4 page-curl morph targets and a clip that plays them in turn. */
import { glbDataUri, toGlb, type Mesh } from "@motion-sdk/scene/model";

export function peelGlb(w: number, h: number, t0: number, t1: number): string {
  const nx = 40, ny = 8;
  const verts: number[][] = [], uvs: number[] = [], idx: number[] = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    verts.push([(i / nx - 0.5) * w, 0, (j / ny - 0.5) * h]);
    uvs.push(i / nx, j / ny);
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 2, d = a + nx + 1;
    idx.push(a, d, c, a, c, b); // facing +y
  }
  const r = w * 0.12;
  // fold line runs diagonally (top-right corner lifts first): distance along a tilted axis
  const ax = Math.cos(0.35), az = -Math.sin(0.35);
  const curl = (p: number) => verts.map(([x, , z]) => {
    const s = x * ax + z * az; // signed distance along the peel direction
    const span = (w * ax + h * Math.abs(az)) / 2;
    const f = span - p * span * 2.3;
    const dd = s - f;
    if (dd <= 0) return [x, 0, z];
    const phi = 2.6; // the flap bends up and back to about 123 degrees, so its back shows from above
    const th = dd / r;
    let u: number, y: number;
    if (th < phi) { u = r * Math.sin(th); y = r * (1 - Math.cos(th)); }
    else { const L = dd - r * phi; u = r * Math.sin(phi) + L * Math.cos(phi); y = r * (1 - Math.cos(phi)) + L * Math.sin(phi); }
    const ds = u - dd;
    return [x + ds * ax, y, z + ds * az];
  });
  const flat = (vs: number[][]) => new Float32Array(vs.flat());
  const base = flat(verts);
  const normals = new Float32Array(verts.length * 3).map((_, k) => (k % 3 === 1 ? 1 : 0));
  const mesh: Mesh = { positions: base, normals, uvs: new Float32Array(uvs), indices: new Uint32Array(idx) };
  const back: Mesh = { positions: base, normals: normals.map((v) => -v), uvs: new Float32Array(uvs), indices: new Uint32Array(idx.map((_, k) => idx[k - (k % 3) + [0, 2, 1][k % 3]])) };
  const ps = [0.15, 0.3, 0.46, 0.64];
  const targets = ps.map((p, k) => ({ name: `p${k}`, positions: flat(curl(p)) }));
  const n = ps.length, dt = (t1 - t0) / n;
  const times = [0, t0];
  const wk: number[][] = [Array(n).fill(0), Array(n).fill(0)];
  const fr = [0.34, 0.58, 0.8, 1.0];
  for (let k = 0; k < n; k++) { times.push(t0 + (t1 - t0) * fr[k]); const w8 = Array(n).fill(0); w8[k] = 1; wk.push(w8); }
  return glbDataUri(toGlb([
    { name: "front", mesh, targets },
    { name: "back", mesh: back, targets },
  ], { clips: [{ name: "peel", times, weights: { front: wk, back: wk } }], quantize: false }));
}
