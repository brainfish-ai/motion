import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { isGame } from "../../play/scripts";
import { cancelPlayTest } from "../../play/agent";
import { startGame, type GameRuntime } from "../../play/runtime";
import { usePlay } from "../../play/store";
import { useSnapshot, useStudio } from "../../store/studio";
import { ChatRail } from "../bot/ChatRail";
import { Icon } from "../Icon";
import { Popover } from "../Popover";
import { Panels } from "./Panels";
import { PlayTestCard } from "./PlayTestCard";

const CONTROLS = [
  ["you", "You", "You move and swing"],
  ["agent", "Agent", "The agent plays both sides"],
  ["together", "Together", "The agent moves, you swing"],
] as const;

const NO_GAME_PROJECT = "street-tennis";

export function PlayWorkspace() {
  const snapshot = useSnapshot();
  const game = isGame(snapshot.document);
  return (
    <div className="scope scope-play">
      {game ? <Game /> : <NoGame />}
    </div>
  );
}

function NoGame() {
  const open = useStudio((s) => s.openSample);
  return (
    <main className="play-empty">
      <p className="play-empty-title">This project has no game yet</p>
      <p>A game is a project whose main script exports defineGame.</p>
      <button className="btn btn-primary" onClick={() => void open(NO_GAME_PROJECT)}>
        Open Street Tennis
      </button>
    </main>
  );
}

function Game() {
  const doc = useSnapshot().document;
  const canvas = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const runtime = useRef<GameRuntime | null>(null);
  // Anything the picture or the rules are made from restarts the game.
  const revision = useMemo(
    () => JSON.stringify([doc.id, doc.scripts, doc.objects, doc.materials, doc.environment, doc.render]),
    [doc],
  );
  const latest = useRef(doc);
  latest.current = doc;

  useEffect(() => {
    const element = document.createElement("canvas");
    element.className = "play-canvas";
    canvas.current!.append(element);
    runtime.current = startGame(element, overlay.current!, latest.current);
    return () => {
      runtime.current?.destroy();
      runtime.current = null;
      element.remove();
    };
  }, [revision]);

  useEffect(() => () => cancelPlayTest(), [doc.id]);

  const pause = useCallback((paused: boolean) => runtime.current?.setPaused(paused), []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || useStudio.getState().modal || useStudio.getState().popover) return;
      const target = event.target as HTMLElement;
      if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      pause(!usePlay.getState().paused);
    };
    // Typing to the agent should not lose you the point.
    const onFocus = (event: FocusEvent) => {
      const target = event.target as HTMLElement;
      if (/^(INPUT|TEXTAREA)$/.test(target.tagName) && usePlay.getState().control !== "agent") pause(true);
    };
    const onHide = () => document.hidden && pause(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("focusin", onFocus);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("focusin", onFocus);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [pause]);

  return (
    <main className="play-body">
      <section className="play-stage">
        <PlayBar runtime={runtime} />
        <div className="play-view" data-testid="play-view">
          <div className="play-canvas-host" ref={canvas} />
          <div className="play-overlay" ref={overlay} />
          <ViewState runtime={runtime} />
        </div>
        <Panels />
      </section>
      <aside className="play-side">
        <PlayTestCard />
        <div className="scope scope-bot">
          <ChatRail />
        </div>
      </aside>
    </main>
  );
}

function ViewState({ runtime }: { runtime: React.RefObject<GameRuntime | null> }) {
  const status = usePlay((s) => s.status);
  const paused = usePlay((s) => s.paused);
  const error = usePlay((s) => s.error);
  if (status === "error") {
    return (
      <div className="play-state" role="alert">
        <p className="play-state-title">The game stopped</p>
        <p className="play-state-detail">{error}</p>
        <button className="btn btn-primary" onClick={() => runtime.current?.restart()}>
          Restart
        </button>
      </div>
    );
  }
  if (status === "loading") return <div className="play-state quiet">Loading the court…</div>;
  if (!paused) return null;
  return (
    <div className="play-state">
      <p className="play-state-title">Paused</p>
      <button
        className="btn btn-primary"
        onClick={(e) => {
          e.currentTarget.blur();
          runtime.current?.setPaused(false);
        }}
      >
        Resume
      </button>
      <p className="play-state-detail">or press Esc</p>
    </div>
  );
}

function Segmented({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly (readonly [string, string, string?])[];
  onChange(value: string): void;
}) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([id, name, title]) => (
        <button
          key={id}
          role="radio"
          aria-checked={value === id}
          className={`seg-btn${value === id ? " active" : ""}`}
          title={title}
          onClick={(e) => {
            e.currentTarget.blur();
            onChange(id);
          }}
        >
          {name}
        </button>
      ))}
    </div>
  );
}

const title = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function PlayBar({ runtime }: { runtime: React.RefObject<GameRuntime | null> }) {
  const control = usePlay((s) => s.control);
  const options = usePlay((s) => s.options);
  const info = usePlay((s) => s.info);
  const paused = usePlay((s) => s.paused);
  const status = usePlay((s) => s.status);
  const fps = usePlay((s) => s.fps);
  const backend = usePlay((s) => s.backend);
  const [publish, setPublish] = useState(false);
  const running = status === "running";

  return (
    <div className="play-bar">
      <button
        className="btn play-run"
        disabled={!running}
        title={paused ? "Start (Esc)" : "Pause (Esc)"}
        onClick={(e) => {
          e.currentTarget.blur();
          runtime.current?.setPaused(!paused);
        }}
      >
        <Icon name={paused ? "play" : "pause"} />
        {paused ? "Start" : "Pause"}
      </button>
      <button
        className="btn btn-ghost"
        disabled={status === "loading"}
        onClick={(e) => {
          e.currentTarget.blur();
          runtime.current?.restart();
        }}
      >
        <Icon name="repeat" />
        Restart
      </button>
      <Segmented label="Who plays" value={control} options={CONTROLS} onChange={(v) => runtime.current?.setControl(v as typeof control)} />
      {Object.entries(info?.options ?? {}).map(([key, option]) => (
        <Segmented
          key={key}
          label={option.label}
          value={options[key] ?? option.default}
          options={option.values.map((v) => [v, title(v)] as const)}
          onChange={(v) => runtime.current?.setOptions({ [key]: v })}
        />
      ))}
      <span className="play-spacer" />
      <span className="play-readout num" aria-label="Frames per second">
        {running && !paused ? `${fps} fps` : "- fps"}
      </span>
      {backend === "webgpu" && <span className="play-readout">WebGPU</span>}
      {backend === "webgl2" && (
        <span className="play-readout warn" title="This browser has no WebGPU. The game runs on WebGL 2, and that build is over the 500 KB budget.">
          WebGL 2 · over 500 KB
        </span>
      )}
      <Popover
        open={publish}
        onClose={() => setPublish(false)}
        trigger={
          <button className="btn" onClick={() => setPublish(!publish)}>
            Publish
          </button>
        }
      >
        <div className="popover-title">Share link</div>
        <div className="popover-note">Publishing to a share link is not available yet. Nothing leaves your computer.</div>
      </Popover>
    </div>
  );
}
