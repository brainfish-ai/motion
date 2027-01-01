import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { GraphEdge, GraphNode, PortKind } from "../../engine/types";
import { useSnapshot, useStudio } from "../../store/studio";
import { Icon } from "../Icon";
import { Scene } from "../viewport/Scene";
import { deriveGraph, edgePath, nodeObject, rowLabel, rowValue, type Point } from "./graph";
import { lineCount } from "../../engine/script";

const COLORS: Record<PortKind, string> = {
  geo: "var(--kind-geo)",
  mat: "var(--kind-mat)",
  scene: "var(--kind-scene)",
  post: "var(--kind-post)",
};

/** Node positions the user has dragged, per project, for this session. */
const moved = new Map<string, Point>();

function useEdges(edges: GraphEdge[], scale: number, revision: unknown) {
  const stage = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<{ d: string; edge: GraphEdge }[]>([]);
  useLayoutEffect(() => {
    const root = stage.current!;
    const measure = () => {
      const origin = root.getBoundingClientRect();
      if (!origin.width) return;
      const factor = origin.width / root.offsetWidth;
      const center = (name: string): Point | null => {
        const port = root.querySelector(`[data-port="${name}"]`);
        if (!port) return null;
        const box = port.getBoundingClientRect();
        return {
          x: (box.left - origin.left + box.width / 2) / factor,
          y: (box.top - origin.top + box.height / 2) / factor,
        };
      };
      setPaths(
        edges.flatMap((edge) => {
          const a = center(edge.from);
          const b = center(edge.to);
          return a && b ? [{ d: edgePath(a, b, edge.route), edge }] : [];
        }),
      );
    };
    measure();
    // Fonts change node sizes after the first paint.
    void document.fonts.ready.then(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
  }, [edges, scale, revision]);
  return { stage, paths };
}

interface NodeProps {
  node: GraphNode;
  at: Point;
  selected: boolean;
  scale: number;
  onSelect(): void;
  onMove(to: Point): void;
}

function Node({ node, at, selected, scale, onSelect, onMove }: NodeProps) {
  const doc = useSnapshot().document;
  const drag = useRef<{ x: number; y: number; from: Point } | null>(null);
  const tag = selected && node.highlight && node.id === "knurl" ? "sync" : node.tag;

  const down = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, from: at };
    onSelect();
  };
  const move = (event: PointerEvent<HTMLDivElement>) => {
    const start = drag.current;
    if (!start) return;
    const dx = (event.clientX - start.x) / scale;
    const dy = (event.clientY - start.y) / scale;
    if (Math.abs(dx) + Math.abs(dy) < 3) return;
    onMove({ x: Math.max(0, start.from.x + dx), y: Math.max(0, start.from.y + dy) });
  };

  return (
    <div
      className={`node${selected ? " selected" : ""}`}
      style={{ left: at.x, top: at.y, width: node.w }}
      data-node={node.id}
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`${node.title} node`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => (drag.current = null)}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.stopPropagation(), e.preventDefault(), onSelect())}
    >
      <div className="node-head">
        <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span className={`node-kind k-${node.kind}`} />
          {node.title}
        </span>
        <span className="node-tag" style={tag === "sync" ? { color: "var(--accent-text)" } : undefined}>
          {tag}
        </span>
      </div>
      <div className="node-body">
        {node.rows.map((row) => {
          const value = rowValue(doc, row);
          const hot = value.hot || (node.highlight && node.id !== "merge" && !!row.target && row.k !== "depth" && row.k !== "anisotropy");
          return (
            <div className="n-row" key={row.k}>
              <span>{rowLabel(row)}</span>
              <span className={hot ? "hot" : "val"}>{value.text}</span>
            </div>
          );
        })}
      </div>
      {node.inputs?.map((port) => (
        <span
          key={port.id}
          className={`node-port ${port.kind ?? ""}`}
          data-port={`${node.id}.${port.id}`}
          style={{ left: 0, top: `${port.at * 100}%` }}
        />
      ))}
      {node.outputs?.map((port) => (
        <span
          key={port.id}
          className={`node-port out ${port.kind ?? ""}`}
          data-port={`${node.id}.${port.id}`}
          style={{ right: -4, top: `${port.at * 100}%`, left: "auto" }}
        />
      ))}
    </div>
  );
}

