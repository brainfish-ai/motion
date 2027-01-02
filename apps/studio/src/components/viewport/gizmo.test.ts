import { xformPoint } from "@motion-sdk/scene/model";
import { describe, expect, it } from "vitest";
import { Studio } from "../../engine/engine";
import { loadSeed } from "../../engine/seeds";
import type { Command, Vec3 } from "../../engine/types";
import { add, project, scale, worldMatrix, type View } from "../../viewport3d/camera";
import { gizmoFor, startDrag, type Axis, type Handle } from "./gizmo";

const VIEW: View = { position: [2.5, 2.2, 4], target: [0, 0.3, 0], fov: 40, width: 960, height: 600 };

/** A box inside a parent that is moved, turned and scaled. */
function rig() {
  const studio = new Studio(loadSeed("empty-studio")!);
  const commands: Command[] = [
    { type: "AddObject", id: "arm", label: "Arm", transform: { position: [0.2, 0, 0], rotation: [0, 90, 0], scale: [2, 2, 2] } },
    { type: "AddObject", id: "crate", label: "Crate", parent: "arm", geometry: { type: "box", size: [0.2, 0.2, 0.2] }, transform: { position: [0, 0.2, 0.1] } },
  ];
  for (const command of commands) studio.dispatch(command);
  return studio;
}

const crate = (studio: Studio) => studio.document.objects.find((o) => o.id === "crate")!;
const origin = (studio: Studio): Vec3 => xformPoint(worldMatrix(studio.document, crate(studio)), [0, 0, 0]);
const unit = (axis: Axis): Vec3 => [0, 1, 2].map((i) => (i === axis ? 1 : 0)) as Vec3;

function drag(studio: Studio, tool: "move" | "rotate" | "scale", handle: Handle, from: [number, number], to: [number, number], snap = false) {
  const session = startDrag(studio.document, VIEW, crate(studio), tool, handle, from, 0)!;
  for (const command of session.to(to, snap)) studio.dispatch(command, "drag");
}

describe("move gizmo", () => {
  for (const axis of [0, 1, 2] as const) {
    it(`moves along world ${"XYZ"[axis]} only, keeping the grabbed point under the pointer`, () => {
      const studio = rig();
      const start = origin(studio);
      const g = gizmoFor(studio.document, VIEW, crate(studio), "move")!;
      // Grab half way up the arrow and pull it out by another half.
      const grabbed = add(start, scale(unit(axis), g.size * 0.5));
      const target = add(start, scale(unit(axis), g.size));
      drag(studio, "move", { kind: "axis", axis }, project(VIEW, grabbed)!, project(VIEW, target)!);
      const end = origin(studio);
      for (let i = 0; i < 3; i++) expect(end[i] - start[i]).toBeCloseTo(i === axis ? g.size * 0.5 : 0, 2);
    });
  }

  it("ignores pointer movement across the arrow", () => {
    const studio = rig();
    const start = origin(studio);
    const [x0, y0] = project(VIEW, start)!;
    const [x1, y1] = project(VIEW, add(start, [0, 0.3, 0]))!;
    drag(studio, "move", { kind: "axis", axis: 1 }, [x0, y0], [x1 + 60, y1]);
    const end = origin(studio);
    expect(end[0]).toBeCloseTo(start[0], 3);
    expect(end[2]).toBeCloseTo(start[2], 3);
    expect(end[1] - start[1]).toBeGreaterThan(0.2);
  });

  it("moves in a plane without leaving it", () => {
    const studio = rig();
    const start = origin(studio);
    const to = add(start, [0.3, 0, 0.2]);
    drag(studio, "move", { kind: "plane", axis: 1 }, project(VIEW, start)!, project(VIEW, to)!);
    const end = origin(studio);
    for (let i = 0; i < 3; i++) expect(end[i]).toBeCloseTo(to[i], 2);
  });

  it("snaps the moved value to a tenth with a modifier", () => {
    const studio = rig();
    const start = origin(studio);
    drag(studio, "move", { kind: "axis", axis: 1 }, project(VIEW, start)!, project(VIEW, add(start, [0, 0.33, 0]))!, true);
    const y = crate(studio).transform.position[1];
    expect(Math.abs(y * 10 - Math.round(y * 10))).toBeLessThan(1e-6);
    expect(y).not.toBeCloseTo(0.2);
  });

  it("is one undo step per drag", () => {
    const studio = rig();
    const before = crate(studio).transform.position;
    const session = startDrag(studio.document, VIEW, crate(studio), "move", { kind: "axis", axis: 0 }, project(VIEW, origin(studio))!, 0)!;
    const [x, y] = project(VIEW, origin(studio))!;
    for (const dx of [10, 20, 30]) for (const command of session.to([x + dx, y], false)) studio.dispatch(command, "drag");
    expect(crate(studio).transform.position).not.toEqual(before);
    studio.undo();
    expect(crate(studio).transform.position).toEqual(before);
  });
});

describe("rotate and scale gizmos", () => {
  it("turns about the ring's axis by the angle the pointer sweeps", () => {
    const studio = rig();
    const centre = origin(studio);
    // The parent's Y turn leaves Y as it is, so the Y ring lies flat.
    const on = (degrees: number) => {
      const a = (degrees * Math.PI) / 180;
      return project(VIEW, add(centre, [Math.cos(a) * 0.3, 0, -Math.sin(a) * 0.3]))!;
    };
    drag(studio, "rotate", { kind: "ring", axis: 1 }, on(10), on(55));
    expect(crate(studio).transform.rotation[1]).toBeCloseTo(45, 1);
    expect(crate(studio).transform.rotation[0]).toBe(0);
  });

  it("stretches only the axis that is pulled", () => {
    const studio = rig();
    const g = gizmoFor(studio.document, VIEW, crate(studio), "scale")!;
    const start = origin(studio);
    const tip = (k: number) => project(VIEW, add(start, scale(g.axes[0], g.size * k)))!;
    drag(studio, "scale", { kind: "axis", axis: 0 }, tip(1), tip(1.5));
    const [sx, sy, sz] = crate(studio).transform.scale;
    expect(sx).toBeCloseTo(1.5, 1);
    expect([sy, sz]).toEqual([1, 1]);
  });
});
