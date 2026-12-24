import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Studio } from "./engine";
import * as fmt from "./format";
import { loadSeed, PROJECT_IDS } from "./seeds";
import { fromTemplate, nameFrom, slug } from "./templates";
import { lineCount } from "./script";
import type { Command } from "./types";

interface Step {
  op: "undo" | "redo" | "dispatch" | "edit_script" | "turn";
  command?: Command;
  coalesce?: string;
  file?: string;
  replace?: [string, string];
  prompt?: string;
  commands?: Command[];
}

const fixture = (name: string) =>
  JSON.parse(readFileSync(new URL(`../../fixtures/${name}`, import.meta.url), "utf8"));

function state(studio: Studio, error: string | null, files: string[]) {
  const s = studio.snapshot();
  const doc = s.document;
  const t = s.turns.at(-1);
  return {
    error,
    branch: s.branch,
    branches: s.branches,
    undo: s.undo,
    redo: s.redo,
    turnStatuses: s.turns.map((turn) => turn.status),
    turn: t
      ? {
          status: t.status,
          label: t.label,
          reply: t.reply,
          ops: t.ops,
          diff: t.diff,
          added: t.added,
          removed: t.removed,
          passed: t.verify.passed,
          clips: t.verify.clips,
          checks: t.verify.checks.filter((c) => c.label !== "Check time"),
        }
      : null,
    objects: doc.objects,
    materials: doc.materials,
    post: doc.post,
    timeline: doc.timeline,
    environment: doc.environment ?? null,
    activeCamera: doc.active_camera ?? null,
    script: doc.scripts.find((x) => x.name === doc.main_script)?.source ?? null,
    diagnostics: s.diagnostics.map((d) => d.line),
    ...(files.length > 0 && {
      files: files.map((name) => doc.scripts.find((x) => x.name === name)!.source),
    }),
  };
}

function run(project: string, steps: Step[], files: string[] = []) {
  const studio = new Studio(loadSeed(project)!);
  const states = [state(studio, null, files)];
  for (const step of steps) {
    let error: string | null = null;
    const attempt = (action: () => void) => {
      try {
        action();
      } catch (e) {
        error = (e as Error).message;
      }
    };
    if (step.op === "undo") studio.undo();
    else if (step.op === "redo") studio.redo();
    else if (step.op === "dispatch") attempt(() => studio.dispatch(step.command!, step.coalesce));
    else if (step.op === "edit_script") {
      const file = step.file!;
      const source = studio.document.scripts.find((s) => s.name === file)!.source;
      attempt(() =>
        studio.dispatch({ type: "UpdateSceneScript", file, source: source.replace(...step.replace!) }),
      );
    } else {
      studio.runTurn({
        thread: "thread_brass",
        prompt: step.prompt!,
        reply: "Done.",
        commands: step.commands!,
        provider: "local rules",
        verify_source: "local rules",
      });
    }
    states.push(state(studio, error, files));
  }
  return states;
}

describe("conformance with the Rust engine", () => {
  const scenarios: { name: string; project: string; steps: Step[]; files?: string[] }[] = fixture("scenarios.json");
  const expected: { states: unknown[] }[] = fixture("expected.json");

  it.each(scenarios.map((s, i) => [s.name, i] as const))("%s", (_, i) => {
    const states = JSON.parse(JSON.stringify(run(scenarios[i].project, scenarios[i].steps, scenarios[i].files)));
    expect(states).toEqual(expected[i].states);
  });
});

describe("projects", () => {
  it("opens every sample with consistent script bindings", () => {
    for (const id of PROJECT_IDS) {
      const studio = new Studio(loadSeed(id)!);
      expect(studio.verify().passed, id).toBe(true);
      expect(studio.snapshot().diagnostics, id).toEqual([]);
    }
  });

  it("stores each sample's real line count", () => {
    for (const id of PROJECT_IDS) {
      const doc = loadSeed(id)!.document;
      expect(lineCount(doc), id).toBe(doc.loc);
    }
  });

  it("creates projects from templates", () => {
    expect(nameFrom("Create a walnut desk speaker for the office", "product")).toBe("Walnut Desk Speaker");
    expect(nameFrom("set roughness to 0.4 and move the softbox right", "product")).toBe("Roughness Softbox Right");
    expect(slug("Walnut Desk Speaker")).toBe("walnut-desk-speaker");
    const studio = new Studio(fromTemplate("architecture", "", "Courtyard Two"));
    expect(studio.snapshot().document.id).toBe("courtyard-two");
    expect(studio.snapshot().turns).toEqual([]);
  });

  it("merges a slider drag into one undo step", () => {
    const studio = new Studio(loadSeed("architectural-desk-lamp")!);
    const before = studio.snapshot().undo.length;
    for (const value of [0.3, 0.4, 0.5]) {
      studio.dispatch({ type: "SetMaterialParam", material: "brass", param: "roughness", value }, "drag");
    }
    expect(studio.snapshot().undo.length).toBe(before + 1);
    studio.undo();
    expect(studio.document.materials[0].roughness).toBe(0.24);
  });

  it("formats numbers like the Rust engine", () => {
    expect(fmt.num(9, 1)).toBe("9.0");
    expect(fmt.num(-0.0001)).toBe("0");
    expect(fmt.vec3([-1.8, 2.6, 1], 1)).toBe("[-1.8, 2.6, 1.0]");
  });
});
