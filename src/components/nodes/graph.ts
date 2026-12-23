import * as fmt from "../../engine/format";
import { current } from "../../engine/script";
import type { GraphNode, GraphRow, SceneDocument } from "../../engine/types";

/** The value shown on a node row, read live from the document. */
export function rowValue(doc: SceneDocument, row: GraphRow): { text: string; hot: boolean } {
  if (!row.fmt) return { text: row.v ?? "", hot: !!row.hot };
  const value = row.target ? current(doc, row.target) : null;
  const n = typeof value === "number" ? value : 0;
  const text = (): string => {
    switch (row.fmt) {
      case "mm1":
        return `${n.toFixed(1)} mm`;
      case "mm":
        return `${fmt.num(n)} mm`;
      case "int":
        return String(Math.round(n));
      case "f2":
        return n.toFixed(2);
      case "color":
        return String(value ?? "");
      case "tris":
        return `${(doc.tris / 1000).toFixed(1)}k`;
      case "vec2":
        return Array.isArray(value) ? `[${fmt.num(value[0])},${fmt.num(value[1])}]` : "";
      case "camera": {
        const camera = doc.objects.find((o) => o.camera)?.camera;
        return camera ? `${camera.focal_mm}mm f/${camera.aperture}` : "";
      }
      case "spp":
        return `${doc.render.spp} / ${doc.render.max_spp}`;
      case "ev":
        return `${n >= 0 ? "+" : ""}${n.toFixed(1)} EV`;
      default:
        return "";
    }
  };
  return { text: text(), hot: !!row.hot };
}

/** The scene object a node is about, if any. */
export function nodeObject(doc: SceneDocument, node: GraphNode): string | null {
  for (const { target } of node.rows) {
    if (!target) continue;
    if (target.kind === "modifier" || target.kind === "size" || target.kind === "position") return target.object;
    if (target.kind === "light") return target.light;
    if (target.kind === "camera") return target.camera;
    if (target.kind === "material") {
      return doc.objects.find((o) => o.material === target.material)?.id ?? null;
    }
  }
  return null;
}

export interface Point {
  x: number;
  y: number;
}

export function edgePath(a: Point, b: Point, route?: "bus"): string {
  if (route === "bus") {
    // Return run under the material row, back to the start of the next rank.
    const y = a.y + 166;
    return `M ${a.x} ${a.y} C ${a.x + 30} ${a.y}, ${a.x + 30} ${y}, ${a.x - 24} ${y} L ${b.x - 24} ${y} C ${b.x - 64} ${y}, ${b.x - 64} ${b.y}, ${b.x} ${b.y}`;
  }
  const dx = Math.max(36, Math.abs(b.x - a.x) * 0.5);
  return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
}
