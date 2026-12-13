// Skin weights for the 25 joints. Each vertex finds where it sits along the chains of bones (the
// metacarpal, then each phalanx) of the digits it is near, splits between the two bones of a joint
// over a band about three quarters of a joint's width (so the knuckle rounds over instead of folding), blends
// between neighbouring fingers at the webs and across the palm, hands the thumb's ball to the thumb
// and the wrist to the forearm, then a few smoothing passes over the surface even it all out.
import type { V3 } from "../../model/vec.ts";
import type { HandShape } from "./shape.ts";
import { sstep } from "./shape.ts";
import { type DigitName, HAND_JOINTS, type HandJointName, handCoords, sectionAt } from "./skeleton.ts";

export interface SkinData {
  joints: Uint8Array;
  weights: Float32Array;
}

const J = (name: HandJointName): number => HAND_JOINTS.indexOf(name);

interface Chain {
  /** Joint points in mm: the metacarpal's base, then each joint to the tip. */
  pts: V3[];
  /** Mm along the chain of each point, 0 at the knuckle (the second point). */
  at: number[];
  /** Joint index each bone (from point i to i + 1) follows. */
  bone: number[];
  /** Half-width of the blend at each joint between bones (mm), from the second point on. */
  band: number[];
}

function chains(shape: HandShape): Record<DigitName, Chain> {
  const out = {} as Record<DigitName, Chain>;
  for (const [name, dg] of Object.entries(shape.skeleton.digits) as [DigitName, (typeof shape.skeleton.digits)["thumb"]][]) {
    const pts = dg.joints.map((p) => [p[0] * 1000, p[1] * 1000, p[2] * 1000] as V3);
    const at = [-Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2])];
    for (let i = 1; i < pts.length; i++) at.push(i === 1 ? 0 : at[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    const bone = dg.names.slice(0, -1).map(J);
    const band = at.slice(1, -1).map((t, i) => (i === 0 ? (name === "thumb" ? 8 : 9.5) : 0.75 * sectionAt(dg.sections, t)[0]));
    out[name] = { pts, at, bone, band };
  }
  return out;
}

/** Nearest point on a chain: mm along it and the distance to it. */
function project(c: Chain, x: number, y: number, z: number): [number, number] {
  let best = Infinity;
  let at = 0;
  for (let i = 0; i + 1 < c.pts.length; i++) {
    const a = c.pts[i];
    const b = c.pts[i + 1];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const ez = b[2] - a[2];
    const l2 = ex * ex + ey * ey + ez * ez;
    let t = ((x - a[0]) * ex + (y - a[1]) * ey + (z - a[2]) * ez) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d = Math.hypot(x - a[0] - ex * t, y - a[1] - ey * t, z - a[2] - ez * t);
    if (d < best) {
      best = d;
      at = c.at[i] + (c.at[i + 1] - c.at[i]) * t;
    }
  }
  return [at, best];
}

/** Weight of each bone of a chain at `t` mm along it. */
function along(c: Chain, t: number, out: Float64Array, k: number): void {
  let rest = 1;
  for (let i = 0; i < c.bone.length; i++) {
    if (i === c.bone.length - 1) {
      out[c.bone[i]] += rest * k;
      break;
    }
    const j = c.at[i + 1];
    const b = c.band[i];
    const next = sstep(j - b, j + b, t);
    out[c.bone[i]] += rest * (1 - next) * k;
    rest *= next;
    if (rest <= 0) break;
  }
}

export function handWeights(shape: HandShape, pos: Float64Array, adjacency: Int32Array[], smoothing = 7): SkinData {
  const n = pos.length / 3;
  const NJ = HAND_JOINTS.length;
  const ch = chains(shape);
  const fingers: DigitName[] = ["index", "middle", "ring", "pinky"];
  let W = new Float64Array(n * NJ);
  const tmp = new Float64Array(NJ);
  const wrist = J("wrist");
  for (let v = 0; v < n; v++) {
    const x = pos[v * 3];
    const y = pos[v * 3 + 1];
    const z = pos[v * 3 + 2];
    tmp.fill(0);
    const [s] = handCoords([x / 1000, y / 1000, z / 1000]);
    const hits = fingers.map((f) => project(ch[f], x, y, z));
    let dmin = Infinity;
    for (const [, d] of hits) dmin = Math.min(dmin, d);
    const mu = hits.map(([t, d]) => Math.exp(-(d - dmin) / (9 + (1.6 - 9) * sstep(-4, 8, t))));
    const sum = mu.reduce((a, b) => a + b, 0);
    const kt = shape.thumbMix(x, y, z);
    // The ball of the thumb turns with the thumb only past its base joint: behind it, it would
    // swing the wrong way round the pivot, so it hands over to the wrist across the joint.
    const wf = 1 - sstep(4, 26, s);
    const wt = 1 - sstep(12, 42, s);
    fingers.forEach((f, i) => along(ch[f], hits[i][0], tmp, ((1 - kt) * mu[i] * (1 - wf)) / sum));
    along(ch.thumb, project(ch.thumb, x, y, z)[0], tmp, kt * (1 - wt));
    for (let j = 0; j < NJ; j++) W[v * NJ + j] = tmp[j];
    W[v * NJ + wrist] += (1 - kt) * wf + kt * wt;
  }
  // Even out over the surface (rest-pose neighbours), a share at a time.
  for (let it = 0; it < smoothing; it++) {
    const next = new Float64Array(W.length);
    for (let v = 0; v < n; v++) {
      const nb = adjacency[v];
      for (let j = 0; j < NJ; j++) {
        let s = 0;
        for (const u of nb) s += W[u * NJ + j];
        next[v * NJ + j] = W[v * NJ + j] * 0.5 + (nb.length ? (s / nb.length) * 0.5 : W[v * NJ + j] * 0.5);
      }
    }
    W = next;
  }
  const joints = new Uint8Array(n * 4);
  const weights = new Float32Array(n * 4);
  const order = new Int32Array(NJ);
  for (let v = 0; v < n; v++) {
    for (let j = 0; j < NJ; j++) order[j] = j;
    const row = W.subarray(v * NJ, v * NJ + NJ);
    const top = Array.from(order)
      .sort((a, b) => row[b] - row[a])
      .slice(0, 4);
    const total = top.reduce((a, j) => a + row[j], 0) || 1;
    top.forEach((j, c) => {
      joints[v * 4 + c] = j;
      weights[v * 4 + c] = row[j] / total;
    });
  }
  return { joints, weights };
}
