import {
  type BeatResult,
  chromeHeaderFooter,
  PALETTE,
  shapeNode,
  STAGE_X,
  textNode,
  track,
} from "../palette.ts";

// Beat 1 (0s - 6s): Editorial kinetic hook typography with selection box & anchor handles.
export function buildHookBeat(): BeatResult {
  const cx = STAGE_X.hook;
  const objects = [
    ...chromeHeaderFooter("b1", cx, "01  MOTION STUDIO · VECTOR ENGINE", "01 / 08"),
  ];
  const tracks = [];

  for (const gx of [-3.9, 0, 3.9]) {
    for (const gy of [-1.45, 1.45]) {
      objects.push(
        shapeNode(`b1_ch_${gx}_${gy}_h`, { type: "shape", line: [[-0.08, 0], [0.08, 0]], stroke: 0.012 }, "rule", {
          pos: [cx + gx, gy],
          layer: 1,
        }),
        shapeNode(`b1_ch_${gx}_${gy}_v`, { type: "shape", line: [[0, -0.08], [0, 0.08]], stroke: 0.012 }, "rule", {
          pos: [cx + gx, gy],
          layer: 1,
        }),
      );
    }
  }

  objects.push(
    textNode("b1_line1", "What if any idea", {
      pos: [cx, 1.24],
      font: "space_grotesk",
      size: 0.48,
      align: "center",
      color: PALETTE.ink,
      layer: 10,
      animate_in: { preset: "fade_up", start: 0.25, stagger: 0.025 },
    }),
    textNode("b1_line2", "became vector motion", {
      pos: [cx, 0.16],
      font: "space_grotesk",
      size: 0.48,
      align: "center",
      color: PALETTE.ink,
      layer: 10,
      animate_in: { preset: "fade_up", start: 0.72, stagger: 0.024 },
    }),
    textNode("b1_line3", "in seconds?", {
      pos: [cx, -0.96],
      font: "space_grotesk",
      size: 0.54,
      align: "center",
      color: PALETTE.cobalt,
      layer: 10,
      animate_in: { preset: "pop_in", start: 1.35, stagger: 0.032 },
    }),
  );

  const boxW = 7.75;
  const boxH = 0.82;
  const boxY = 0.16;
  objects.push(
    shapeNode("b1_sel_box", { type: "shape", rect: [boxW, boxH], radius: 0.03, stroke: 0.022, trim: [0, 0] }, "cobalt", {
      pos: [cx, boxY],
      layer: 13,
      opacity: 0,
    }),
    shapeNode("b1_sel_tint", { type: "shape", rect: [boxW, boxH], radius: 0.03 }, "cobalt_soft", {
      pos: [cx, boxY],
      layer: 4,
      opacity: 0,
    }),
    shapeNode("b1_rot_stem", { type: "shape", line: [[0, 0], [0, 0.24]], stroke: 0.018 }, "cobalt", {
      pos: [cx, boxY + boxH / 2],
      layer: 13,
      opacity: 0,
    }),
    shapeNode("b1_rot_dot", { type: "shape", circle: 0.052 }, "paper_bright", {
      pos: [cx, boxY + boxH / 2 + 0.26],
      layer: 14,
      opacity: 0,
    }),
    shapeNode("b1_rot_dot_ring", { type: "shape", circle: 0.052, stroke: 0.02 }, "cobalt", {
      pos: [cx, boxY + boxH / 2 + 0.26],
      layer: 15,
      opacity: 0,
    }),
  );

  tracks.push(
    track("b1_sel_box_op", "b1_sel_box", "opacity", [
      [1.8, 0, "ease_out"],
      [2.1, 1, "linear"],
      [5.5, 1, "ease_in_out"],
      [5.9, 0.85],
    ]),
    track("b1_sel_box_trim", "b1_sel_box", "trim_end", [
      [1.8, 0, "ease_out"],
      [2.6, 1],
    ]),
    track("b1_sel_tint_op", "b1_sel_tint", "opacity", [
      [2.2, 0, "ease_out"],
      [2.7, 0.3],
    ]),
    track("b1_rot_stem_op", "b1_rot_stem", "opacity", [
      [2.35, 0, "ease_out"],
      [2.6, 1],
    ]),
    track("b1_rot_dot_op", "b1_rot_dot", "opacity", [
      [2.45, 0, "ease_out"],
      [2.7, 1],
    ]),
    track("b1_rot_dot_ring_op", "b1_rot_dot_ring", "opacity", [
      [2.45, 0, "ease_out"],
      [2.7, 1],
    ]),
  );

  const handles: Array<[string, number, number]> = [
    ["tl", -boxW / 2, boxY + boxH / 2],
    ["tr", boxW / 2, boxY + boxH / 2],
    ["bl", -boxW / 2, boxY - boxH / 2],
    ["br", boxW / 2, boxY - boxH / 2],
    ["tc", 0, boxY + boxH / 2],
    ["bc", 0, boxY - boxH / 2],
  ];
  handles.forEach(([tag, hx, hy], i) => {
    const delay = 2.15 + i * 0.05;
    objects.push(
      shapeNode(`b1_h_${tag}_fill`, { type: "shape", rect: [0.125, 0.125], radius: 0.015 }, "paper_bright", {
        pos: [cx + hx, hy],
        layer: 15,
        opacity: 0,
        scale: 0.4,
      }),
      shapeNode(`b1_h_${tag}_stroke`, { type: "shape", rect: [0.125, 0.125], radius: 0.015, stroke: 0.022 }, "cobalt", {
        pos: [cx + hx, hy],
        layer: 16,
        opacity: 0,
        scale: 0.4,
      }),
    );
    tracks.push(
      track(`b1_h_${tag}_f_op`, `b1_h_${tag}_fill`, "opacity", [[delay, 0, "ease_out"], [delay + 0.18, 1]]),
      track(`b1_h_${tag}_s_op`, `b1_h_${tag}_stroke`, "opacity", [[delay, 0, "ease_out"], [delay + 0.18, 1]]),
      track(`b1_h_${tag}_f_sc`, `b1_h_${tag}_fill`, "scale", [[delay, 0.4, "ease_out"], [delay + 0.25, 1]]),
      track(`b1_h_${tag}_s_sc`, `b1_h_${tag}_stroke`, "scale", [[delay, 0.4, "ease_out"], [delay + 0.25, 1]]),
    );
  });

  // Compact dimension badge neatly aligned right, clear of line 3 ("in seconds?").
  objects.push(
    shapeNode("b1_dim_bg", { type: "shape", rect: [1.86, 0.28], radius: 0.06 }, "cobalt", {
      pos: [cx + boxW / 2 - 0.94, boxY - boxH / 2 - 0.24, 0.08],
      layer: 15,
      opacity: 0,
    }),
    textNode("b1_dim_tx", "W 7.75  H 0.82", {
      pos: [cx + boxW / 2 - 0.94, boxY - boxH / 2 - 0.245, 0.12],
      font: "jetbrains_mono",
      size: 0.105,
      align: "center",
      color: PALETTE.paperBright,
      letter_spacing: 0.03,
      layer: 17,
      opacity: 0,
    }),
    textNode("b1_sub", "SVG paths, kinetic type, clip masks, and orthographic shots.", {
      pos: [cx, -1.82],
      font: "inter",
      size: 0.175,
      align: "center",
      color: PALETTE.slate,
      layer: 10,
      opacity: 0,
    }),
  );
  tracks.push(
    track("b1_dim_bg_op", "b1_dim_bg", "opacity", [[2.7, 0, "ease_out"], [3.0, 1]]),
    track("b1_dim_tx_op", "b1_dim_tx", "opacity", [[2.75, 0, "ease_out"], [3.05, 1]]),
    track("b1_sub_op", "b1_sub", "opacity", [[3.2, 0, "ease_out"], [3.8, 1]]),
  );

  return { objects, tracks };
}
