import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { rejectedLine } from "../../engine/engine";
import { findBlock } from "../../engine/script";
import { useSnapshot, useStudio } from "../../store/studio";
import { highlight, lineChanges } from "./highlight";

const LINE_HEIGHT = 19.4;
const APPLY_DELAY = 350;

interface Props {
  /** Source anchor of the block to mark as active in the main script. */
  block: string | null;
  synced: string | null;
  /** Bumped when the graph asks for the block to be scrolled into view. */
  reveal: number;
  onCursor(line: number, lineText: string, offset: number): void;
}

function firstChangedLine(before: string, after: string): number {
  const old = before.split("\n");
  const next = after.split("\n");
  const at = next.findIndex((line, i) => line !== old[i]);
  return at < 0 ? next.length : at + 1;
}

const lineAt = (source: string, offset: number) => source.slice(0, offset).split("\n").length;

/** Where a caret in `before` belongs in `after`, which differs from it in one stretch. */
function carried(before: string, after: string, offset: number): number {
  let head = 0;
  while (head < before.length && before[head] === after[head]) head++;
  if (offset <= head) return offset;
  let tail = 0;
  while (tail < before.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  return offset >= before.length - tail ? offset + after.length - before.length : Math.min(offset, after.length - tail);
}

export function CodeEditor({ block, synced, reveal, onCursor }: Props) {
  const snapshot = useSnapshot();
  const doc = snapshot.document;
  const dispatch = useStudio((s) => s.dispatch);
  const active = useStudio((s) => s.activeScript);
  const set = useStudio((s) => s.set);
  const file = doc.scripts.some((s) => s.name === active) ? active : doc.main_script;
  const source = doc.scripts.find((s) => s.name === file)?.source ?? "";

  const [draft, setDraft] = useState(source);
  const [cursor, setCursor] = useState({ line: 19, column: 18 });
  const [elapsed, setElapsed] = useState(0);
  const [rejected, setRejected] = useState<{ file: string; line: number; message: string } | null>(null);
  const sent = useRef(source);
  const pending = useRef<{ timer: number; flush(): void } | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const caret = useRef<[number, number] | null>(null);

  // Adopt edits made elsewhere (sliders, bot turns, undo), but not the echo of our own.
  useEffect(() => {
    if (source !== sent.current) {
      // The engine can touch the file being typed in (a tooth-count note), so the caret has to stay put.
      const el = input.current;
      if (el && el === document.activeElement) {
        caret.current = [carried(el.value, source, el.selectionStart), carried(el.value, source, el.selectionEnd)];
      }
      sent.current = source;
      setDraft(source);
      setRejected(null);
    }
  }, [source]);
  useLayoutEffect(() => {
    if (!caret.current) return;
    input.current?.setSelectionRange(...caret.current);
    caret.current = null;
  }, [draft]);
  useLayoutEffect(() => {
    sent.current = source;
    setDraft(source);
    return () => pending.current?.flush();
    // Only a file change resets the draft here; content changes are handled above.
  }, [file]); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (next: string) => {
    setDraft(next);
    window.clearTimeout(pending.current?.timer);
    const flush = () => {
      window.clearTimeout(pending.current?.timer);
      pending.current = null;
      sent.current = next;
      const started = performance.now();
      void dispatch({ type: "UpdateSceneScript", file, source: next }, `script-${file}`).then((error) => {
        setElapsed(Math.max(1, Math.round(performance.now() - started)));
        // The stored script can be far behind the draft (after clearing a file, say), so ask the engine.
        const doc = useStudio.getState().snapshot!.document;
        setRejected(
          error === null
            ? null
            : { file, line: rejectedLine(doc, file, next) ?? firstChangedLine(source, next), message: error },
        );
      });
    };
    pending.current = { flush, timer: window.setTimeout(flush, APPLY_DELAY) };
  };

  const lines = useMemo(() => highlight(draft.replace(/\n$/, "")), [draft]);
  const changes = useMemo(
    () => (file === doc.main_script ? lineChanges(snapshot.base_script, draft) : []),
    [file, doc.main_script, snapshot.base_script, draft],
  );
  const activeRange = useMemo(() => {
    if (!block || file !== doc.main_script) return null;
    const range = findBlock(draft, block);
    if (!range) return null;
    const first = lineAt(draft, range[0]);
    const last = lineAt(draft, range[1]);
    // The closing brace line stays unmarked, matching the diff gutter.
    return [first, last > first ? last - 1 : last] as const;
  }, [draft, block, file, doc.main_script]);

  useEffect(() => {
    if (!reveal || !activeRange || !body.current) return;
    const top = (activeRange[0] - 1) * LINE_HEIGHT;
    const view = body.current;
    if (top < view.scrollTop || top > view.scrollTop + view.clientHeight - 60) {
      view.scrollTo({ top: Math.max(0, top - 60), behavior: "smooth" });
    }
    // Scroll only when the graph asks, not on every keystroke.
  }, [reveal]); // eslint-disable-line react-hooks/exhaustive-deps

  const track = (element: HTMLTextAreaElement) => {
    const before = element.value.slice(0, element.selectionStart).split("\n");
    const line = before.length;
    setCursor({ line, column: before[line - 1].length + 1 });
    onCursor(line, element.value.split("\n")[line - 1] ?? "", element.selectionStart);
  };

  const diagnostics = snapshot.diagnostics.filter((d) => d.file === file);
  // A rejected edit leaves the document as it was, so the draft stays ahead of it.
  const refused = rejected?.file === file && draft !== source ? rejected : null;
  const problem = refused ?? diagnostics[0];
  const count = refused ? 1 : diagnostics.length;
  const status = problem
    ? `${refused ? "Not applied · line" : "Line"} ${problem.line}: ${problem.message}`
    : `Syntax-checked${elapsed ? ` · ${elapsed} ms` : ""}`;

  return (
    <section className="code-pane">
      <div className="editor-tabs" role="tablist">
        {doc.scripts.map((s) => (
          <button
            key={s.name}
            role="tab"
            aria-selected={s.name === file}
            className={`ed-tab${s.name === file ? " active" : ""}`}
            onClick={() => set({ activeScript: s.name })}
          >
            {s.name === file && <span className="mod-dot" />}
            {s.name}
          </button>
        ))}
      </div>
      <div className="ed-crumb">
        <span>
          scene / <strong style={{ color: "var(--ink-1)", fontWeight: 500 }}>{file}</strong>
        </span>
        {synced && file === doc.main_script && <span style={{ color: "var(--accent-text)" }}>Synced: {synced}</span>}
      </div>

      <div className="code-body" ref={body}>
        <div className="code-inner">
          {lines.map((tokens, i) => {
            const change = changes[i];
            const marked = activeRange && i + 1 >= activeRange[0] && i + 1 <= activeRange[1];
            const flagged = problem?.line === i + 1;
            return (
              <div
                key={i}
                className={`cl${flagged ? " error-line" : marked ? " active-line" : change ? " diff-add" : ""}`}
              >
                <span className="ln">{i + 1}</span>
                <span className={`gut${change ? ` ${change}` : ""}`} />
                <span className="tx">
                  {tokens.map((t, j) => (
                    <span key={j} className={t.cls}>
                      {t.text}
                    </span>
                  ))}
                </span>
              </div>
            );
          })}
          <textarea
            ref={input}
            className="code-input"
            aria-label={`Edit ${file}`}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            wrap="off"
            style={{ height: (draft.split("\n").length + 1) * LINE_HEIGHT }}
            value={draft}
            onChange={(e) => {
              edit(e.target.value);
              track(e.target);
            }}
            onSelect={(e) => track(e.currentTarget)}
            onBlur={() => pending.current?.flush()}
            onKeyDown={(e) => {
              if (e.key !== "Tab" || e.shiftKey) return;
              e.preventDefault();
              const el = e.currentTarget;
              const at = el.selectionStart;
              edit(`${draft.slice(0, at)}  ${draft.slice(el.selectionEnd)}`);
              requestAnimationFrame(() => el.setSelectionRange(at + 2, at + 2));
            }}
          />
        </div>
      </div>

      <div className={`ed-statusbar${problem ? " failed" : ""}`}>
        <div className="ed-status-left">
          <span className={`sync-pill${problem ? " failed" : ""}`} role="status" title={problem ? `${status}. The viewport holds the last good state.` : status}>
            <span className={problem ? "dot-danger" : "dot-success"} style={{ width: 5, height: 5 }} />
            <span className="sync-text">{status}</span>
          </span>
          <span style={{ color: "var(--ink-3)" }}>·</span>
          <span>
            {count} {count === 1 ? "diagnostic" : "diagnostics"}
          </span>
        </div>
        <div className="ed-status-right">
          <span>
            Ln {cursor.line}, Col {cursor.column}
          </span>
          <span className="view-state" style={{ color: "var(--ink-3)" }}>·</span>
          <span className="view-state">
            {problem ? "Viewport holds last good state" : draft === source ? "Synced to viewport" : "Applying…"}
          </span>
        </div>
      </div>
    </section>
  );
}
