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
    expect(html).not.toContain("Open Models");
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
});
