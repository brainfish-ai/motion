import { afterEach, describe, expect, it, vi } from "vitest";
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
