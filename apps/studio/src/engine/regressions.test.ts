import { afterEach, describe, expect, it, vi } from "vitest";
import { deriveGraph } from "../components/nodes/graph";
import { screenOffset } from "../components/viewport/appearance";
import { canDrag, dragTransform } from "../components/viewport/drag";
import { usesLiveViewport } from "../viewport3d/compile";
import { PreviewTransport } from "../transport/preview";
import { fixedOnSample } from "./apply";
import { edit, rejectedLine, Studio } from "./engine";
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
  it("work on the lamp dial alone among the sample pictures", () => {
    for (const id of PROJECT_IDS) {
      const doc = loadSeed(id)!.document;
      if (usesLiveViewport(doc)) continue;
      const movable = doc.objects.filter((o) => canDrag(doc, o)).map((o) => o.id);
      expect(movable, id).toEqual(id === "architectural-desk-lamp" ? ["dimmer_dial"] : []);
    }
  });

  it("work on the stage and lights of an empty 3D project", () => {
    const doc = loadSeed("empty-studio")!.document;
    const movable = doc.objects.filter((o) => canDrag(doc, o)).map((o) => o.id);
    expect(movable).toEqual(["cyclorama_floor", "softbox_key", "rim_fill"]);
  });
});

describe("where a command places something", () => {
  it.each(["position", "pos"])("reads `%s` for lights, cameras and objects", (key) => {
    const doc = loadSeed("empty-studio")!.document;
    const at = [1, 2, 3];
    const commands = [
      { type: "MoveLight", light: "softbox_key", [key]: at },
      { type: "SetTransform", object: "rim_fill", [key]: at },
      { type: "AddLight", id: "rim_warm", [key]: at },
      { type: "AddCamera", id: "cam_ad", [key]: at },
      { type: "AddObject", id: "can", transform: { [key]: at } },
    ] as unknown as Command[];
    for (const command of commands) edit(doc, command);
    for (const id of ["softbox_key", "rim_fill", "rim_warm", "cam_ad", "can"]) {
      expect(doc.objects.find((o) => o.id === id)!.transform.position, id).toEqual(at);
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

const turn = (studio: Studio, prompt: string) => {
  const { commands, reply } = plan(prompt, studio.document, null);
  return studio.runTurn({ thread: "t", prompt, reply, commands, provider: "local", verify_source: "rules" });
};
const source = (studio: Studio, name = studio.document.main_script) =>
  studio.document.scripts.find((s) => s.name === name)!.source;

describe("knurl pitch from the bot", () => {
  it("rewrites the tooth count and the comment beside it", () => {
    const studio = lamp();
    expect(turn(studio, "knurl pitch 1.3 mm").status).toBe("applied");
    expect(source(studio)).toContain("teeth: 43,");
    expect(source(studio)).toContain("knurlPitch: 1.3,   // mm · 43-tooth radial cut");
    expect(source(studio)).not.toContain("48-tooth");

    studio.undo();
    expect(source(studio)).toContain("// mm · 48-tooth radial cut");
  });
});

describe("modifiers added in Studio", () => {
  const speaker = () => new Studio(loadSeed("rams-speaker-01")!);
  const body = (studio: Studio) => studio.document.objects.find((o) => o.name === "Perforated_Body")!;
  const node = (studio: Studio) => deriveGraph(studio.document).nodes.find((n) => n.title === "Mirror");

  it("reach the script and the graph, and leave both when removed", () => {
    const studio = speaker();
    const nodes = deriveGraph(studio.document).nodes.length;
    const object = body(studio).id;

    studio.dispatch({ type: "AddModifier", object, kind: "mirror" });
    const id = body(studio).modifiers!.at(-1)!.id;
    expect(source(studio)).toContain('{ type: "mirror", axis: "x" },');
    expect(deriveGraph(studio.document).nodes).toHaveLength(nodes + 1);
    expect(node(studio)!.rows).toMatchObject([{ k: "axis", v: "X" }]);

    studio.dispatch({ type: "SetModifierParam", object, modifier: id, param: "axis", value: 2 });
    expect(source(studio)).toContain('axis: "z"');
    expect(node(studio)!.rows).toMatchObject([{ v: "Z" }]);

    studio.dispatch({ type: "UpdateSceneScript", file: studio.document.main_script, source: source(studio).replace('axis: "z"', 'axis: "y"') });
    expect(body(studio).modifiers!.at(-1)!.params.axis).toBe(1);

    studio.dispatch({ type: "RemoveModifier", object, modifier: id });
    expect(source(studio)).not.toContain('type: "mirror"');
    expect(deriveGraph(studio.document).nodes).toHaveLength(nodes);
  });

  it("leaves a seed graph as it was", () => {
    for (const project of PROJECT_IDS) {
      const { document } = new Studio(loadSeed(project)!);
      expect(deriveGraph(document), project).toEqual(document.graph);
    }
  });
});

describe("parts baked into the sample image", () => {
  const object = (studio: Studio, id: string) => studio.document.objects.find((o) => o.id === id)!;

  it("are fixed, but the knob, lights, camera and other projects are not", () => {
    const studio = lamp();
    expect(fixedOnSample(studio.document, object(studio, "travertine_base"))).toBe(true);
    for (const o of studio.document.objects.filter((o) => o.id === "dimmer_dial" || o.light || o.camera)) {
      expect(fixedOnSample(studio.document, o), o.name).toBe(false);
    }
    const speaker = new Studio(loadSeed("rams-speaker-01")!);
    expect(speaker.document.objects.some((o) => fixedOnSample(speaker.document, o))).toBe(false);
  });

  it.each(["move the travertine base left", "rotate the travertine base 30", "scale the travertine base up"])(
    "refuses the bot prompt: %s",
    (prompt) => {
      const studio = lamp();
      const before = structuredClone(object(studio, "travertine_base"));
      const refused = turn(studio, prompt);
      expect(refused.status).toBe("rejected");
      expect(refused.reply).toBe("Nothing was changed: `Travertine_Base` can’t be dragged on the sample image.");
      expect(object(studio, "travertine_base")).toEqual(before);
    },
  );

  it("still lets the knob move", () => {
    const studio = lamp();
    const commands: Command[] = [{ type: "SetTransform", object: "dimmer_dial", position: [0.2, 0.318, 0] }];
    const request = { thread: "t", prompt: "move the dial", reply: "Moved.", commands, provider: "local", verify_source: "rules" };
    expect(studio.runTurn(request).status).toBe("applied");
    expect(object(studio, "dimmer_dial").transform.position[0]).toBe(0.2);
  });
});
