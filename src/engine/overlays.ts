// Reusable 2D editorial UI and motion-graphics overlay command builders.
// Mirrors `crates/studio-cmd/src/overlays.ts` aesthetic and structure.

import type { Command, Easing, FontFamily, Shape2d, TextAlign } from "./types";

export const EDITORIAL = {
  accentBlue: "#1d5cff",
  inkDark: "#17181c",
  inkMuted: "#5a606c",
  panelDark: "#1d2026",
  borderDark: "#2e323b",
  paperLight: "#fbf9f4",
  white: "#ffffff",
  borderLight: "#d8d4cb",
  chromeLight: "#f2efe9",
  chromeDark: "#242831",
} as const;

export type SurfaceTheme = "light" | "dark";

const themeColors = (theme: SurfaceTheme) =>
  theme === "dark"
    ? {
        bg: EDITORIAL.panelDark,
        border: EDITORIAL.borderDark,
        fg: EDITORIAL.paperLight,
        muted: "#a4aab5",
        chrome: EDITORIAL.chromeDark,
      }
    : {
        bg: EDITORIAL.white,
        border: EDITORIAL.borderLight,
        fg: EDITORIAL.inkDark,
        muted: EDITORIAL.inkMuted,
        chrome: EDITORIAL.chromeLight,
      };

const shapeCmd = (
  id: string,
  shape: Omit<Shape2d, "type">,
  position: [number, number, number],
  color: string,
  layer: number,
  opacity = 1,
): Command => ({
  type: "AddObject",
  id,
  geometry: { ...shape, type: "shape" },
  layer,
  opacity,
  color,
  transform: { position },
  visible: true,
  locked: false,
});

const textCmd = (
  id: string,
  content: string,
  font: FontFamily,
  size: number,
  align: TextAlign,
  color: string,
  position: [number, number, number],
  layer: number,
  stroke?: { color: string; width: number },
): Command => ({
  type: "AddObject",
  id,
  text: { content, font, size, align, ...(stroke ? { stroke } : {}) },
  layer,
  opacity: 1,
  color,
  transform: { position },
  visible: true,
  locked: false,
});

const keyCmd = (
  object_id: string,
  property: string,
  frame: number,
  value: number,
  easing: Easing = "ease_in_out",
): Command => ({
  type: "SetKeyframe",
  object_id,
  property,
  frame,
  value,
  easing,
});

export function selectionBox(
  prefix: string,
  center: [number, number],
  size: [number, number],
  layer = 20,
  accent: string = EDITORIAL.accentBlue,
): Command[] {
  const [cx, cy] = center;
  const [w, h] = size;
  const [hw, hh] = [w * 0.5, h * 0.5];
  const stroke = Math.max(0.015, Math.min(0.06, Math.min(w, h) * 0.014));
  const handle = stroke * 3.8;
  const ops: Command[] = [
    shapeCmd(`${prefix}_frame`, { rect: [w, h], stroke, radius: 0 }, [cx, cy, 0], accent, layer, 0.95),
  ];
  const pts: [string, number, number][] = [
    ["tl", cx - hw, cy + hh],
    ["tc", cx, cy + hh],
    ["tr", cx + hw, cy + hh],
    ["ml", cx - hw, cy],
    ["mr", cx + hw, cy],
    ["bl", cx - hw, cy - hh],
    ["bc", cx, cy - hh],
    ["br", cx + hw, cy - hh],
  ];
  for (const [tag, x, y] of pts) {
    ops.push(shapeCmd(`${prefix}_h_${tag}_fill`, { rect: [handle, handle], radius: handle * 0.14 }, [x, y, 0], EDITORIAL.white, layer + 1));
    ops.push(shapeCmd(`${prefix}_h_${tag}_ring`, { rect: [handle, handle], stroke: stroke * 0.9, radius: handle * 0.14 }, [x, y, 0], accent, layer + 2));
  }
  const nodeR = stroke * 1.65;
  ops.push(shapeCmd(`${prefix}_anchor_0`, { circle: nodeR }, [cx - hw * 0.35, cy + hh, 0], accent, layer + 3, 0.9));
  ops.push(shapeCmd(`${prefix}_anchor_1`, { circle: nodeR }, [cx + hw * 0.35, cy + hh, 0], accent, layer + 3, 0.9));
  return ops;
}

