import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadSeed } from "../engine/seeds";
import { RECENT_LIMIT, loadCopy, loadRecents, remember, saveCopy, type RecentGame } from "./recents";
import { useStudio } from "./studio";

const game = (id: string, openedAt = 0, kind: RecentGame["kind"] = "created"): RecentGame => ({
  id,
  name: id,
  kind,
  starter: "street-tennis",
  openedAt,
});

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  });
  useStudio.setState({ recents: [] });
});

describe("the recent list", () => {
  it("puts the latest first, once, and survives a reload", () => {
    let list = remember([], game("a", 1));
    list = remember(list, game("b", 2));
    list = remember(list, game("a", 3));
    expect(list.map((g) => g.id)).toEqual(["a", "b"]);
    expect(loadRecents()).toEqual(list);
  });

  it("drops the oldest along with its saved copy", () => {
    saveCopy("g0", loadSeed("street-tennis")!);
    let list: RecentGame[] = [];
    for (let i = 0; i <= RECENT_LIMIT; i++) list = remember(list, game(`g${i}`, i));
    expect(list).toHaveLength(RECENT_LIMIT);
    expect(loadCopy("g0")).toBeNull();
  });

  it("ignores what it cannot read", () => {
    localStorage.setItem("motion-studio.recent-games", "{nonsense");
    expect(loadRecents()).toEqual([]);
  });
});

describe("opening games", () => {
  const { openSample, createProject, openRecent, dispatch } = useStudio.getState();

  it("records games, not other scenes", async () => {
    await openSample("empty-studio");
    await openSample("street-tennis");
    await createProject("tower-siege", "", "Night Siege", null);
    expect(useStudio.getState().recents.map((g) => [g.id, g.kind, g.starter])).toEqual([
      ["night-siege", "created", "tower-siege"],
      ["street-tennis", "sample", "street-tennis"],
    ]);
  });

  it("reopens a game made in the preview with its edits", async () => {
    await createProject("street-tennis", "", "Rooftop Rally", null);
    const object = useStudio.getState().snapshot!.document.objects.find((o) => o.kind === "mesh")!;
    await dispatch({ type: "SetVisibility", object: object.id, visible: false });
    await openSample("empty-studio");
    await openRecent(useStudio.getState().recents[0]);
    const { snapshot, mode } = useStudio.getState();
    expect(snapshot!.document.name).toBe("Rooftop Rally");
    expect(snapshot!.document.objects.find((o) => o.id === object.id)!.visible).toBe(false);
    expect(mode).toBe("play");
  });

  it("says so when there is no saved copy and starts from the starter", async () => {
    await openRecent(game("lost-game"));
    expect(useStudio.getState().snapshot!.document.id).toBe("lost-game");
    expect(useStudio.getState().toast?.text).toContain("starter again");
  });
});
