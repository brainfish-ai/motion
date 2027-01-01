import { afterEach, describe, expect, it, vi } from "vitest";
import { connectionKey } from "../agent/routing";
import type { TurnEvent } from "../agent/stream";
import type { Snapshot } from "../engine/types";
import { transport } from "../transport";
import { useStudio } from "./studio";

/** A turn that runs until the test ends it. */
function runningTurn() {
  let finish!: (snapshot: Snapshot) => void;
  const botTurn = vi
    .spyOn(transport, "botTurn")
    .mockImplementation(() => new Promise<Snapshot>((resolve) => (finish = resolve)));
  return { botTurn, finish: () => finish(useStudio.getState().snapshot!) };
}

describe("a running turn", () => {
  afterEach(() => vi.restoreAllMocks());

  it("is steered by what is sent next, on its own thread", async () => {
    await useStudio.getState().openSample("empty-studio");
    const turn = runningTurn();
    const steer = vi.spyOn(transport, "steerTurn").mockResolvedValue(true);
    const thread = useStudio.getState().thread;
    const first = useStudio.getState().send("add a can");
    useStudio.setState({ thread: "another" });

    expect(await useStudio.getState().send(" make it red ")).toBe(true);
    expect(steer).toHaveBeenCalledWith(thread, "make it red");
    expect(turn.botTurn).toHaveBeenCalledTimes(1);

    steer.mockResolvedValue(false);
    expect(await useStudio.getState().send("too late")).toBe(false);
    turn.finish();
    await first;
    expect(useStudio.getState().busy).toBe(false);
  });

  it("is cancelled by stop, or by leaving its project", async () => {
    await useStudio.getState().openSample("empty-studio");
    const turn = runningTurn();
    const cancel = vi.spyOn(transport, "cancelTurn").mockResolvedValue(true);
    await useStudio.getState().stop();
    expect(cancel).not.toHaveBeenCalled();

    const thread = useStudio.getState().thread;
    const first = useStudio.getState().send("add a can");
    await useStudio.getState().stop();
    await useStudio.getState().openSample("empty-studio");
    expect(cancel.mock.calls).toEqual([[thread], [thread]]);
    turn.finish();
    await first;
  });
});

describe("busy and live state", () => {
  afterEach(() => vi.restoreAllMocks());

  const lastTurn = (patch: Partial<Snapshot["turns"][number]>): Snapshot => {
    const snapshot = useStudio.getState().snapshot!;
    const turn = {
      id: `turn_${snapshot.turns.length + 1}`,
      thread: useStudio.getState().thread,
      branch: snapshot.branch,
      label: "Bot: x",
      prompt: "can you help",
      reply: "No model.",
      status: "applied" as const,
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
    };
    return { ...snapshot, turns: [...snapshot.turns, turn] };
  };

  it("never shows the finished turn and the running row together", async () => {
    await useStudio.getState().openSample("empty-studio");
    vi.spyOn(transport, "botTurn").mockImplementation(async () => lastTurn({ no_model: "Anthropic: no API key" }));
    const before = useStudio.getState().snapshot!.turns.length;
    const together: boolean[] = [];
    const off = useStudio.subscribe((s) => together.push(s.snapshot!.turns.length > before && (s.busy || s.live !== null)));
    await useStudio.getState().send("can you help");
    off();
    expect(together.some(Boolean)).toBe(false);
    expect(useStudio.getState()).toMatchObject({ busy: false, live: null });
  });

  it("clears busy when the call is rejected, and when the reply cannot be read", async () => {
    await useStudio.getState().openSample("empty-studio");
    const call = vi.spyOn(transport, "botTurn").mockRejectedValueOnce(new Error("aborted"));
    await useStudio.getState().send("add a can");
    expect(useStudio.getState()).toMatchObject({ busy: false, live: null, toast: { tone: "error", text: "aborted" } });

    call.mockResolvedValueOnce(lastTurn({ provider: undefined as unknown as string }));
    await useStudio.getState().send("add a can");
    expect(useStudio.getState()).toMatchObject({ busy: false, live: null });
  });

  it("forgets a green dot for a route that no model could answer", async () => {
    await useStudio.getState().openSample("empty-studio");
    const routing = useStudio.getState().routing;
    useStudio.setState({ connected: { [connectionKey(routing, "anthropic")]: true } });
    vi.spyOn(transport, "botTurn").mockImplementation(async () => lastTurn({ no_model: "no key" }));
    await useStudio.getState().send("can you help");
    expect(useStudio.getState().connected).toEqual({});
  });

  it("collects live updates for the running turn only", async () => {
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => setTimeout(run, 0));
    await useStudio.getState().openSample("empty-studio");
    let finish!: (s: Snapshot) => void;
    let emit!: (e: TurnEvent) => void;
    vi.spyOn(transport, "botTurn").mockImplementation((_thread, _prompt, onEvent) => {
      emit = onEvent!;
      return new Promise<Snapshot>((resolve) => (finish = resolve));
    });
    const sending = useStudio.getState().send("add a can");
    emit({ type: "step_start", step: 0, provider: "p", model: "m" });
    emit({ type: "thinking_delta", text: "Hmm." });
    emit({ type: "text_delta", text: "Adding." });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(useStudio.getState().live?.steps[0]).toMatchObject({ thinking: "Hmm.", text: "Adding." });

    await useStudio.getState().openSample("empty-studio");
    expect(useStudio.getState()).toMatchObject({ busy: false, live: null });
    emit({ type: "text_delta", text: "late" });
    const stale = lastTurn({ reply: "from the old project" });
    finish(stale);
    await sending;
    expect(useStudio.getState().snapshot!.turns.at(-1)?.reply).not.toBe("from the old project");
    vi.unstubAllGlobals();
  });
});
