import * as fmt from "../../engine/format";
import { AXIS_NAMES, declared } from "../../engine/modifiers";
import { current } from "../../engine/script";
import type { Graph, GraphEdge, GraphNode, GraphRow, Modifier, SceneDocument } from "../../engine/types";

const PARAM_ROWS: Record<string, [string, string]> = {
  axis: ["axis", ""],
  count: ["count", ""],
  depth_mm: ["depth", " mm"],
  levels: ["levels", ""],
  offset_mm: ["offset", " mm"],
  pitch_mm: ["pitch", " mm"],
  segments: ["rings", ""],
  teeth: ["teeth", ""],
  width_mm: ["width", " mm"],
};

function modifierNode(object: string, objectName: string, m: Modifier, x: number, y: number): GraphNode {
  return {
    id: `mod:${object}:${m.id}`,
    title: m.label,
    tag: m.enabled ? objectName : "off",
    kind: "geo",
    x,
    y,
    w: 168,
    block: `${objectName}:`,
    inputs: [{ id: "in", at: 0.5 }],
    outputs: [{ id: "out", at: 0.5 }],
    rows: Object.entries(m.params).map(([param, value]) => {
      const [k, unit] = PARAM_ROWS[param] ?? [param, ""];
      return {
        k,
        v: param === "axis" ? AXIS_NAMES[value]?.toUpperCase() : `${fmt.num(value)}${unit}`,
        target: { kind: "modifier", object, modifier: m.id, param },
      };
    }),
  };
}

const nodeOf = (port: string) => port.slice(0, port.lastIndexOf("."));

/**
 * The project's graph brought up to date with its modifier stacks: a removed modifier's step is
 * bridged over, a disabled one is tagged, and one the layout has no node for is chained in after
 * the object's last step.
 */
export function deriveGraph(doc: SceneDocument): Graph {
  const modifier = (object: string, id: string) =>
    doc.objects.find((o) => o.id === object)?.modifiers?.find((m) => m.id === id);
  let nodes: GraphNode[] = [];
  let edges: GraphEdge[] = doc.graph.edges;
  const shown = new Set<string>();

  for (const node of doc.graph.nodes) {
    const rows = node.rows.filter((r) => r.target?.kind !== "modifier" || modifier(r.target.object, r.target.modifier));
    const targets = node.rows.flatMap((r) => (r.target?.kind === "modifier" ? [r.target] : []));
    targets.forEach((t) => shown.add(`${t.object}/${t.modifier}`));
    const step = targets.length > 0 && !!node.inputs && node.rows.every((r) => !r.target || r.target.kind === "modifier");
    if (step && rows.length === 0) {
      const into = edges.filter((e) => nodeOf(e.to) === node.id);
      const out = edges.filter((e) => nodeOf(e.from) === node.id);
      edges = [
        ...edges.filter((e) => !into.includes(e) && !out.includes(e)),
        ...into.flatMap((a) => out.map((b) => ({ ...b, from: a.from }))),
      ];
      continue;
    }
    const off = step && targets.every((t) => modifier(t.object, t.modifier)?.enabled === false);
    nodes.push({ ...node, rows, tag: off ? "off" : node.tag });
  }

  const main = doc.scripts.find((s) => s.name === doc.main_script)?.source ?? "";
  const listed = new Set(declared(main));
  const bottom = Math.max(0, ...doc.graph.nodes.map((n) => n.y));
  let placed = 0;
  for (const object of doc.objects.filter((o) => listed.has(o.name))) {
    const added = (object.modifiers ?? []).filter((m) => !shown.has(`${object.id}/${m.id}`));
    if (!added.length) continue;
    let tail = nodes.findLast((n) =>
      n.rows.some((r) => r.target && "object" in r.target && r.target.object === object.id),
    )?.id;
    const scene = nodes.find((n) => n.id === "merge") ?? nodes.find((n) => n.id === "scene");
    const sink = scene?.inputs?.[0]?.id;
    let onward = tail ? edges.filter((e) => e.from === `${tail}.out`) : [];
    if (!onward.length && scene && sink) onward = [{ from: "", to: `${scene.id}.${sink}`, kind: "geo", width: 1.5 }];
    edges = edges.filter((e) => !onward.includes(e));
    for (const m of added) {
      const node = modifierNode(object.id, object.name, m, 22 + (placed % 4) * 190, bottom + 130 + Math.floor(placed / 4) * 120);
      placed++;
      nodes.push(node);
      if (tail) edges = [...edges, { from: `${tail}.out`, to: `${node.id}.in`, kind: "geo", width: 1.5 }];
      tail = node.id;
    }
    edges = [...edges, ...onward.map((e) => ({ ...e, from: `${tail}.out` }))];
  }
  return { nodes, edges };
}

/** The `spp` rows of saved graphs name the viewport mode; no samples are counted. */
export const rowLabel = (row: GraphRow) => (row.fmt === "spp" ? "mode" : row.k);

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
        return fmt.SHADING_LABELS[doc.render.shading];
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