export function metricPill(
  prefix: string,
  center: [number, number],
  size: [number, number],
  label: string,
  value: string,
  theme: SurfaceTheme = "dark",
  layer = 30,
): Command[] {
  const [cx, cy] = center;
  const [w, h] = size;
  const c = themeColors(theme);
  const border = Math.max(0.012, Math.min(0.04, h * 0.045));
  const ops: Command[] = [
    shapeCmd(`${prefix}_bg`, { rect: [w, h], radius: h * 0.5 }, [cx, cy, 0], c.bg, layer, 0.96),
    shapeCmd(`${prefix}_border`, { rect: [w, h], radius: h * 0.5, stroke: border }, [cx, cy, 0], c.border, layer + 1),
    shapeCmd(`${prefix}_dot`, { circle: h * 0.14 }, [cx - w * 0.42, cy, 0], EDITORIAL.accentBlue, layer + 2),
    textCmd(`${prefix}_label`, label, "jetbrains_mono", h * 0.34, "left", c.muted, [cx - w * 0.34, cy, 0], layer + 2),
  ];
  if (value) {
    ops.push(textCmd(`${prefix}_value`, value, "space_grotesk", h * 0.38, "right", c.fg, [cx + w * 0.42, cy, 0], layer + 2));
  }
  return ops;
}

export function panelFrame(
  prefix: string,
  center: [number, number],
  size: [number, number],
  title: string,
  theme: SurfaceTheme = "light",
  layer = 5,
): Command[] {
  const [cx, cy] = center;
  const [w, h] = size;
  const c = themeColors(theme);
  const barH = Math.max(0.28, Math.min(0.6, h * 0.11));
  const top = cy + h * 0.5;
  const barY = top - barH * 0.5;
  const border = Math.max(0.015, Math.min(0.045, h * 0.008));
  const radius = Math.max(0.06, Math.min(0.2, h * 0.032));
  const ops: Command[] = [
    shapeCmd(`${prefix}_body`, { rect: [w, h], radius }, [cx, cy, 0], c.bg, layer),
    shapeCmd(`${prefix}_bar`, { rect: [w - border, barH], radius: radius * 0.8 }, [cx, barY, 0], c.chrome, layer + 1),
    shapeCmd(`${prefix}_divider`, { line: [[cx - w * 0.5, top - barH], [cx + w * 0.5, top - barH]], stroke: border }, [0, 0, 0], c.border, layer + 2),
    shapeCmd(`${prefix}_border`, { rect: [w, h], radius, stroke: border }, [cx, cy, 0], c.border, layer + 3),
  ];
  for (let i = 0; i < 3; i++) {
    ops.push(shapeCmd(`${prefix}_dot_${i}`, { circle: barH * 0.13 }, [cx - w * 0.45 + i * barH * 0.42, barY, 0], c.border, layer + 4));
  }
  ops.push(textCmd(`${prefix}_title`, title, "jetbrains_mono", barH * 0.34, "center", c.muted, [cx, barY, 0], layer + 4));
  return ops;
}

export interface CursorWaypoint {
  frame: number;
  x: number;
  y: number;
  click?: boolean;
}

export function cursorPath(prefix: string, waypoints: CursorWaypoint[], width = 0.35, layer = 50): Command[] {
  const start = waypoints[0] ?? { frame: 0, x: 0, y: 0 };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 32" width="28" height="32"><path d="M2 2 L24 14.5 L14 17.5 L9.5 28 Z" fill="${EDITORIAL.inkDark}" stroke="${EDITORIAL.white}" stroke-width="2" stroke-linejoin="round"/></svg>`;
  const id = `${prefix}_cursor`;
  const ops: Command[] = [
    {
      type: "AddObject",
      id,
      svg: { src: svg, width, anchor: [0.07, 0.06] },
      layer,
      opacity: 1,
      transform: { position: [start.x, start.y, 0] },
      visible: true,
      locked: false,
    },
  ];
  for (const wp of waypoints) {
    ops.push(keyCmd(id, "pos.x", wp.frame, wp.x, "ease_in_out"));
    ops.push(keyCmd(id, "pos.y", wp.frame, wp.y, "ease_in_out"));
    if (wp.click) {
      if (wp.frame >= 2) ops.push(keyCmd(id, "scale", wp.frame - 2, 1, "ease_out"));
      ops.push(keyCmd(id, "scale", wp.frame, 0.86, "ease_in"));
      ops.push(keyCmd(id, "scale", wp.frame + 3, 1, "ease_out"));
    }
  }
  return ops;
}

export function linearProgressBar(
  prefix: string,
  center: [number, number],
  size: [number, number],
  startFrame: number,
  endFrame: number,
  theme: SurfaceTheme = "light",
  layer = 40,
): Command[] {
  const [cx, cy] = center;
  const [w, h] = size;
  const c = themeColors(theme);
  const fillId = `${prefix}_fill`;
  return [
    shapeCmd(`${prefix}_track`, { rect: [w, h], radius: h * 0.5 }, [cx, cy, 0], c.border, layer, 0.65),
    shapeCmd(fillId, { rect: [w, h], radius: h * 0.5 }, [cx - w * 0.5, cy, 0], EDITORIAL.accentBlue, layer + 1),
    keyCmd(fillId, "scale.x", startFrame, 0.01, "linear"),
    keyCmd(fillId, "scale.x", endFrame, 1, "ease_out"),
    keyCmd(fillId, "pos.x", startFrame, cx - w * 0.5, "linear"),
    keyCmd(fillId, "pos.x", endFrame, cx, "ease_out"),
  ];
}

