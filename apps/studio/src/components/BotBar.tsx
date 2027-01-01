import { useEffect, useState } from "react";
import { useSnapshot, useStudio } from "../store/studio";
import { ConnectButton } from "./bot/ConnectButton";
import { usePrompt } from "./bot/Composer";
import { Prose } from "./bot/TurnView";
import { Icon } from "./Icon";
import { useModelStatus } from "./model-status";
import { modKey } from "./Titlebar";

/** The slim prompt bar shown outside Bot mode. */
export function BotBar() {
  const snapshot = useSnapshot();
  const busy = useStudio((s) => s.busy);
  const thread = useStudio((s) => s.thread);
  const working = useStudio((s) => s.busy && s.busyThread === s.thread);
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
            {reply.no_model && <ConnectButton />}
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
        <span className="kbd-hint accent">{modKey === "⌘" ? "⌘J" : "Ctrl J"}</span>
        <Icon name="bot" size="sm" style={{ color: "var(--ink-3)" }} />
        <textarea
          ref={prompt.ref}
          rows={1}
          className="bar-input"
          aria-label="Ask Motion Bot"
          placeholder={
            working
              ? "Working on it… add a note for the next step"
              : busy
                ? "Add a note to the turn running in another thread"
                : "Ask Motion Bot to edit selection…"
          }
          value={prompt.text}
          onChange={(e) => prompt.setText(e.target.value)}
          onKeyDown={prompt.onKeyDown}
        />
      </div>
      <div className="bot-bar-right">
        <span className={model.connected ? "dot-success" : "dot-muted"} style={{ width: 5, height: 5 }} />
        <span title={model.title}>{model.local ? model.name : `${model.name} / ${model.hint.replace(/^Fast: /, "")}`}</span>
        <span style={{ color: "var(--ink-3)" }}>·</span>
        {busy ? <button onClick={() => void stop()}>Stop</button> : <button onClick={prompt.submit}>Enter ↵</button>}
      </div>
    </footer>
  );
}
