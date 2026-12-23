import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { fastLabel, modelName, turnEstimate } from "../../agent/routing";
import { useStudio } from "../../store/studio";
import { Icon } from "../Icon";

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
    void send(text);
    setText("");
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
  const notify = useStudio((s) => s.notify);
  const prompt = usePrompt();
  return (
    <div className="composer-wrap">
      <div className="composer-box">
        <textarea
          ref={prompt.ref}
          className="composer-input"
          rows={2}
          aria-label="Message Motion Bot"
          placeholder="Ask to modify geometry, lighting, materials, or timeline…"
          value={prompt.text}
          onChange={(e) => prompt.setText(e.target.value)}
          onKeyDown={prompt.onKeyDown}
        />
        <div className="composer-foot">
          <button className="model-pill" title="Models and providers" onClick={() => set({ modal: "models", modelsSection: "roles" })}>
            <span className="dot-sage" style={{ width: 5, height: 5 }} />
            <strong>{modelName(routing.roles.planner.model)}</strong>
            <span style={{ color: "var(--ink-4)" }}>·</span>
            <span>Fast: {fastLabel(routing)}</span>
            <Icon name="chevronDown" style={{ color: "var(--ink-3)" }} />
          </button>
          <div className="composer-right">
            <span className="budget-tag" title="Estimated cost of one turn">
              ${turnEstimate(routing).toFixed(2)} / turn
            </span>
            <button
              className="btn btn-ghost btn-icon"
              style={{ width: 22, height: 22 }}
              aria-label="Attach a file"
              onClick={() => notify("Attachments are not supported yet")}
            >
              <Icon name="paperclip" />
            </button>
            <button className="send-btn" aria-label="Send" disabled={busy} onClick={prompt.submit}>
              <Icon name="arrowUp" size="sm" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