export function circularProgressBar(
  prefix: string,
  center: [number, number],
  radius: number,
  stroke: number,
  startFrame: number,
  endFrame: number,
  target = 1,
  theme: SurfaceTheme = "dark",
  layer = 40,
): Command[] {
  const [cx, cy] = center;
  const c = themeColors(theme);
  const arcId = `${prefix}_arc`;
  const clamped = Math.max(0.01, Math.min(1, target));
  return [
    shapeCmd(`${prefix}_track`, { circle: radius, stroke }, [cx, cy, 0], c.border, layer, 0.55),
    shapeCmd(arcId, { circle: radius, stroke, round: true, trim: [0, 0.01] }, [cx, cy, 0], EDITORIAL.accentBlue, layer + 1),
    keyCmd(arcId, "trim_end", startFrame, 0, "linear"),
    keyCmd(arcId, "trim_end", endFrame, clamped, "ease_out"),
  ];
}

export function toastNotification(
  prefix: string,
  center: [number, number],
  size: [number, number],
  title: string,
  subtitle: string,
  inFrame: number,
  outFrame: number,
  theme: SurfaceTheme = "dark",
  layer = 60,
): Command[] {
  const [cx, cy] = center;
  const [w, h] = size;
  const rise = h * 0.45;
  const border = Math.max(0.012, Math.min(0.035, h * 0.028));
  const c = themeColors(theme);
  const items: [string, number][] = [
    [`${prefix}_bg`, cy],
    [`${prefix}_border`, cy],
    [`${prefix}_accent`, cy],
    [`${prefix}_title`, cy + h * 0.14],
    [`${prefix}_sub`, cy - h * 0.17],
  ];
  const ops: Command[] = [
    shapeCmd(items[0][0], { rect: [w, h], radius: h * 0.2 }, [cx, cy - rise, 0], c.bg, layer, 0),
    shapeCmd(items[1][0], { rect: [w, h], radius: h * 0.2, stroke: border }, [cx, cy - rise, 0], c.border, layer + 1, 0),
    shapeCmd(items[2][0], { rect: [h * 0.09, h * 0.56], radius: h * 0.045 }, [cx - w * 0.43, cy - rise, 0], EDITORIAL.accentBlue, layer + 2, 0),
    textCmd(items[3][0], title, "inter_bold", h * 0.25, "left", c.fg, [cx - w * 0.36, cy + h * 0.14 - rise, 0], layer + 2),
    textCmd(items[4][0], subtitle, "jetbrains_mono", h * 0.18, "left", c.muted, [cx - w * 0.36, cy - h * 0.17 - rise, 0], layer + 2),
  ];
  for (const [id, y] of items) {
    ops.push(keyCmd(id, "opacity", inFrame, 0, "ease_out"));
    ops.push(keyCmd(id, "opacity", inFrame + 6, 1, "ease_out"));
    ops.push(keyCmd(id, "opacity", outFrame - 6, 1, "ease_in"));
    ops.push(keyCmd(id, "opacity", outFrame, 0, "ease_in"));
    ops.push(keyCmd(id, "pos.y", inFrame, y - rise, "ease_out"));
    ops.push(keyCmd(id, "pos.y", inFrame + 8, y, "ease_out"));
  }
  return ops;
}

export function strokeToFillHeadline(
  prefix: string,
  content: string,
  center: [number, number],
  size: number,
  startFrame: number,
  fillFrame: number,
  strokeColor: string = EDITORIAL.accentBlue,
  fillColor: string = EDITORIAL.inkDark,
  layer = 70,
): Command[] {
  const [cx, cy] = center;
  const strokeId = `${prefix}_stroke`;
  const fillId = `${prefix}_fill`;
  return [
    textCmd(strokeId, content, "display_black", size, "center", strokeColor, [cx, cy, 0], layer, {
      color: strokeColor,
      width: Math.max(0.015, size * 0.025),
    }),
    textCmd(fillId, content, "display_black", size, "center", fillColor, [cx, cy, 0], layer + 1),
    keyCmd(strokeId, "opacity", startFrame, 0, "ease_out"),
    keyCmd(strokeId, "opacity", startFrame + 6, 1, "ease_out"),
    keyCmd(strokeId, "opacity", fillFrame + 6, 1, "ease_in_out"),
    keyCmd(strokeId, "opacity", fillFrame + 12, 0, "ease_in_out"),
    keyCmd(fillId, "opacity", fillFrame, 0, "ease_in_out"),
    keyCmd(fillId, "opacity", fillFrame + 10, 1, "ease_out"),
  ];
}
