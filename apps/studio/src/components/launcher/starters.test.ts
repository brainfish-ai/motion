import { describe, expect, it } from "vitest";
import { GAME_TEMPLATES } from "../../engine/templates";
import { STARTERS, ago, gameName, starterFor } from "./starters";

describe("the starter a description picks", () => {
  it.each([
    ["", "street-tennis"],
    ["A quiet game about gardening", "street-tennis"],
    ["Rackets at sunset", "street-tennis"],
    ["Storm the CASTLE with a catapult", "tower-siege"],
    ["knock down towers", "tower-siege"],
    ["go-karts on the moon", "kart-arena"],
    ["a night race where I drive a taxi", "kart-arena"],
    ["a domino puzzle", "domino-puzzler"],
    ["a tower of dominoes, one puzzle at a time", "domino-puzzler"],
    ["a castle full of karts", "tower-siege"],
  ])("%s", (prompt, starter) => expect(starterFor(prompt)).toBe(starter));

  it("does not find a race inside other words", () => {
    expect(starterFor("a terrace with a bracelet tower")).toBe("tower-siege");
  });

  it("offers every game template, in the same order", () => {
    expect(STARTERS.map((s) => s.id)).toEqual([...GAME_TEMPLATES]);
  });
});

describe("a new game's name", () => {
  it("comes from the description without the small talk", () => {
    expect(gameName("I want a tennis game on a rooftop at night", "street-tennis", [])).toBe("Tennis Rooftop Night");
  });

  it("falls back to the starter's, numbered past the ones taken", () => {
    expect(gameName("", "kart-arena", [])).toBe("Kart Arena");
    expect(gameName("make me a game", "kart-arena", ["Kart Arena", "Kart Arena 2"])).toBe("Kart Arena 3");
  });
});

it("says how long ago a game was open", () => {
  const now = 10 * 86_400_000;
  expect([0, 5 * 60_000, 3 * 3_600_000, 86_400_000, 4 * 86_400_000].map((d) => ago(now - d, now))).toEqual([
    "just now",
    "5 min ago",
    "3 h ago",
    "yesterday",
    "4 days ago",
  ]);
});
