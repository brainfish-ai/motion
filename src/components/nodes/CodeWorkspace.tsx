import { useEffect, useMemo, useState } from "react";
import { findBlock } from "../../engine/script";
import type { GraphNode } from "../../engine/types";
import { useSnapshot, useStudio } from "../../store/studio";
import { BotBar } from "../BotBar";
import { CodeEditor } from "../code/CodeEditor";
import { deriveGraph } from "./graph";
import { NodeGraph } from "./NodeGraph";

/** The node that owns an object, used to keep the graph in step with the selection. */
function defaultNode(nodes: GraphNode[], selection: string | null): string | null {
  const owns = (n: GraphNode) =>
    n.highlight && n.rows.some((r) => r.target && "object" in r.target && r.target.object === selection);
  return nodes.find((n) => n.id === "knurl" && owns(n))?.id ?? nodes.find(owns)?.id ?? nodes[0]?.id ?? null;
}

export function CodeWorkspace({ codeOnly }: { codeOnly: boolean }) {
  const snapshot = useSnapshot();
  const doc = snapshot.document;
  const graphOnly = useStudio((s) => s.graphOnly);
  const barOpen = useStudio((s) => s.botBarOpen);
  const activeScript = useStudio((s) => s.activeScript);
  const set = useStudio((s) => s.set);
  const { nodes } = useMemo(() => deriveGraph(doc), [doc]);
  const [nodeId, setNodeId] = useState(() => defaultNode(nodes, snapshot.selection));
  const [reveal, setReveal] = useState(0);
  const node = nodes.find((n) => n.id === nodeId) ?? null;

  useEffect(() => {
    if (!barOpen) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && set({ botBarOpen: false });
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [barOpen, set]);

  const fromGraph = (next: GraphNode) => {
    setNodeId(next.id);
    set({ activeScript: doc.main_script });
    setReveal((r) => r + 1);
  };

  /** Moving the cursor into a block selects the node that generates it. */
  const fromCode = (_line: number, lineText: string, offset: number) => {
    if (activeScript !== doc.main_script) return;
    const source = doc.scripts.find((s) => s.name === doc.main_script)!.source;
    const containing = nodes.filter((n) => {
      const range = findBlock(source, n.block);
      return range && offset >= range[0] && offset <= range[1];
    });
    if (containing.length === 0 || containing.some((n) => n.id === nodeId && !n.cursor_key)) return;
    const next =
      containing.find((n) => n.cursor_key && lineText.includes(n.cursor_key)) ??
      containing.find((n) => n.rows.some((r) => lineText.includes(`${r.k}:`))) ??
      containing.find((n) => n.highlight) ??
      containing[0];
    setNodeId(next.id);
  };

  const showGraph = !codeOnly;
  const showCode = codeOnly || !graphOnly;

  return (
    <div className="scope scope-nodes">
      <main className={`split-body${showGraph && showCode ? "" : " single"}`}>
        {showGraph && (
          <NodeGraph
            selected={nodeId}
            onSelect={fromGraph}
            graphOnly={graphOnly}
            onToggleGraphOnly={() => set({ graphOnly: !graphOnly })}
          />
        )}
        {showCode && (
          <CodeEditor block={node?.block ?? null} synced={node?.title ?? null} reveal={reveal} onCursor={fromCode} />
        )}
      </main>
      {barOpen && <BotBar />}
    </div>
  );
}
