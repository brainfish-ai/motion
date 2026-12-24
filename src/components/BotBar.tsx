import { useEffect, useState } from "react";
import { fastLabel } from "../agent/routing";
import { useSnapshot, useStudio } from "../store/studio";
import { usePrompt } from "./bot/Composer";
import { Prose } from "./bot/TurnView";
import { Icon } from "./Icon";
import { useModelStatus } from "./model-status";
import { modKey } from "./Titlebar";

/** The slim prompt bar shown outside Bot mode. */
export function BotBar() {
  const snapshot = useSnapshot();
  const routing = useStudio((s) => s.routing);
  const busy = useStudio((s) => s.busy);
  const thread = useStudio((s) => s.thread);
  const stop = useStudio((s) => s.stop);
  const setMode = useStudio((s) => s.setMode);
  const prompt = usePrompt();
  const turns = snapshot.turns.filter((t) => t.thread === thread);
  const [seen, setSeen] = useState(turns.length);
  const reply = turns.length > seen ? turns[turns.length - 1] : null;
  const input = prompt.ref;
  const model = useModelStatus();

  useEffect(() => {
    if (useStudio.getState().botBarOpen) input.current?.focus();
  }, [input]);

  return (
    <footer className="bot-bar">
      {reply && (
        <div className="bar-reply" role="status">
          <Prose text={reply.reply} />
          <div className="bar-reply-actions">
            <button className="btn btn-subtle" onClick={() => setMode("bot")}>
              Open in Bot
            </button>
            <button className="btn btn-subtle" aria-label="Dismiss" onClick={() => setSeen(turns.length)}>
              <Icon name="close" />
            </button>
          </div>
        </div>
      )}
      <div className="bot-bar-left">
        <span className="kbd-hint brass">{modKey === "⌘" ? "⌘J" : "Ctrl J"}</span>
        <Icon name="bot" size="sm" style={{ color: "var(--ink-3)" }} />
        <textarea
          ref={prompt.ref}
          rows={1}
          className="bar-input"
          aria-label="Ask Motion Bot"
          placeholder={busy ? "Working on it… add a note for the next step" : "Ask Motion Bot to edit selection…"}
          value={prompt.text}
          onChange={(e) => prompt.setText(e.target.value)}
          onKeyDown={prompt.onKeyDown}
        />
      </div>
      <div className="bot-bar-right">
        <span className={model.connected ? "dot-sage" : "dot-muted"} style={{ width: 5, height: 5 }} />
        <span title={model.title}>{model.local ? model.name : `${model.name} / ${fastLabel(routing)}`}</span>
        <span style={{ color: "var(--ink-4)" }}>·</span>
        {busy ? <button onClick={() => void stop()}>Stop</button> : <button onClick={prompt.submit}>Enter ↵</button>}
      </div>
    </footer>
  );
}
