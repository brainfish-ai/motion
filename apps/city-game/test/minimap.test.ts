import { describe, expect, it } from "vitest";
import { arrowRotation, clampToRim, mapZoom, project, SCALE } from "../src/minimap";

describe("minimap projection", () => {
  it("is north-up and centred on the player", () => {
    expect(project(100, 100, 100, 100, 1)).toEqual([0, 0]);
    const [east, south] = project(100, 100, 110, 120, 1);
    expect(east).toBeCloseTo(10 * SCALE);
    expect(south).toBeCloseTo(20 * SCALE);
    const [west, north] = project(100, 100, 90, 80, 1);
    expect(west).toBeLessThan(0);
    expect(north).toBeLessThan(0);
  });

  it("scales offsets by the zoom", () => {
    const [a] = project(0, 0, 10, 0, 1);
    const [b] = project(0, 0, 10, 0, 0.5);
    expect(b).toBeCloseTo(a / 2);
  });

  it("zooms out with speed, bottoming out at 1/1.6", () => {
    expect(mapZoom(0, 0)).toBe(1);
    expect(mapZoom(10, 0)).toBeCloseTo(1 / 1.2);
    expect(mapZoom(0, 25)).toBeLessThan(mapZoom(10, 0));
    expect(mapZoom(300, 0)).toBeCloseTo(1 / 1.6);
    expect(mapZoom(-300, 0)).toBeCloseTo(1 / 1.6);
  });

  it("keeps on-map points and pins far targets to the rim", () => {
    expect(clampToRim(30, 40, 90)).toEqual({ x: 30, z: 40, rim: false });
    const p = clampToRim(300, 400, 90);
    expect(p.rim).toBe(true);
    expect(Math.hypot(p.x, p.z)).toBeCloseTo(90);
    expect(p.x / p.z).toBeCloseTo(300 / 400);
  });

  it("points the player arrow along the heading", () => {
    // Heading 0 drives toward +z (down the map): the up-pointing arrow turns half a circle.
    expect(arrowRotation(0)).toBeCloseTo(Math.PI);
    // Heading pi drives north (up the map): no rotation.
    expect(arrowRotation(Math.PI)).toBeCloseTo(0);
    // Heading pi/2 drives east: a quarter turn clockwise.
    expect(arrowRotation(Math.PI / 2)).toBeCloseTo(Math.PI / 2);
  });
});
