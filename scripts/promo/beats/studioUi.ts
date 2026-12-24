import { SVG_CURSOR, SVG_PRISM_CARD } from "../artwork.ts";
import {
  type BeatResult,
  chromeHeaderFooter,
  PALETTE,
  shapeNode,
  STAGE_X,
  svgNode,
  textNode,
  track,
} from "../palette.ts";

// Beat 4 (20s - 28s): Flat 2D vector recreation of an editor card with typewriter prompt,
// simulated cursor clicks, and Node.with color swatch overrides (zero html nodes).
export function buildStudioUiBeat(): BeatResult {
  const cx = STAGE_X.studioUi;
  const winW = 8.9;
  const winH = 4.18;
  const winY = -0.04;
  const leftX = cx - 2.15;
  const rightX = cx + 2.25;

  const objects = [
    ...chromeHeaderFooter("b4", cx, "04  STUDIO CARD · NODE.WITH OVERRIDES", "04 / 08"),
    // Window drop shadow and main frame.
    shapeNode("b4_win_shadow", { type: "shape", rect: [winW, winH], radius: 0.2 }, "surface_deep", {
      pos: [cx + 0.14, winY - 0.14],
      layer: 2,
    }),
    shapeNode("b4_win_bg", { type: "shape", rect: [winW, winH], radius: 0.2 }, "paper_bright", {
      pos: [cx, winY],
      layer: 3,
    }),
    shapeNode("b4_win_bd", { type: "shape", rect: [winW, winH], radius: 0.2, stroke: 0.02 }, "ink", {
      pos: [cx, winY],
      layer: 4,
    }),
    // Title bar divider and minimal traffic dots.
    shapeNode("b4_tb_line", { type: "shape", line: [[-winW / 2, 0], [winW / 2, 0]], stroke: 0.015 }, "rule", {
      pos: [cx, winY + winH / 2 - 0.52],
      layer: 5,
    }),
    shapeNode("b4_dot0", { type: "shape", circle: 0.065 }, "ink", {
      pos: [cx - winW / 2 + 0.34, winY + winH / 2 - 0.26],
      layer: 6,
    }),
    shapeNode("b4_dot1", { type: "shape", circle: 0.065 }, "rule_strong", {
      pos: [cx - winW / 2 + 0.56, winY + winH / 2 - 0.26],
      layer: 6,
    }),
    shapeNode("b4_dot2", { type: "shape", circle: 0.065 }, "cobalt", {
      pos: [cx - winW / 2 + 0.78, winY + winH / 2 - 0.26],
      layer: 6,
    }),
    textNode("b4_win_title", "motion-studio  /  prism_card.motion", {
      pos: [cx + 0.1, winY + winH / 2 - 0.27],
      font: "jetbrains_mono",
      size: 0.115,
      align: "center",
      color: PALETTE.slate,
      layer: 12,
    }),
    // Vertical split line between inspector pane and preview canvas.
    shapeNode("b4_split", { type: "shape", line: [[0, -winH / 2], [0, winH / 2 - 0.52]], stroke: 0.015 }, "rule", {
      pos: [cx + 0.08, winY],
      layer: 5,
    }),
    // Left pane: Prompt field with clip mask and typewriter text.
    textNode("b4_lbl_prompt", "PROMPT", {
      pos: [leftX - 1.9, 1.12],
      font: "jetbrains_mono",
      size: 0.11,
      align: "left",
      color: PALETTE.slate,
      letter_spacing: 0.08,
      layer: 12,
    }),
    shapeNode("b4_prompt_box", { type: "shape", rect: [3.85, 0.86], radius: 0.12 }, "paper", {
      pos: [leftX, 0.52],
      layer: 5,
      clip: { rect: [3.85, 0.86], radius: 0.12 },
    }),
    shapeNode("b4_prompt_bd", { type: "shape", rect: [3.85, 0.86], radius: 0.12, stroke: 0.016 }, "rule_strong", {
      pos: [leftX, 0.52],
      layer: 6,
    }),
    textNode("b4_prompt_tx", "prism emblem, crisp\neditorial cobalt", {
      pos: [leftX - 1.72, 0.56],
      font: "jetbrains_mono",
      size: 0.145,
      align: "left",
      color: PALETTE.ink,
      layer: 12,
      animate_in: { preset: "typewriter", start: 20.45, stagger: 0.042 },
    }),
    // Left pane: Swatch picker using Node.with override colors.
    textNode("b4_lbl_swatch", "ACCENT SWATCH  (NODE.WITH)", {
      pos: [leftX - 1.9, -0.22],
      font: "jetbrains_mono",
      size: 0.11,
      align: "left",
      color: PALETTE.slate,
      letter_spacing: 0.06,
      layer: 12,
    }),
  ];

  const swatchSpecs: Array<[string, number, string]> = [
    ["cobalt", leftX - 1.56, "cobalt"],
    ["terracotta", leftX - 0.9, "terracotta"],
    ["sage", leftX - 0.24, "sage"],
    ["ink", leftX + 0.42, "ink"],
  ];
  for (const [name, sx, mat] of swatchSpecs) {
    objects.push(
      shapeNode(`b4_sw_${name}`, { type: "shape", circle: 0.2 }, mat, {
        pos: [sx, -0.64],
        layer: 7,
      }),
    );
  }
  // Active swatch ring moves between Cobalt -> Terracotta -> Cobalt.
  objects.push(
    shapeNode("b4_sw_ring", { type: "shape", circle: 0.28, stroke: 0.028 }, "ink", {
      pos: [swatchSpecs[0][1], -0.64],
      layer: 8,
    }),
  );

  // Generate button.
  const btnX = leftX;
  const btnY = -1.42;
  objects.push(
    shapeNode("b4_btn_bg", { type: "shape", rect: [3.85, 0.56], radius: 0.12 }, "cobalt", {
      pos: [btnX, btnY],
      layer: 6,
    }),
    shapeNode("b4_btn_press", { type: "shape", rect: [3.85, 0.56], radius: 0.12 }, "cobalt_deep", {
      pos: [btnX, btnY],
      layer: 7,
      opacity: 0,
    }),
    textNode("b4_btn_tx", "Generate Vector Card", {
      pos: [btnX, btnY - 0.01],
      font: "space_grotesk",
      size: 0.19,
      align: "center",
      color: PALETTE.paperBright,
      layer: 12,
    }),
  );

  // Right pane: Subtle checkerboard-style grid and output prism SVG cards using Node.with!
  objects.push(
    shapeNode("b4_preview_bg", { type: "shape", rect: [3.95, 3.2], radius: 0.16 }, "surface", {
      pos: [rightX, -0.26],
      layer: 4,
    }),
    textNode("b4_preview_lbl", "LIVE VECTOR OUTPUT", {
      pos: [rightX - 1.95, 1.12],
      font: "jetbrains_mono",
      size: 0.1,
      align: "left",
      color: PALETTE.slate,
      letter_spacing: 0.07,
      layer: 12,
    }),
    // Empty placeholder frame shown before Generate is clicked.
    shapeNode("b4_empty_frame", { type: "shape", rect: [2.65, 2.65], radius: 0.24, stroke: 0.02 }, "rule_strong", {
      pos: [rightX, -0.34],
      layer: 5,
    }),
    textNode("b4_empty_tx", "Ready to render", {
      pos: [rightX, -0.35],
      font: "jetbrains_mono",
      size: 0.12,
      align: "center",
      color: PALETTE.slate,
      layer: 6,
    }),
    // Three SVG variants using Node.with color overrides!
    svgNode("b4_card_cobalt", SVG_PRISM_CARD, {
      pos: [rightX, -0.34],
      width: 2.75,
      layer: 8,
      opacity: 0,
      scale: 0.84,
      with: { facet_main: { color: PALETTE.cobalt }, node_top: { color: PALETTE.cobalt } },
    }),
    svgNode("b4_card_terra", SVG_PRISM_CARD, {
      pos: [rightX, -0.34],
      width: 2.75,
      layer: 9,
      opacity: 0,
      scale: 1,
      with: { facet_main: { color: PALETTE.terracotta }, node_top: { color: PALETTE.terracotta } },
    }),
    // Simulated vector pointer cursor.
    svgNode("b4_cursor", SVG_CURSOR, {
      pos: [cx + 2.5, -1.7],
      width: 0.42,
      anchor: [0.16, 0.12],
      layer: 20,
      opacity: 0,
    }),
  );

  const tracks = [
    // Cursor appears, glides to Generate button, clicks, moves to Terracotta swatch, clicks, returns to Cobalt, clicks.
    track("b4_cur_op", "b4_cursor", "opacity", [
      [21.7, 0, "ease_out"],
      [22.0, 1],
    ]),
    track("b4_cur_x", "b4_cursor", "pos.x", [
      [21.7, cx + 2.2, "ease_in_out"],
      [22.8, btnX + 0.35, "ease_in_out"],
      [23.35, btnX + 0.35, "ease_in_out"],
      [24.45, swatchSpecs[1][1] + 0.04, "ease_in_out"],
      [25.1, swatchSpecs[1][1] + 0.04, "ease_in_out"],
      [26.15, swatchSpecs[0][1] + 0.04, "ease_in_out"],
      [27.2, swatchSpecs[0][1] + 0.04],
    ]),
    track("b4_cur_y", "b4_cursor", "pos.y", [
      [21.7, -1.8, "ease_in_out"],
      [22.8, btnY - 0.02, "ease_in_out"],
      [23.35, btnY - 0.02, "ease_in_out"],
      [24.45, -0.66, "ease_in_out"],
      [25.1, -0.66, "ease_in_out"],
      [26.15, -0.66, "ease_in_out"],
      [27.2, -0.66],
    ]),
    track("b4_cur_sc", "b4_cursor", "scale", [
      [22.85, 1, "ease_out"],
      [22.98, 0.82, "ease_out"],
      [23.16, 1],
      [24.55, 1, "ease_out"],
      [24.68, 0.82, "ease_out"],
      [24.86, 1],
      [26.25, 1, "ease_out"],
      [26.38, 0.82, "ease_out"],
      [26.56, 1],
    ]),
    // Button press highlight.
    track("b4_btn_press_op", "b4_btn_press", "opacity", [
      [22.9, 0, "ease_out"],
      [23.02, 1, "ease_out"],
      [23.25, 0],
    ]),
    // Placeholder fades out once output pops in.
    track("b4_empty_f_op", "b4_empty_frame", "opacity", [
      [23.0, 1, "ease_out"],
      [23.25, 0],
    ]),
    track("b4_empty_t_op", "b4_empty_tx", "opacity", [
      [23.0, 1, "ease_out"],
      [23.25, 0],
    ]),
    // Cobalt output card pops in on Generate click, cross-fading cleanly with Terracotta on swatch switch.
    track("b4_cobalt_op", "b4_card_cobalt", "opacity", [
      [23.02, 0, "ease_out"],
      [23.28, 1, "linear"],
      [24.68, 1, "ease_in_out"],
      [24.92, 0, "linear"],
      [26.35, 0, "ease_in_out"],
      [26.6, 1],
    ]),
    track("b4_cobalt_sc", "b4_card_cobalt", "scale", [
      [23.02, 0.82, "ease_out"],
      [23.42, 1.0],
    ]),
    // Terracotta swatch override cross-fades in at 24.7s, then back to Cobalt at 26.4s.
    track("b4_terra_op", "b4_card_terra", "opacity", [
      [24.68, 0, "ease_in_out"],
      [24.92, 1, "linear"],
      [26.35, 1, "ease_in_out"],
      [26.6, 0],
    ]),
    // Swatch ring glides smoothly between active swatches.
    track("b4_ring_x", "b4_sw_ring", "pos.x", [
      [24.62, swatchSpecs[0][1], "ease_in_out"],
      [24.85, swatchSpecs[1][1], "linear"],
      [26.28, swatchSpecs[1][1], "ease_in_out"],
      [26.52, swatchSpecs[0][1]],
    ]),
  ];

  return { objects, tracks };
}
