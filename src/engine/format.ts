import type { Shading, Vec3 } from "./types";

/** What each viewport mode is called. Every mode is a WebGL 2 raster pass. */
export const SHADING_LABELS: Record<Shading, string> = { solid: "Solid", lit: "Lit", path_trace: "Final (raster)" };

/** Up to three decimals, trailing zeros trimmed down to `minDecimals`. */
export function num(value: number, minDecimals = 0): string {
  const rounded = Math.round(value * 1000) / 1000 || 0;
  let text = rounded.toFixed(3);
  const dot = text.indexOf(".");
  while (text.length > dot + 1 + minDecimals && text.endsWith("0")) text = text.slice(0, -1);
  return text.endsWith(".") ? text.slice(0, -1) : text;
}

export function vec3(value: Vec3, minDecimals = 0): string {
  return `[${value.map((v) => num(v, minDecimals)).join(", ")}]`;
}

export function value(v: unknown): string {
  if (v === null || v === undefined) return "none";
  if (typeof v === "number") return num(v);
  return String(v);
}

export function signed(v: number): string {
  const rounded = Math.round(v * 10) / 10;
  return `${rounded < 0 ? "-" : "+"}${Math.abs(rounded).toFixed(1)}`;
}
