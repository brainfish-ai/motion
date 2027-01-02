import { useCallback, useEffect, useRef } from "react";
import { examples } from "../../engine/planner";
import { requestPlayTest } from "../../play/agent";
import { isGame } from "../../play/scripts";
import { useSnapshot, useStudio } from "../../store/studio";
import { Icon } from "../Icon";
import { Popover } from "../Popover";
import { modKey } from "../Titlebar";
import { Composer } from "./Composer";
import { LiveTurnView } from "./LiveTurnView";
import { TurnView } from "./TurnView";

function RailHeader() {
  const snapshot = useSnapshot();
  const thread = useStudio((s) => s.thread);
  const popover = useStudio((s) => s.popover);
  const set = useStudio((s) => s.set);
  const newThread = useStudio((s) => s.newThread);
  const setMode = useStudio((s) => s.setMode);
  const undo = useStudio((s) => s.undo);
  const redo = useStudio((s) => s.redo);
  const close = useCallback(() => set({ popover: null }), [set]);
  const title = snapshot.threads.find((t) => t.id === thread)?.title ?? "Thread";
  const toggle = (id: "thread" | "history") => () => set({ popover: popover === id ? null : id });

  return (
    <div className="rail-header">
      <Popover
        open={popover === "thread"}
        onClose={close}
        align="left"
        trigger={
          <button className="thread-select" title={title} onClick={toggle("thread")}>
            <span className="dot-accent" style={{ width: 5, height: 5 }} />
            <span className="thread-title">{title}</span>
            <Icon name="chevronDown" />
          </button>
        }
      >
        <div className="popover-title">Threads</div>
        {snapshot.threads.map((t) => (
          <button key={t.id} className="menu-item" onClick={() => set({ thread: t.id, popover: null })}>
            {t.title}
            {t.id === thread && <Icon name="check" />}
          </button>
        ))}
      </Popover>
      <div className="rail-actions">
        <button className="btn btn-ghost btn-icon" title="New thread" aria-label="New thread" onClick={newThread}>
          <Icon name="plus" size="sm" />
        </button>
        <Popover
          open={popover === "history"}
          onClose={close}
          trigger={
            <button className="btn btn-ghost btn-icon" title="History" aria-label="History" onClick={toggle("history")}>
              <Icon name="history" size="sm" />
            </button>
          }
        >
          <div className="popover-title">Undo history</div>
          <button className="menu-item" disabled={!snapshot.undo.length} onClick={undo}>
            Undo <span className="meta">{modKey}Z</span>
          </button>
          <button className="menu-item" disabled={!snapshot.redo.length} onClick={redo}>
            Redo <span className="meta">{modKey === "⌘" ? "⇧⌘Z" : "Ctrl+Shift+Z"}</span>
          </button>
          <ol className="history-list">
            {snapshot.undo.length === 0 && <li>Nothing to undo</li>}
            {snapshot.undo
              .slice(-8)
              .reverse()
              .map((label, i) => (
                <li key={`${label}-${i}`}>{label}</li>
              ))}
          </ol>
        </Popover>
        <button className="btn btn-ghost btn-icon" title="Scene diff" aria-label="Scene diff" onClick={() => setMode("code")}>
          <Icon name="layers" size="sm" />
        </button>
      </div>
    </div>
  );
}

function Chips() {
  const send = useStudio((s) => s.send);
  const busy = useStudio((s) => s.busy);
  const setMode = useStudio((s) => s.setMode);
  const doc = useSnapshot().document;
  const isLamp = doc.verify_asset !== null;
  if (isGame(doc)) {
    return (
      <div className="chips-row">
        <button className="chip" onClick={() => requestPlayTest("play-test")}>
          Play-test this game
        </button>
        <button className="chip" onClick={() => setMode("code")}>
          Open Code
        </button>
      </div>
    );
  }
  return (
    <div className="chips-row">
      {isLamp ? (
        <button className="chip" disabled={busy} onClick={() => send("Match travertine warmth")}>
          Match travertine warmth
        </button>
      ) : (
        <>
          <button className="chip" disabled={busy} onClick={() => send("Brighten the scene, exposure +0.3 EV")}>
            Brighten exposure
          </button>
          <button className="chip" disabled={busy} onClick={() => send("Warmer key light")}>
            Warmer key light
          </button>
        </>
      )}
      <button className="chip" onClick={() => setMode("code")}>
        Open Code diff
      </button>
    </div>
  );
}

export function ChatRail() {
  const snapshot = useSnapshot();
  const thread = useStudio((s) => s.thread);
  const busy = useStudio((s) => s.busy);
  const busyThread = useStudio((s) => s.busyThread);
  const live = useStudio((s) => s.live);
  // Only the thread that is working shows it.
  const running =
    busy && busyThread === thread && live?.thread === thread && live.project === snapshot.document.id ? live : null;
  const turns = snapshot.turns.filter((t) => t.thread === thread);
  const body = useRef<HTMLDivElement>(null);
  const count = turns.length;
  const seen = useRef({ thread, count });

  useEffect(() => {
    // Follow new turns, but leave a freshly opened thread at the top.
    if (seen.current.thread === thread && count > seen.current.count) {
      const turn = body.current?.querySelectorAll<HTMLElement>(".msg-user");
      turn?.[turn.length - 1]?.scrollIntoView({ block: "start", behavior: "smooth" });
    }
    seen.current = { thread, count };
  }, [thread, count]);

  const started = running?.run;
  useEffect(() => {
    if (started !== undefined && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [started]);

  useEffect(() => {
    // Keep the newest output in view, unless the reader scrolled up to look back.
    const el = body.current;
    if (running && el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }, [running]);

  return (
    <aside className="chat-rail">
      <RailHeader />
      <div className="rail-body" ref={body}>
        {count === 0 && !running && (
          <p className="rail-empty">
            {isGame(snapshot.document)
              ? "Ask for a play-test to see who wins and what to tune. Changes wait for you to press Keep changes."
              : `Describe a change to the scene. Without a model connected, the built-in rules handle edits such as ${examples(snapshot.document)}.`}
          </p>
        )}
        {turns.map((turn, i) => (
          <TurnView key={turn.id} turn={turn} latest={i === count - 1} />
        ))}
        {running && <LiveTurnView live={running} />}
      </div>
      <Chips />
      <Composer />
    </aside>
  );
}
