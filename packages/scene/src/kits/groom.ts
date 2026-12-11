import { base64 } from "../model/glb.ts";

/** One strand for `groomData`: points root first, in metres. */
export interface GroomStrand {
  points: [number, number, number][];
  /** A radius per point (the last repeats for any missing). */
  radii?: number[];
  /** This strand's melanin, 0..1 (default the material's). */
  melanin?: number;
}

/**
 * A binary groom for `{"hair": {"data": ...}}` geometry: the engine's `MHG1` layout, little-endian.
 * The magic `MHG1`; u32 strand count, point count and flags (1: a radius per point, 2: a melanin per
 * strand); a u32 point count per strand; f32 x, y, z per point; then the radii and melanins the flags
 * name. Four bytes a coordinate instead of JSON's ten or so, for grooms of many thousand strands.
 */
export function groomData(strands: GroomStrand[]): string {
  const points = strands.reduce((n, s) => n + s.points.length, 0);
  const radii = strands.some((s) => s.radii && s.radii.length > 0);
  const melanin = strands.some((s) => s.melanin !== undefined);
  const size = 16 + strands.length * 4 + points * 12 + (radii ? points * 4 : 0) + (melanin ? strands.length * 4 : 0);
  const view = new DataView(new ArrayBuffer(size));
  let at = 0;
  const u32 = (v: number) => {
    view.setUint32(at, v, true);
    at += 4;
  };
  const f32 = (v: number) => {
    view.setFloat32(at, v, true);
    at += 4;
  };
  for (const c of "MHG1") view.setUint8(at++, c.charCodeAt(0));
  u32(strands.length);
  u32(points);
  u32((radii ? 1 : 0) | (melanin ? 2 : 0));
  for (const s of strands) u32(s.points.length);
  for (const s of strands) for (const p of s.points) p.forEach(f32);
  if (radii)
    for (const s of strands)
      for (let i = 0; i < s.points.length; i++) f32(s.radii?.[i] ?? s.radii?.[s.radii.length - 1] ?? 0);
  if (melanin) for (const s of strands) f32(s.melanin ?? -1);
  return `data:application/octet-stream;base64,${base64(new Uint8Array(view.buffer))}`;
}
