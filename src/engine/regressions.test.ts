import { afterEach, describe, expect, it, vi } from "vitest";
import { screenOffset } from "../components/viewport/appearance";
import { canDrag, dragTransform } from "../components/viewport/drag";
import { PreviewTransport } from "../transport/preview";
import { rejectedLine, Studio } from "./engine";
import { plan } from "./planner";
import { checkSyntax } from "./script";
import { loadSeed, PROJECT_IDS } from "./seeds";
import { nameFrom, slug } from "./templates";
import type { Command } from "./types";

const lamp = () => new Studio(loadSeed("architectural-desk-lamp")!);

describe("opening a folder in the browser preview", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads the chosen project", async () => {
    const seed = loadSeed("architectural-desk-lamp")!;
    const file = (path: string, text: string) => ({ webkitRelativePath: `lamp/${path}`, text: async () => text });
    const { scripts, ...scene } = seed.document;
    const files = [
      file("project.motion.json", JSON.stringify({ name: "From Disk", scripts: scripts.map((s) => s.name) })),
      file("scene/scene.json", JSON.stringify(scene)),
      ...scripts.map((s) => file(`scene/${s.name}`, s.source)),
    ];
    const input = { files, onchange: () => {}, click: () => input.onchange() };
    vi.stubGlobal("document", { createElement: () => input });

    const snapshot = await new PreviewTransport().openFolder();
    expect(snapshot?.document.id).toBe(seed.document.id);
    expect(snapshot?.document.scripts).toEqual(scripts);
    expect(snapshot?.threads[0].title).toBe("From Disk");
  });
});

describe("project slugs", () => {
  it("caps very long names", () => {
    const long = slug(`walnut ${"a".repeat(480)}`);
    expect(long.length).toBeLessThanOrEqual(48);
    expect(long.endsWith("-")).toBe(false);
  });

  it("keeps version dots but never a path", () => {
    expect(slug("Chrono v2.1 Study")).toBe("chrono-v2.1-study");
    expect(nameFrom("Create a chrono v2.1 watch", "product")).toMatch(/v2\.1/i);
    for (const hostile of ["../../etc/passwd", "..", "a/..\\b", ".hidden."]) {
      const out = slug(hostile);
      expect(out, hostile).not.toMatch(/\.\.|[/\\]|^\.|\.$/);
    }
  });
});

describe("viewport drag", () => {
  const from = { position: [0.1, 0.3, 0], rotation: [0, 90, 0], scale: [1, 1, 1] } as const;
  const start = () => structuredClone(from) as unknown as Parameters<typeof dragTransform>[1];

  it("moves the object as far on screen as the pointer moved", () => {
    const width = 1280;
    const moved = dragTransform("move", start(), 40, -20, width).position!;
    const offset = screenOffset([moved[0] - from.position[0], moved[1] - from.position[1], 0]);
    expect(Math.abs((offset[0] / 100) * width - 40)).toBeLessThan(1);
    expect(Math.abs((offset[1] / 100) * width * (9 / 16) + 20)).toBeLessThan(1);
  });

  it("barely moves on a one pixel drag", () => {
    const moved = dragTransform("move", start(), 1, 0, 1280).position!;
    expect(Math.abs(moved[0] - from.position[0])).toBeLessThan(0.002);
  });
});

describe("viewport transform tools", () => {
  it("work on the lamp dial and nothing else", () => {
    for (const id of PROJECT_IDS) {
      const doc = loadSeed(id)!.document;
      const movable = doc.objects.filter((o) => canDrag(doc, o)).map((o) => o.id);
      expect(movable, id).toEqual(id === "architectural-desk-lamp" ? ["dimmer_dial"] : []);
    }
  });
});

