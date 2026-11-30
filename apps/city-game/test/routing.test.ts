import { describe, expect, it } from "vitest";
import { BLOCK, N, onRoad } from "../src/city";
import { junction, roadRoute } from "../src/routing";

describe("road routing", () => {
  it("snaps to the nearest junction inside the grid", () => {
    expect(junction(10, 10)).toEqual([0, 0]);
    expect(junction(4 * BLOCK + 20, 2 * BLOCK - 20)).toEqual([4, 2]);
    expect(junction(-100, 9999)).toEqual([0, N]);
  });

  it("goes junction to junction on the road and ends at the target", () => {
    const route = roadRoute(4 * BLOCK + 3, 4 * BLOCK + 20, 7 * BLOCK, 1 * BLOCK);
    expect(route[0]).toEqual([4 * BLOCK, 4 * BLOCK]);
    expect(route.at(-1)).toEqual([7 * BLOCK, 1 * BLOCK]);
    for (const [x, z] of route) expect(onRoad(x, z)).toBe(true);
    // 3 + 3 grid steps, two lane points each, plus start and end.
    expect(route).toHaveLength(2 + 6 * 2);
  });

  it("steps along one axis at a time (Manhattan)", () => {
    const route = roadRoute(0, 0, 3 * BLOCK, 2 * BLOCK);
    for (let i = 1; i + 1 < route.length - 1; i += 2) {
      const [a, b] = [route[i], route[i + 1]];
      const dx = Math.abs(b[0] - a[0]);
      const dz = Math.abs(b[1] - a[1]);
      expect(Math.min(dx, dz)).toBeLessThan(1e-9);
    }
  });

  it("is just the junction and the target when already there", () => {
    expect(roadRoute(2 * BLOCK, 2 * BLOCK, 2 * BLOCK + 5, 2 * BLOCK)).toEqual([
      [2 * BLOCK, 2 * BLOCK],
      [2 * BLOCK + 5, 2 * BLOCK],
    ]);
  });
});
