import { describe, expect, it } from "vitest";
import { Studio } from "../engine/engine";
import {
  circularProgressBar,
  cursorPath,
  EDITORIAL,
  linearProgressBar,
  metricPill,
  panelFrame,
  selectionBox,
  strokeToFillHeadline,
  toastNotification,
} from "../engine/overlays";
import { loadSeed } from "../engine/seeds";
import { beatMarkersToFrames, parseBeatMarkers } from "./export";

describe("export beat markers", () => {
  it("parses, deduplicates, and sorts timestamps", () => {
    expect(parseBeatMarkers("2, 0.5; 1.0  0.5 -1 nope")).toEqual([0.5, 1, 2]);
    expect(parseBeatMarkers("")).toEqual([]);
    expect(beatMarkersToFrames([0, 0.5, 1.5, 2], 24)).toEqual([0, 12, 36, 48]);
  });
});

describe("editorial 2D overlays", () => {
  it("builds valid scene commands for every overlay helper", () => {
    const seed = loadSeed("empty-studio")!;
    const studio = new Studio(seed);
    const commands = [
      ...selectionBox("sel", [0, 0], [3, 2], 20, EDITORIAL.accentBlue),
      ...metricPill("pill", [0, 2.2], [4, 0.6], "MODEL", "Nano Banana 3", "dark", 30),
      ...panelFrame("panel", [0, -0.2], [6, 3.6], "motion-studio / 48s", "light", 5),
      ...cursorPath(
        "ptr",
        [
          { frame: 0, x: -2, y: 1 },
          { frame: 24, x: 0.5, y: -0.4, click: true },
        ],
        0.35,
        50,
      ),
      ...linearProgressBar("lbar", [0, -2.4], [4.5, 0.14], 0, 72, "light", 40),
      ...circularProgressBar("cbar", [3.2, 2.2], 0.32, 0.045, 0, 48, 0.88, "dark", 40),
      ...toastNotification("toast", [2.4, -2.1], [3.2, 0.78], "Vectorized SVG ready", "18 shapes", 12, 84, "dark", 60),
      ...strokeToFillHeadline("headline", "DRAW WITH VECTOR", [0, 1.4], 0.65, 0, 18),
    ];

    for (const cmd of commands) {
      studio.dispatch(cmd);
    }
    const ids = new Set(studio.snapshot().document.objects.map((o) => o.id));
    for (const id of [
      "sel_frame",
      "pill_bg",
      "panel_body",
      "ptr_cursor",
      "lbar_fill",
      "cbar_arc",
      "toast_bg",
      "headline_fill",
    ]) {
      expect(ids.has(id)).toBe(true);
    }
  });

  it("allows cursor click at frame 0 and scales only progress bar width", () => {
    const ptr = cursorPath("c0", [{ frame: 0, x: 1, y: 2, click: true }], 0.35, 10);
    const frames = ptr
      .filter((c): c is Extract<typeof c, { type: "SetKeyframe" }> => c.type === "SetKeyframe")
      .map((c) => c.frame);
    expect(frames.every((f) => f >= 0)).toBe(true);
    expect(frames).toContain(0);

    const bar = linearProgressBar("p0", [0, 0], [4, 0.2], 0, 48, "dark", 20);
    const scaleProps = bar
      .filter((c): c is Extract<typeof c, { type: "SetKeyframe" }> => c.type === "SetKeyframe")
      .map((c) => c.property)
      .filter((p) => p.startsWith("scale"));
    expect(scaleProps.length).toBeGreaterThan(0);
    expect(scaleProps.every((p) => p === "scale.x")).toBe(true);
  });
});
