import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { fastLabel, turnEstimate } from "../../agent/routing";
import { useStudio } from "../../store/studio";
import { Icon } from "../Icon";
import { useModelStatus } from "../model-status";

/** Prompt state shared by the chat composer and the floating prompt bars. */
export function usePrompt() {
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  const focus = useStudio((s) => s.promptFocus);
  const send = useStudio((s) => s.send);
  const seen = useRef(focus);

  useEffect(() => {
    if (focus !== seen.current) ref.current?.focus();
    seen.current = focus;
  }, [focus]);

  const submit = () => {
    if (!text.trim()) return ref.current?.focus();
    const sent = text;
    setText("");
    // A note the running turn could not take is handed back.
    void send(sent).then((taken) => {
      if (!taken) setText((now) => now || sent);
    });
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
    if (event.key === "Escape") ref.current?.blur();
  };
  return { text, setText, ref, submit, onKeyDown };
}

export function Composer() {
  const routing = useStudio((s) => s.routing);
  const busy = useStudio((s) => s.busy);
  const set = useStudio((s) => s.set);
  const stop = useStudio((s) => s.stop);
  const prompt = usePrompt();
  const model = useModelStatus();
  return (
    <div className="composer-wrap">
      <div className="composer-box">
        <textarea
          ref={prompt.ref}
          className="composer-input"
          rows={2}
          aria-label="Message Motion Bot"
          placeholder={busy ? "Add a note for the next step…" : "Ask to modify geometry, lighting, materials, or timeline…"}
          value={prompt.text}
          onChange={(e) => prompt.setText(e.target.value)}
          onKeyDown={prompt.onKeyDown}
        />
        <div className="composer-foot">
          <button className="model-pill" title={model.title} onClick={() => set({ modal: "models", modelsSection: "roles" })}>
            <span className={model.connected ? "dot-sage" : "dot-muted"} style={{ width: 5, height: 5 }} />
            <strong>{model.name}</strong>
            <span style={{ color: "var(--ink-4)" }}>·</span>
            <span>{model.local ? "Set up a model" : `Fast: ${fastLabel(routing)}`}</span>
            <Icon name="chevronDown" />
          </button>
          <div className="composer-right">
            {!model.local && (
              <span className="budget-tag" title="Estimated cost of one turn">
                ${turnEstimate(routing).toFixed(2)} / turn
              </span>
            )}
            {busy ? (
              <button className="send-btn" aria-label="Stop" title="Stop the running turn" onClick={() => void stop()}>
                <Icon name="stop" size="sm" />
              </button>
            ) : (
              <button className="send-btn" aria-label="Send" onClick={prompt.submit}>
                <Icon name="arrowUp" size="sm" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
