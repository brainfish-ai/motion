import { describe, expect, it } from "vitest";
import { loadSeed } from "../../engine/seeds";
import { highlight, lineChanges } from "./highlight";

describe("editor", () => {
  it("marks the lines the dusk branch changed", () => {
    const seed = loadSeed("architectural-desk-lamp")!;
    const changes = lineChanges(seed.main_branch_script!, seed.document.scripts[0].source);
    const marked = (kind: string) => changes.flatMap((c, i) => (c === kind ? [i + 1] : []));
    expect(marked("mod")).toEqual([10, 11, 12, 17, 18, 19, 20, 21, 27]);
    expect(marked("add")).toEqual([31]);
  });

  it("highlights tokens without losing text", () => {
    const source = 'const a = fn({ pos: [-1.8], c: "#fff" }); // note\n/* one\ntwo */ let b';
    const lines = highlight(source);
    expect(lines.map((l) => l.map((t) => t.text).join("")).join("\n")).toBe(source);
    expect(lines[0].filter((t) => t.cls).map((t) => [t.cls, t.text])).toEqual([
      ["kw", "const"],
      ["op", "="],
      ["fn", "fn"],
      ["nu", "-1.8"],
      ["st", '"#fff"'],
      ["cm", "// note"],
    ]);
    expect(lines[2][0].cls).toBe("cm");
  });
});
