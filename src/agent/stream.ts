// Live updates of a running turn. Mirrors `TurnEvent` in crates/studio-agent/src/events.rs.

import type { PreviewShot } from "../engine/types";

export type TurnEvent =
  | { type: "step_start"; step: number; provider: string; model: string }
  | { type: "step_reset" }
  | { type: "text_delta"; text: string }
  | { type: "thinking_delta"; text: string }
  | { type: "tool_start"; id: string; name: string }
  | { type: "tool_end"; id: string; name: string; ok: boolean; summary: string; preview?: PreviewShot }
  | { type: "turn_done" }
  | { type: "error"; message: string };

/** An event as the desktop sends it, tagged with the turn it belongs to. */
export type TurnUpdate = TurnEvent & { thread: string; turn_id: string };

export interface TimedEvent {
  event: TurnEvent;
  /** When it arrived, so batching does not distort how long reasoning took. */
  at: number;
}

export interface LiveTool {
  id: string;
  name: string;
  status: "running" | "ok" | "failed";
  summary: string;
  preview?: PreviewShot;
}

export interface LiveStep {
  step: number;
  text: string;
  thinking: string;
  tools: LiveTool[];
  startedAt: number;
  /** When the step's reasoning ended, or `null` while it may still be arriving. */
  thoughtAt: number | null;
}

/** The turn on screen while it runs. */
export interface LiveTurn {
  run: number;
  thread: string;
  project: string;
  prompt: string;
  steps: LiveStep[];
}

export const liveTurn = (run: number, thread: string, project: string, prompt: string): LiveTurn => ({
  run,
  thread,
  project,
  prompt,
  steps: [],
});

const emptyStep = (step: number, at: number): LiveStep => ({
  step,
  text: "",
  thinking: "",
  tools: [],
  startedAt: at,
  thoughtAt: null,
});

function apply(steps: LiveStep[], { event, at }: TimedEvent): LiveStep[] {
  if (event.type === "step_start") {
    // A fallback model or a repeated step replaces what it supersedes.
    return [...steps.filter((s) => s.step < event.step), emptyStep(event.step, at)];
  }
  if (event.type === "turn_done" || event.type === "error") return steps;
  const last = steps.at(-1) ?? emptyStep(0, at);
  const head = steps.slice(0, -1);
  const thought = last.thoughtAt ?? (last.thinking ? at : null);
  switch (event.type) {
    case "step_reset":
      return [...head, emptyStep(last.step, at)];
    case "thinking_delta":
      return [...head, { ...last, thinking: last.thinking + event.text, thoughtAt: null }];
    case "text_delta":
      return [...head, { ...last, text: last.text + event.text, thoughtAt: thought }];
    case "tool_start": {
      const tool: LiveTool = { id: event.id, name: event.name, status: "running", summary: "" };
      return [...head, { ...last, tools: [...last.tools, tool], thoughtAt: thought }];
    }
    case "tool_end": {
      const done: LiveTool = {
        id: event.id,
        name: event.name,
        status: event.ok ? "ok" : "failed",
        summary: event.summary,
        preview: event.preview,
      };
      let at = last.tools.findIndex((t) => t.id === event.id && t.status === "running");
      // Some endpoints number calls only after they stream, so fall back to the name.
      if (at < 0) at = last.tools.findIndex((t) => t.name === event.name && t.status === "running");
      const tools = at < 0 ? [...last.tools, done] : last.tools.map((t, i) => (i === at ? done : t));
      return [...head, { ...last, tools, thoughtAt: thought }];
    }
  }
}

export function applyEvents(live: LiveTurn, events: TimedEvent[]): LiveTurn {
  return { ...live, steps: events.reduce(apply, live.steps) };
}

/** The reasoning of the whole turn so far, how long it took, and whether it is still arriving. */
export function liveThinking(live: LiveTurn, now: number): { text: string; ms: number; active: boolean } {
  const thinking = live.steps.filter((s) => s.thinking);
  const last = live.steps.at(-1);
  return {
    text: thinking.map((s) => s.thinking).join("\n\n"),
    ms: thinking.reduce((sum, s) => sum + Math.max(0, (s.thoughtAt ?? now) - s.startedAt), 0),
    active: !!last?.thinking && last.thoughtAt === null,
  };
}

/** Reply text as it reads: the edit tags that text-only models write are left out. */
export function visibleText(text: string): string {
  return text
    .replace(/<motion_[a-z]+>[\s\S]*?(<\/motion_[a-z]+>|$)/g, "")
    .replace(/<\/?[a-z_]*$/i, "")
    .trim();
}

export const liveText = (live: LiveTurn) =>
  live.steps
    .map((s) => visibleText(s.text))
    .filter(Boolean)
    .join("\n\n");

export function thinkingLabel(ms: number, briefMs: number): string {
  return ms < briefMs ? "Thought briefly" : `Thought for ${Math.max(1, Math.round(ms / 1000))}s`;
}

const TOOL_LABELS: Record<string, string> = {
  apply_scene_ops: "Editing the scene",
  generate_asset: "Generating an image",
  generate_asset_batch: "Generating asset batch",
  generate_svg: "Generating SVG",
  vectorize_asset: "Vectorizing an image",
  inspect_scene: "Reading the scene",
  read_notes: "Reading project notes",
  write_notes: "Saving project notes",
  load_skill: "Loading a skill",
  render_preview: "Rendering a preview",
};

export const toolLabel = (name: string) => TOOL_LABELS[name] ?? name.replaceAll("_", " ");

/** Collects items and hands them over once per animation frame. */
export function frameBatcher<T>(
  flush: (items: T[]) => void,
  schedule: (run: () => void) => void = (run) =>
    typeof requestAnimationFrame === "function" ? void requestAnimationFrame(run) : void setTimeout(run, 16),
) {
  let queue: T[] = [];
  let stopped = false;
  const run = () => {
    const items = queue;
    queue = [];
    if (!stopped && items.length) flush(items);
  };
  return {
    push(item: T) {
      if (stopped) return;
      queue.push(item);
      if (queue.length === 1) schedule(run);
    },
    stop() {
      stopped = true;
      queue = [];
    },
  };
}
