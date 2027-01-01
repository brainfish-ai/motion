import { useEffect, useRef, useState } from "react";
import { thinkingLabel } from "../../agent/stream";
import { Icon } from "../Icon";

/**
 * The model's reasoning: open while it streams, then folded to how long it took, unless
 * the reader chose otherwise.
 */
export function ThinkingBlock({ text, ms, active, briefMs }: { text: string; ms: number; active: boolean; briefMs: number }) {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? active;
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (active && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [text, active, open]);

  return (
    <div className={`thinking${active ? " active" : ""}`}>
      <button type="button" className="thinking-head" aria-expanded={open} onClick={() => setChosen(!open)}>
        <Icon name={open ? "chevronDown" : "chevronRight"} />
        <span>{active ? "Thinking…" : thinkingLabel(ms, briefMs)}</span>
      </button>
      {open && (
        <div className="thinking-body" ref={body}>
          {text}
        </div>
      )}
    </div>
  );
}