describe("diff counts", () => {
  it("match the rows shown", () => {
    const studio = lamp();
    const commands: Command[] = [
      { type: "SetMaterialParam", material: "brass", param: "roughness", value: 0.4 },
      { type: "SetModifierParam", object: "dimmer_dial", modifier: "radial_knurl", param: "pitch_mm", value: 0.9 },
      { type: "SetPostParam", param: "exposure_ev", value: 0.6 },
    ];
    const turn = studio.runTurn({
      thread: "thread_brass",
      prompt: "tune",
      reply: "Done.",
      commands,
      provider: "local rules",
      verify_source: "local rules",
    });
    expect(turn.reply).toBe("Done.");
    expect(turn.status).toBe("applied");
    expect(turn.added).toBeGreaterThan(0);
    expect(turn.added).toBe(turn.diff.filter((l) => l.sign === "+").length);
    expect(turn.removed).toBe(turn.diff.filter((l) => l.sign === "-").length);
    for (const id of PROJECT_IDS) {
      for (const seeded of loadSeed(id)!.turns) {
        expect(seeded.added).toBe(seeded.diff.filter((l) => l.sign === "+").length);
        expect(seeded.removed).toBe(seeded.diff.filter((l) => l.sign === "-").length);
      }
    }
  });
});

describe("script and value validation", () => {
  it("warns about an empty script instead of passing it", () => {
    expect(checkSyntax("lamp.scene.ts", "")[0]?.message).toContain("empty");
    expect(checkSyntax("lamp.scene.ts", "// only a comment\n")).not.toEqual([]);
  });

  it("rejects an out of range value typed into the script", () => {
    const studio = lamp();
    const file = studio.document.main_script;
    const source = studio.document.scripts.find((s) => s.name === file)!.source;
    const edited = source.replace("roughness: 0.24", "roughness: -5");
    expect(edited).not.toBe(source);
    expect(() => studio.dispatch({ type: "UpdateSceneScript", file, source: edited })).toThrow(/roughness/);
    expect(studio.document.materials.find((m) => m.id === "brass")!.roughness).toBe(0.24);
  });
});

describe("a refused script edit", () => {
  const broken = () => {
    const studio = lamp();
    const file = studio.document.main_script;
    const source = studio.document.scripts.find((s) => s.name === file)!.source;
    const edited = source.replace("roughness: 0.24", "roughness: -5");
    const line = edited.split("\n").findIndex((l) => l.includes("roughness: -5")) + 1;
    return { studio, file, edited, line };
  };

  it("is attributed to the offending line, even after the file was cleared", () => {
    const { studio, file, edited, line } = broken();
    studio.dispatch({ type: "UpdateSceneScript", file, source: "" });
    expect(line).toBeGreaterThan(1);
    expect(rejectedLine(studio.document, file, edited)).toBe(line);
  });

  it("names no line when nothing is refused", () => {
    const { studio, file } = broken();
    const source = studio.document.scripts.find((s) => s.name === file)!.source;
    expect(rejectedLine(studio.document, file, source)).toBeNull();
  });
});

describe("object lock", () => {
  const locked = () => {
    const studio = lamp();
    studio.dispatch({ type: "SetLocked", object: "dimmer_dial", locked: true });
    return studio;
  };

  it("protects the locked object's material", () => {
    expect(() =>
      locked().dispatch({ type: "SetMaterialParam", material: "brass", param: "roughness", value: 0.5 }),
    ).toThrow(/locked/);
  });

  it("makes the bot refuse and say why", () => {
    const studio = locked();
    const prompt = "brass roughness 0.5";
    const planned = plan(prompt, studio.document, "dimmer_dial");
    const turn = studio.runTurn({
      thread: "thread_brass",
      prompt,
      reply: planned.reply,
      commands: planned.commands.length
        ? planned.commands
        : [{ type: "SetMaterialParam", material: "brass", param: "roughness", value: 0.5 }],
      provider: "local rules",
      verify_source: "local rules",
    });
    expect(turn.status).toBe("rejected");
    expect(turn.reply).toMatch(/locked/);
    expect(studio.document.materials.find((m) => m.id === "brass")!.roughness).toBe(0.24);
  });
});
