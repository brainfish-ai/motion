import * as physicsLibrary from "@motion-sdk/core/physics";
import * as gameLibrary from "@motion-sdk/game";
import type { GameDefinition, PlayTestResult } from "@motion-sdk/game";
import { box, modelGeometry } from "@motion-sdk/scene/model";
import { describe, expect, it } from "vitest";
import { loadSeed } from "../engine/seeds";
import { compileScene, emptyLibrary } from "../viewport3d/compile";
import { slugOf } from "./build";
import { blockedReason, secretCheck, speedCheck, winCheck } from "./checks";
import { drawnTriangles, estimateFrame, median, sceneCost, type ShippedScene } from "./estimate";
import { controlsOf, describe as describeGame } from "./portal";
import { gameModule, pageHtml, projectFiles } from "./project-files";

const libraries: Record<string, unknown> = { "@motion-sdk/game": gameLibrary, "@motion-sdk/core/physics": physicsLibrary };

/** What importing game.js gives the player, without a server to import it from. */
function run(code: string): unknown {
  const factory = new Function(code.replace(/^export default/, "return")) as () => (packages: (name: string) => unknown) => unknown;
  return factory()((name) => libraries[name]);
}

const player = { entry: "assets/player-abc.js", css: ["assets/player.css"] };

describe("project files", () => {
  it("turns the scripts into one module that returns the game", () => {
    const doc = loadSeed("street-tennis")!.document;
    const definition = run(gameModule(doc.scripts, doc.main_script)) as GameDefinition;
    expect(definition.title).toBeTruthy();
    expect(Object.keys(definition.actions.buttons).length).toBeGreaterThan(0);
    expect(definition.create).toBeTypeOf("function");
  });

  it("resolves the project's own imports and names the script that does not compile", () => {
    const scripts = [
      { name: "a.ts", source: `import { n } from "./b"; export default n * 2;` },
      { name: "b.ts", source: `export const n: number = 21;` },
    ];
    expect(run(gameModule(scripts, "a.ts"))).toBe(42);
    expect(() => gameModule([{ name: "bad.ts", source: "const = ;" }], "bad.ts")).toThrow(/^bad\.ts: /);
  });

  it("writes a page with relative paths and no outside requests", () => {
    const html = pageHtml(`Tom & "Jerry" <3`, player);
    expect(html).toContain("<title>Tom &#38; &#34;Jerry&#34; &#60;3</title>");
    expect(html).toContain(`src="./assets/player-abc.js"`);
    expect(html).toContain(`href="./assets/player.css"`);
    expect(html).not.toMatch(/https?:|(src|href)="\//);
  });

  it("carries the scene and the entities beside the page", () => {
    const doc = loadSeed("street-tennis")!.document;
    const files = projectFiles(doc, { version: 1 }, player);
    expect(Object.keys(files)).toEqual(["index.html", "scene.json", "game.js", "entities.json"]);
    expect(JSON.parse(files["scene.json"])).toEqual({ version: 1 });
    // Tennis asks for the objects with components only, to keep its page small.
    const shipped = (JSON.parse(files["entities.json"]) as { id: string }[]).map((e) => e.id);
    expect(shipped).toEqual(expect.arrayContaining(["ball", "net", "athlete_near", "athlete_far"]));
    expect(shipped.length).toBeLessThan(doc.objects.length / 10);
  });
});

describe("portal details", () => {
  const actions = {
    buttons: { swing: { keys: ["Space"], label: "Swing" } },
    axes: {
      x: { negative: ["KeyA", "ArrowLeft"], positive: ["KeyD", "ArrowRight"], touch: "stick-x" as const },
      turbo_charge: { positive: ["ShiftLeft"] },
    },
  };

  it("names the controls as a player reads them", () => {
    expect(controlsOf(actions)).toEqual([
      { action: "Move left and right", keys: ["A", "Left arrow", "D", "Right arrow"], touch: true },
      { action: "Turbo charge", keys: ["Shift"] },
      { action: "Swing", keys: ["Space"] },
    ]);
    expect(describeGame("Rally", actions)).toBe("Rally. Play in the browser: move left and right with A and D, turbo charge with Shift, swing with Space.");
  });

  it("makes a web safe slug", () => {
    expect(slugOf("Street Tennis: Café Cup!")).toBe("street-tennis-cafe-cup");
    expect(slugOf("***")).toBe("game");
    expect(slugOf("x".repeat(80))).toHaveLength(48);
  });
});

const result = (winnable: boolean, ok = true): PlayTestResult => ({
  before: {
    skills: [{ skill: "beginner", runs: 4, wins: winnable ? 1 : 0, winRate: winnable ? 0.25 : 0, score: 1, seconds: 20 }],
    goals: [{ goal: { metric: "winRate.beginner", label: "Beginners rarely win" }, value: 0.25, ok }],
    runs: 4,
    seconds: 80,
    stats: {},
    moments: [],
    replayMatches: true,
    winnable,
  },
  after: null,
  proposal: null,
});

describe("checks that gate export", () => {
  it("fails a game nobody won and warns when its goals are missed", () => {
    expect(winCheck(result(true))).toMatchObject({ status: "pass", evidence: ["Beginner: won 1 of 4 runs (25%)"] });
    expect(winCheck(result(true, false))).toMatchObject({ status: "warn", evidence: expect.arrayContaining(["Beginners rarely win"]) });
    expect(winCheck(result(false)).status).toBe("fail");
  });

  it("blocks on a failure or a check still running, never on a warning", () => {
    const pass = secretCheck(loadSeed("street-tennis")!.document);
    expect(blockedReason([pass, { ...pass, status: "warn" }])).toBeNull();
    expect(blockedReason([winCheck(result(false))])).toContain("No run was won");
    expect(blockedReason([{ ...pass, status: "running" }])).toBe("Checks are still running.");
  });
});

describe("frame rate estimate", () => {
  it("caps at 60 and falls with slower simulation or more geometry", () => {
    const light = { draws: 40, triangles: 20_000 };
    expect(estimateFrame(0.2, light).fps).toBe(60);
    expect(estimateFrame(6, light).fps).toBeLessThan(40);
    expect(estimateFrame(0.2, { draws: 800, triangles: 2_000_000 }).fps).toBeLessThan(20);
    expect(speedCheck(0.2, light).status).toBe("pass");
    expect(speedCheck(6, light)).toMatchObject({ status: "warn", detail: expect.stringContaining("An estimate") });
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it("counts triangles the way the renderer builds each shape", () => {
    // Checked against `motion-sdk glb`.
    const shapes: [object, number][] = [
      [{ box: {} }, 12],
      [{ rounded_box: { radius: 0.1 } }, 1728],
      [{ sphere: { radius: 0.05, segments: 12 } }, 576],
      [{ sphere: { radius: 1, segments: 48 } }, 9216],
      [{ cylinder: { segments: 24 } }, 432],
      [{ cone: { segments: 12 } }, 204],
      [{ capsule: {} }, 8192],
      [{ torus: {} }, 6144],
      [{ plane: {} }, 2],
    ];
    for (const [shape, triangles] of shapes) expect(drawnTriangles(shape)).toBe(triangles);
    expect(drawnTriangles(modelGeometry(box([1, 1, 1])))).toBe(12);
  });

  it("counts the shipped scene, where a game's small spheres have fewer sides", () => {
    const doc = loadSeed("street-tennis")!.document;
    const ball = { ...doc.objects.find((o) => o.geometry)!, id: "ball", parent: null, visible: true, material: undefined, instances: [], geometry: { type: "sphere" as const, radius: 0.03 } };
    const scene = compileScene({ ...doc, objects: [ball], materials: [] }, { aspect: 1, outputAspect: 1, library: emptyLibrary() }) as unknown as ShippedScene;
    expect(sceneCost(scene)).toEqual({ draws: 1, triangles: 576 });
  });

  it("counts draws once per shape and material, every instance, and nothing hidden", () => {
    const mesh = (material: string) => ({ geometry: { box: {} }, material });
    const instances = { list: [{}, {}, {}] };
    expect(sceneCost({ nodes: { a: { mesh: mesh("red") }, b: { mesh: { ...mesh("red"), instances } }, c: { mesh: mesh("blue") }, d: { mesh: mesh("green"), visible: false }, e: {} } })).toEqual({
      draws: 2,
      triangles: 60,
    });
  });
});
