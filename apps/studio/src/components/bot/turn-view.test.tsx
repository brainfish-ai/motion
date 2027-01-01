import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { applyEvents, liveTurn } from "../../agent/stream";
import type { Turn } from "../../engine/types";
import { LiveTurnView } from "./LiveTurnView";
import { ThinkingBlock } from "./ThinkingBlock";
import { TurnView } from "./TurnView";

const turn = (patch: Partial<Turn>): Turn => ({
  id: "turn_1",
  thread: "thread_main",
  branch: "main",
  label: "Bot: x",
  prompt: "can you help",
  reply: "No model is connected.",
  status: "applied",
  ops: [],
  duration_ms: 3,
  provider: "local rules",
  verify_source: "local",
  verify: { passed: true, clips: 0, checks: [] },
  file: "scene.ts",
  added: 0,
  removed: 0,
  diff: [],
  inverse: [],
  ...patch,
});

describe("turn view", () => {
  it("says no model is connected instead of an op count, with a way to fix it", () => {
    const html = renderToStaticMarkup(<TurnView turn={turn({ no_model: "Anthropic: no API key" })} latest={false} />);
    expect(html).toContain("No model connected");
    expect(html).not.toContain("0 ops");
    expect(html).not.toContain("3 ms");
    expect(html).toContain("Open Models");
  });

  it("folds finished reasoning and shows the preview thumbnails", () => {
    const html = renderToStaticMarkup(
      <TurnView
        turn={turn({
          reply: "Added a can.",
          thinking: { text: "secret plan", ms: 4200 },
          previews: [{ frame: 72, view: "side", width: 960, height: 540, thumbnail: "data:image/png;base64,AA==" }],
        })}
        latest={false}
      />,
    );
    expect(html).toContain("Thought for 4s");
    expect(html).not.toContain("secret plan");
    expect(html).toContain('alt="Preview: Frame 72 · side"');
    const sheet = renderToStaticMarkup(
      <TurnView
        turn={turn({ previews: [{ frame: 0, frames: [0, 29, 58], view: "camera", width: 960, height: 364 }] })}
        latest={false}
      />,
    );
    expect(sheet).toContain("Frames 0, 29, 58 · camera");
    expect(html).not.toContain("Open Models");
  });

  it("says who saw a preview, and when nothing reviewed the turn", () => {
    const shot = { frame: 0, view: "camera", width: 960, height: 540 };
    const html = renderToStaticMarkup(
      <TurnView
        turn={turn({
          previews: [shot, { ...shot, viewer: "reviewer" }],
          unreviewed: "no vision reviewer is connected",
          project_skills: ["house-style"],
        })}
        latest={false}
      />,
    );
    expect(html).toContain('title="Frame 0 · camera · 960×540"');
    expect(html).toContain("seen by the vision reviewer");
    expect(html).not.toContain("seen by the model");
    expect(html).toContain("Not reviewed: no vision reviewer is connected.");
    expect(html).toContain("Project skills used: house-style");
  });

  it("keeps the reasoning open while it streams", () => {
    const open = renderToStaticMarkup(<ThinkingBlock text="Weighing it" ms={10} active briefMs={1000} />);
    expect(open).toContain("Thinking…");
    expect(open).toContain("Weighing it");
    const brief = renderToStaticMarkup(<ThinkingBlock text="x" ms={200} active={false} briefMs={1000} />);
    expect(brief).toContain("Thought briefly");
  });

  it("shows a running turn's prompt, reply, tools and progress row", () => {
    const live = applyEvents(liveTurn(1, "thread_main", "doc", "add a can"), [
      { at: 0, event: { type: "step_start", step: 0, provider: "p", model: "m" } },
      { at: 1, event: { type: "text_delta", text: "Adding a can." } },
      { at: 2, event: { type: "tool_start", id: "c1", name: "render_preview" } },
    ]);
    const html = renderToStaticMarkup(<LiveTurnView live={live} />);
    for (const part of ["add a can", "Adding a can.", "Rendering a preview", "Working on it…"]) {
      expect(html).toContain(part);
    }
  });

  it("renders SVG/2D thinking, tool-call cards, readable unsupported-field error, and inline preview", () => {
    const live = applyEvents(liveTurn(2, "thread_main", "doc", "Create a 2D SVG intro with a wipe shot transition"), [
      { at: 0, event: { type: "step_start", step: 0, provider: "mock", model: "mock-1" } },
      { at: 100, event: { type: "thinking_delta", text: "Planning orthographic camera, SVG mark, text entrance, and clip reveal." } },
      { at: 200, event: { type: "tool_start", id: "t1", name: "apply_scene_ops" } },
      {
        at: 300,
        event: {
          type: "tool_end",
          id: "t1",
          name: "apply_scene_ops",
          ok: false,
          summary: "AddObject: `html` nodes are not supported by the installed @motion-sdk/core 0.8.0 webgl WASM runtime",
        },
      },
      { at: 400, event: { type: "tool_start", id: "t2", name: "apply_scene_ops" } },
      {
        at: 500,
        event: {
          type: "tool_end",
          id: "t2",
          name: "apply_scene_ops",
          ok: true,
          summary: "Applied SetActiveCamera, SetSvg, SetText, SetNode2d, SetShots",
        },
      },
      { at: 600, event: { type: "tool_start", id: "t3", name: "render_preview" } },
      {
        at: 700,
        event: {
          type: "tool_end",
          id: "t3",
          name: "render_preview",
          ok: true,
          summary: "Rendered frame 24",
          preview: { frame: 24, view: "camera", width: 960, height: 540, thumbnail: "data:image/png;base64,AA==" },
        },
      },
      { at: 800, event: { type: "text_delta", text: "Added the SVG emblem, kinetic title, and wipe transition." } },
    ]);
    const html = renderToStaticMarkup(<LiveTurnView live={live} />);
    expect(html).toContain("Thought briefly");
    expect(html).toContain("Editing the scene");
    expect(html).toContain("html` nodes are not supported");
    expect(html).toContain("Applied SetActiveCamera, SetSvg, SetText, SetNode2d, SetShots");
    expect(html).toContain("Rendering a preview");
    expect(html).toContain('alt="Preview: Frame 24 · camera"');
    expect(html).toContain("Added the SVG emblem, kinetic title, and wipe transition.");

    // While reasoning streams before any tool or text arrives, thinking stays expanded.
    const streaming = applyEvents(liveTurn(3, "thread_main", "doc", "Build SVG intro"), [
      { at: 0, event: { type: "step_start", step: 0, provider: "mock", model: "mock-1" } },
      { at: 100, event: { type: "thinking_delta", text: "Planning orthographic camera and SVG mark." } },
    ]);
    const streamingHtml = renderToStaticMarkup(<LiveTurnView live={streaming} />);
    expect(streamingHtml).toContain("Thinking…");
    expect(streamingHtml).toContain("Planning orthographic camera and SVG mark.");
  });
});
