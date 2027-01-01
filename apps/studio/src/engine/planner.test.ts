import { describe, expect, it } from "vitest";
import { Studio } from "./engine";
import { plan } from "./planner";
import { loadSeed } from "./seeds";

const lamp = () => new Studio(loadSeed("architectural-desk-lamp")!);

function run(studio: Studio, prompt: string) {
  const p = plan(prompt, studio.document, "dimmer_dial");
  return studio.runTurn({
    thread: "thread_brass",
    prompt,
    reply: p.reply,
    commands: p.commands,
    title: p.title,
    provider: "local rules",
    verify_source: "local rules",
  });
}

describe("local planner", () => {
  it.each([
    ["Set the brass roughness to 0.4", ["Set Brushed Brass roughness → 0.4"]],
    ["make it rougher", ["Set Brushed Brass roughness → 0.38"]],
    ["knurl pitch 1.0 mm", ["Set Radial Knurl pitch_mm → 1"]],
    ["move the softbox left", ["Move Softbox_Key → [-2.3, 2.6, 1.4]"]],
    ["AO strength 0.6", ["Set post ao → 0.6"]],
    ["Match travertine warmth", ["Set Honed Travertine base_color → #e0d2b8"]],
  ])("plans %s", (prompt, ops) => {
    const turn = run(lamp(), prompt);
    expect(turn.status).toBe("applied");
    expect(turn.ops).toEqual(ops);
  });

  it("handles several edits as one undo step and updates the script", () => {
    const studio = lamp();
    const before = studio.snapshot().undo.length;
    const turn = run(studio, "Set brass roughness to 0.3 and move the softbox right, then AO 0.55");
    expect(turn.ops).toHaveLength(3);
    expect(studio.snapshot().undo.length).toBe(before + 1);
    const source = studio.document.scripts[0].source;
    expect(source).toContain("roughness: 0.3,");
    expect(source).toContain("ao: 0.55");
    studio.undo();
    expect(studio.document.post.ao).toBe(0.48);
  });

  it("fits the tooth count when a coarser pitch would overlap", () => {
    const studio = lamp();
    const turn = run(studio, "knurl pitch 1.4 mm");
    expect(turn.status).toBe("applied");
    expect(studio.document.objects.find((o) => o.id === "dimmer_dial")!.modifiers![1].params.teeth).toBe(40);
  });

  it("says when it cannot map a prompt to an edit", () => {
    const turn = run(lamp(), "make me a sandwich");
    expect(turn.ops).toEqual([]);
    expect(turn.reply).toContain("built-in rules don't cover");
  });
});
