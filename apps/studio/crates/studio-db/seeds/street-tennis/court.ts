// The court: ITF dimensions, the physics colliders and line calls.
// The near player stands at +z, the far player at -z, the net runs along x.

import type { Vec3 } from "@motion-sdk/game";
import type { PhysicsWorld } from "@motion-sdk/core/physics";

export const COURT = {
  halfLength: 11.885,
  singlesHalf: 4.115,
  doublesHalf: 5.485,
  serviceLine: 6.4,
  lineWidth: 0.06,
  netHalfWidth: 6.4,
  netCenter: 0.914,
  netPost: 1.07,
  fenceZ: 17.2,
  fenceX: 9.4,
};

export type Side = "near" | "far";

export const otherSide = (side: Side): Side => (side === "near" ? "far" : "near");

/** +1 for the near half (+z), -1 for the far half. */
export const halfSign = (side: Side): number => (side === "near" ? 1 : -1);

export const netHeightAt = (x: number): number =>
  COURT.netCenter + (COURT.netPost - COURT.netCenter) * Math.min(1, (x / COURT.netHalfWidth) ** 2);

export interface CourtBodies {
  ground: number;
  net: number;
}

export function addCourtColliders(world: PhysicsWorld): CourtBodies {
  // Restitution matches the ITF drop test on a hard court: a 2.54 m drop
  // rebounds about 1.4 m. Friction sets how much spin grips the surface.
  const ground = world.plane([0, 1, 0], 0, {
    material: { restitution: 0.765, restitutionFalloff: 0.003, friction: 0.62, tangentialRestitution: 0.1 },
  });
  const net = world.net({
    halfWidth: COURT.netHalfWidth,
    centerHeight: COURT.netCenter,
    postHeight: COURT.netPost,
  });
  const fence = { restitution: 0.35, friction: 0.4, tangentialRestitution: 0 };
  for (const z of [-COURT.fenceZ, COURT.fenceZ]) {
    world.box([COURT.fenceX, 2.6, 0.08], { position: [0, 2.6, z], material: fence });
  }
  for (const x of [-COURT.fenceX, COURT.fenceX]) {
    world.box([0.08, 2.6, COURT.fenceZ], { position: [x, 2.6, 0], material: fence });
  }
  return { ground, net };
}

/** A ball touching a line is in. */
const touching = (d: number, limit: number): boolean => d <= limit + 0.03;

export function insideSingles(point: Vec3, side: Side): boolean {
  const [x, , z] = point;
  const depth = z * halfSign(side);
  return depth >= -0.03 && touching(depth, COURT.halfLength) && touching(Math.abs(x), COURT.singlesHalf);
}

export interface ServiceBox {
  xMin: number;
  xMax: number;
  zMin: number;
  zMax: number;
}

/**
 * The box a serve from `server` must land in. The deuce court is on the
 * server's right; serves go diagonally.
 */
export function serviceBox(server: Side, deuce: boolean): ServiceBox {
  // The near player faces -z, so their right is +x and the target is at -x.
  const right = server === "near" ? 1 : -1;
  const targetSign = deuce ? -right : right;
  const receiver = halfSign(otherSide(server));
  return {
    xMin: targetSign > 0 ? 0 : -COURT.singlesHalf,
    xMax: targetSign > 0 ? COURT.singlesHalf : 0,
    zMin: receiver > 0 ? 0 : -COURT.serviceLine,
    zMax: receiver > 0 ? COURT.serviceLine : 0,
  };
}

export function insideBox(point: Vec3, box: ServiceBox): boolean {
  const [x, , z] = point;
  return x >= box.xMin - 0.03 && x <= box.xMax + 0.03 && z >= box.zMin - 0.03 && z <= box.zMax + 0.03;
}

/** Where the server stands: behind the baseline, on the deuce or ad side. */
export function servingSpot(server: Side, deuce: boolean): [number, number] {
  const right = server === "near" ? 1 : -1;
  return [(deuce ? right : -right) * 1.1, halfSign(server) * (COURT.halfLength + 0.35)];
}

export function receivingSpot(server: Side, deuce: boolean): [number, number] {
  const box = serviceBox(server, deuce);
  const receiver = halfSign(otherSide(server));
  return [((box.xMin + box.xMax) / 2) * 1.35, receiver * (COURT.halfLength + 0.5)];
}
