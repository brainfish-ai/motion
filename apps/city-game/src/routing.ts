/** Road-grid routes: junction-to-junction waypoints on the right-hand lane. */
import { BLOCK, LANE, N, ROAD } from "./city";

const clamp = (v: number) => Math.max(0, Math.min(N, v));

/** Nearest junction to a point. */
export function junction(x: number, z: number): [number, number] {
  return [clamp(Math.round(x / BLOCK)), clamp(Math.round(z / BLOCK))];
}

/**
 * Waypoints from (ax, az) to (bx, bz) over the road grid: along the current
 * road to a junction, Manhattan steps (longest axis first) through junctions,
 * then on to the target. Lane offsets keep cars on the right.
 */
export function roadRoute(ax: number, az: number, bx: number, bz: number): [number, number][] {
  const out: [number, number][] = [];
  let [i, j] = junction(ax, az);
  const [ti, tj] = junction(bx, bz);
  const push = (x: number, z: number) => out.push([x, z]);
  push(i * BLOCK, j * BLOCK);
  let guard = 0;
  while ((i !== ti || j !== tj) && guard++ < 40) {
    const di = ti - i;
    const dj = tj - j;
    let ni = i;
    let nj = j;
    if (Math.abs(di) >= Math.abs(dj)) ni += Math.sign(di);
    else nj += Math.sign(dj);
    // Two lane points per segment: leaving this junction and arriving at the next.
    const dx = ni - i;
    const dz = nj - j;
    const h = Math.atan2(dx, dz);
    const rx = -Math.cos(h) * LANE;
    const rz = Math.sin(h) * LANE;
    const e = ROAD / 2 + 3;
    push(i * BLOCK + dx * e + rx, j * BLOCK + dz * e + rz);
    push(ni * BLOCK - dx * e + rx, nj * BLOCK - dz * e + rz);
    i = ni;
    j = nj;
  }
  push(bx, bz);
  return out;
}
