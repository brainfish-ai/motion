import { describe, expect, it } from "vitest";
import {
  applyEvents,
  frameBatcher,
  liveText,
  liveThinking,
  liveTurn,
  thinkingLabel,
  visibleText,
  type TurnEvent,
} from "./stream";

const at = (events: [number, TurnEvent][]) => events.map(([at, event]) => ({ at, event }));
const step = (step: number): TurnEvent => ({ type: "step_start", step, provider: "p", model: "m" });
const base = () => liveTurn(1, "thread_main", "doc", "add a can");

describe("live turn updates", () => {
  it("streams reasoning, then text and tool steps, timing the reasoning", () => {
    let live = applyEvents(base(), at([[0, step(0)], [500, { type: "thinking_delta", text: "Plan " }]]));
    expect(liveThinking(live, 900)).toEqual({ text: "Plan ", ms: 900, active: true });
    live = applyEvents(
      live,
      at([
        [1800, { type: "thinking_delta", text: "it." }],
        [3000, { type: "text_delta", text: "Adding " }],
        [3100, { type: "text_delta", text: "it." }],
        [3200, { type: "tool_start", id: "call-0", name: "apply_scene_ops" }],
        [3300, { type: "tool_end", id: "call_abc", name: "apply_scene_ops", ok: true, summary: "Applied 1 edits." }],
      ]),
    );
    expect(liveThinking(live, 9000)).toEqual({ text: "Plan it.", ms: 3000, active: false });
    expect(liveText(live)).toBe("Adding it.");
    expect(live.steps[0].tools).toEqual([
      { id: "call_abc", name: "apply_scene_ops", status: "ok", summary: "Applied 1 edits.", preview: undefined },
    ]);
  });

  it("drops what a resend or a fallback model replaces", () => {
    const live = applyEvents(
      base(),
      at([
        [0, step(0)],
        [1, { type: "text_delta", text: "kept" }],
        [2, step(1)],
        [3, { type: "text_delta", text: "partial" }],
        [4, { type: "step_reset" }],
        [5, { type: "text_delta", text: "again" }],
      ]),
    );
    expect(liveText(live)).toBe("kept\n\nagain");
    expect(liveText(applyEvents(live, at([[6, step(0)], [7, { type: "text_delta", text: "fresh" }]])))).toBe("fresh");
  });

  it("hides the edit tags text-only models write", () => {
    expect(visibleText('<motion_op>{"type":"x"}</motion_op> Done.')).toBe("Done.");
    expect(visibleText("Warmer now. <motion_op>{")).toBe("Warmer now.");
    expect(visibleText("Sizing <moti")).toBe("Sizing");
  });

  it("labels how long the reasoning took", () => {
    expect(thinkingLabel(400, 1000)).toBe("Thought briefly");
    expect(thinkingLabel(1000, 1000)).toBe("Thought for 1s");
    expect(thinkingLabel(12_400, 1000)).toBe("Thought for 12s");
  });

  it("hands over updates once per frame", () => {
    const frames: (() => void)[] = [];
    const seen: number[][] = [];
    const batch = frameBatcher<number>((items) => seen.push(items), (run) => frames.push(run));
    [1, 2, 3].forEach(batch.push);
    expect(frames).toHaveLength(1);
    frames.shift()!();
    batch.push(4);
    batch.stop();
    frames.shift()!();
    batch.push(5);
    expect(seen).toEqual([[1, 2, 3]]);
    expect(frames).toHaveLength(0);
  });
});
