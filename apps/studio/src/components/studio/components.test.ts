import { describe, expect, it } from "vitest";
import { Studio } from "../../engine/engine";
import { loadSeed } from "../../engine/seeds";
import { entitiesOf } from "../../play/entities";
import { worldPoint } from "../../viewport3d/camera";
import { componentKinds, withComponent } from "./components-model";
import { addLevel, canChangeLevel, levelOf, levelsOf, moveToLevel } from "./levels";

const open = () => new Studio(loadSeed("street-tennis")!);
const get = (studio: Studio, id: string) => studio.document.objects.find((o) => o.id === id)!;

describe("editing components", () => {
  it("changes what the game reads, and undo puts it back", () => {
    const studio = open();
    const before = structuredClone(get(studio, "ball").components!);
    const components = withComponent(before, "rigid_body", { ...before.rigid_body!, mass: 0.2 });
    studio.dispatch({ type: "SetComponents", id: "ball", components });
    expect(entitiesOf(studio.document).find((e) => e.id === "ball")!.rigidBody!.mass).toBe(0.2);
    studio.undo();
    expect(get(studio, "ball").components).toEqual(before);
  });

  it("keeps a slider drag as one undo step", () => {
    const studio = open();
    const before = structuredClone(get(studio, "ball").components!);
    for (const friction of [0.6, 0.7, 0.8]) {
      const now = get(studio, "ball").components!;
      const components = withComponent(now, "rigid_body", { ...now.rigid_body!, friction });
      studio.dispatch({ type: "SetComponents", id: "ball", components }, "components-ball-friction");
    }
    expect(get(studio, "ball").components!.rigid_body!.friction).toBe(0.8);
    studio.undo();
    expect(get(studio, "ball").components).toEqual(before);
  });

  it("removes the last component cleanly and offers levels to groups only", () => {
    expect(withComponent({ script: { file: "game.ts" } }, "script", undefined)).toBeNull();
    const studio = open();
    expect(componentKinds(get(studio, "net"))).toContain("level");
    expect(componentKinds(get(studio, "net_post_l"))).not.toContain("level");
  });
});

describe("levels", () => {
  it("adds a level after the last one", () => {
    const studio = open();
    const { id, commands } = addLevel(studio.document);
    for (const command of commands) studio.dispatch(command, "add");
    expect(levelsOf(studio.document).map((l) => l.object.id)).toEqual(["level_centre", id]);
    expect(get(studio, id).components).toEqual({ level: { order: 2 } });
    studio.undo();
    expect(levelsOf(studio.document)).toHaveLength(1);
  });

  it("moves an object into a level without moving it in the world, as one undo step", () => {
    const studio = open();
    const level = addLevel(studio.document);
    for (const command of level.commands) studio.dispatch(command);
    studio.dispatch({ type: "SetTransform", object: level.id, position: [3, 0, -2], rotation: [0, 90, 0] });
    const parent = get(studio, "rally").parent;
    const where = worldPoint(studio.document, get(studio, "ball"));
    const count = studio.document.objects.length;

    expect(canChangeLevel(studio.document, get(studio, "ball"))).toBe(false);
    expect(canChangeLevel(studio.document, get(studio, "rally"))).toBe(true);
    for (const command of moveToLevel(studio.document, get(studio, "rally"), level.id)) studio.dispatch(command, "move");

    expect(levelOf(studio.document, get(studio, "ball"))!.id).toBe(level.id);
    expect(studio.document.objects).toHaveLength(count);
    worldPoint(studio.document, get(studio, "ball")).forEach((v, i) => expect(v).toBeCloseTo(where[i], 3));
    studio.undo();
    expect(get(studio, "rally").parent).toBe(parent);
    expect(studio.document.objects).toHaveLength(count);
  });
});