interface Props {
  selected: string | null;
  onSelect(node: GraphNode): void;
  graphOnly: boolean;
  onToggleGraphOnly(): void;
}

export function NodeGraph({ selected, onSelect, graphOnly, onToggleGraphOnly }: Props) {
  const snapshot = useSnapshot();
  const doc = snapshot.document;
  const { nodes, edges } = useMemo(() => deriveGraph(doc), [doc]);
  const select = useStudio((s) => s.select);
  const pane = useRef<HTMLElement>(null);
  const [revision, setRevision] = useState(0);
  const [width, setWidth] = useState(746);

  useLayoutEffect(() => {
    const element = pane.current!;
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const position = (node: GraphNode): Point => moved.get(`${doc.id}/${node.id}`) ?? { x: node.x, y: node.y };
  const extent = Math.max(0, ...nodes.map((n) => n.x + n.w)) + 2;
  const scale = Math.min(1, width / extent);
  const { stage, paths } = useEdges(edges, scale, `${revision}:${snapshot.hash}:${selected}`);
  const inset = doc.render_asset !== null;

  return (
    <section className="graph-pane" ref={pane}>
      <div className="pane-subbar">
        <span className="subbar-title">
          <Icon name="nodes" style={{ color: "var(--accent-text)" }} />
          studio-graph · {doc.graph_file}
        </span>
        <span className="subbar-right">
          <span className="subbar-meta">
            {nodes.length} nodes · {edges.length} edges · 100% deterministic
          </span>
          <button className="pane-toggle" title={graphOnly ? "Show the code beside the graph" : "Show only the graph"} aria-label={graphOnly ? "Show code" : "Graph only"} onClick={onToggleGraphOnly}>
            <Icon name={graphOnly ? "code" : "scale"} />
          </button>
        </span>
      </div>

      <div
        className="graph-stage"
        ref={stage}
        style={scale < 1 ? { transform: `scale(${scale})`, transformOrigin: "0 0", width, minWidth: extent, flex: "none", height: `calc((100% - 36px) / ${scale})` } : undefined}
      >
        <span className="canvas-hint">GEOMETRY &amp; SHADER PIPELINE</span>
        <svg className="edges-svg">
          {paths.map(({ d, edge }) => (
            <path
              key={`${edge.from}>${edge.to}`}
              data-edge={`${edge.from}>${edge.to}`}
              d={d}
              fill="none"
              style={{ stroke: COLORS[edge.kind] }}
              strokeOpacity="0.62"
              strokeWidth={edge.width}
              strokeLinecap="round"
            />
          ))}
        </svg>
        {nodes.map((node) => (
          <Node
            key={node.id}
            node={node}
            at={position(node)}
            selected={selected === node.id}
            scale={scale}
            onSelect={() => {
              onSelect(node);
              const object = nodeObject(doc, node);
              if (object) void select(object);
            }}
            onMove={(to) => {
              moved.set(`${doc.id}/${node.id}`, to);
              setRevision((r) => r + 1);
            }}
          />
        ))}
        {nodes.length === 0 && <div className="graph-empty">This scene has no graph yet.</div>}
      </div>

      {inset && (
        <div className="live-inset">
          <div className="live-inset-img">
            <Scene framing="inset" />
          </div>
          <div className="live-inset-foot">
            <span>Sample render</span>
            <span className="num" style={{ color: "var(--ink-3)" }}>
              {lineCount(doc)} lines
            </span>
          </div>
        </div>
      )}

      <div className="graph-legend">
        {(["geo", "mat", "scene", "post"] as const).map((kind) => (
          <span className="leg-item" key={kind}>
            <span className={`node-kind k-${kind}`} />
            {{ geo: "Geometry", mat: "Material", scene: "Scene", post: "Post" }[kind]}
          </span>
        ))}
      </div>
    </section>
  );
}
