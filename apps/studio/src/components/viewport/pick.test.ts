import { describe, expect, it } from "vitest";
import { loadSeed } from "../../engine/seeds";
import type { SceneDocument, SceneObject, Vec3 } from "../../engine/types";
import { project, type View } from "../../viewport3d/camera";
import { groupOf, pickObject, selectionBounds, selectionRect } from "./pick";

const VIEW: View = { position: [0, 3, 6], target: [0, 0, 0], fov: 40, width: 800, height: 600 };

const object = (id: string, parent: string, over: Partial<SceneObject> = {}): SceneObject => ({
  id,
  name: id,
  kind: "mesh",
  parent,
  visible: true,
  locked: false,
  transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  ...over,
});

const at = (x: number, y: number, z: number) => ({ transform: { position: [x, y, z] as Vec3, rotation: [0, 0, 0] as Vec3, scale: [1, 1, 1] as Vec3 } });

function scene(): SceneDocument {
  const doc = structuredClone(loadSeed("empty-studio")!.document);
  const root = doc.objects.find((o) => o.kind === "root")!.id;
  doc.objects = [
    doc.objects.find((o) => o.id === root)!,
    object("pegs", root, {
      geometry: { type: "box", size: [0.3, 0.3, 0.3] },
      instances: [{ position: [-1.5, 0, 0] }, { position: [1.5, 0, 0] }],
    }),
    object("player", root, { kind: "group", ...at(0, 0, 1) }),
    object("body", "player", { geometry: { type: "box", size: [0.6, 0.8, 0.4] }, ...at(0, 0.4, 0) }),
    object("head", "player", { geometry: { type: "sphere", radius: 0.15 }, ...at(0, 1, 0) }),
    object("ball", root, { geometry: { type: "sphere", radius: 0.03 }, ...at(0.9, 0.5, 1) }),
    // A thin ring: the middle is open, so what is behind it can be picked.
    object("hoop", root, { geometry: { type: "torus", radius: 0.5, tube: 0.03 }, ...at(0.8, 0.02, -1.5) }),
  ];
  return doc;
}

const click = (doc: SceneDocument, point: Vec3, dx = 0) => {
  const [x, y] = project(VIEW, point)!;
  return pickObject(doc, VIEW, x + dx, y);
};

describe("picking", () => {
  const doc = scene();

  it("hits every copy of an instanced mesh, not only the object's own origin", () => {
    expect(click(doc, [-1.5, 0, 0])).toBe("pegs");
    expect(click(doc, [1.5, 0, 0])).toBe("pegs");
    expect(click(doc, [0.6, 0, 0])).toBeNull();
  });

  it("picks the part under the pointer, and the character on an Alt click", () => {
    expect(click(doc, [0, 1, 1])).toBe("head");
    expect(click(doc, [0, 0.3, 1.2])).toBe("body");
    expect(groupOf(doc, "head", null)).toBe("player");
    expect(groupOf(doc, "head", "player")).toBe("player");
    expect(groupOf(doc, "ball", null)).toBe("ball");
  });

  it("gives a small ball a few pixels of room", () => {
    expect(click(doc, [0.9, 0.5, 1])).toBe("ball");
    const [edge] = project(VIEW, [0.93, 0.5, 1])!;
    const [centre] = project(VIEW, [0.9, 0.5, 1])!;
    expect(click(doc, [0.9, 0.5, 1], edge - centre + 3)).toBe("ball");
    expect(click(doc, [0.9, 0.5, 1], 20)).toBeNull();
  });

  it("tests the triangles, not the box around them", () => {
    expect(click(doc, [0.8, 0.02, -1.5])).toBeNull();
    expect(click(doc, [1.3, 0.02, -1.5])).toBe("hoop");
  });
});

describe("selection bounds", () => {
  const doc = scene();
  const find = (id: string) => doc.objects.find((o) => o.id === id)!;

  it("spans all copies of an instanced mesh", () => {
    const bounds = selectionBounds(doc, find("pegs"))!;
    expect([bounds.min[0], bounds.max[0]]).toEqual([-1.65, 1.65]);
  });

  it("covers everything a group holds", () => {
    const bounds = selectionBounds(doc, find("player"))!;
    expect(bounds.max[1]).toBeCloseTo(1.15);
    expect(bounds.min[1]).toBeCloseTo(0);
    expect(selectionRect(doc, VIEW, find("player"))!.height).toBeGreaterThan(50);
  });
});
