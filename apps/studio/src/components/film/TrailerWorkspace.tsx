// A game's Film mode: a trailer cut from play-test moments and path traced.

import { useEffect, useRef, useState } from "react";
import type { SceneDocument } from "../../engine/types";
import { atOnce, shotDocument, traceSize } from "../../film/render";
import { REPLAY_FPS, shotKey } from "../../film/replay";
import { duration as readable, type Quality } from "../../film/quality";
import { cancelTrailerJob, qualityNote, renderTrailer, tracedKey, traceSelected, trailerShots, useTrailer } from "../../film/store";
import type { TrailerShot } from "../../film/shots";
import { useSnapshot } from "../../store/studio";
import { Segmented, Toggle } from "../controls";
import { Icon } from "../Icon";
import { origin, ShotList } from "./ShotList";
import { ShotView } from "./ShotView";

const QUALITIES: Quality[] = ["draft", "final"];

export function TrailerWorkspace() {
  const doc = useSnapshot().document;
  const shots = trailerShots(doc);
  const selected = Math.min(useTrailer((s) => s.selected), Math.max(0, shots.length - 1));
  const shot = shots[selected] ?? null;

  return (
    <div className="scope-film trailer">
      <ShotList doc={doc} />
      <section className="trailer-stage" aria-label="Preview">
        {shot ? (
          <Player key={selected} doc={doc} shot={shot} index={selected} />
        ) : (
          <div className="trailer-view">
            <p className="trailer-note">The selected shot plays here.</p>
          </div>
        )}
        <RenderBar doc={doc} shots={shots} selected={selected} />
      </section>
    </div>
  );
}

/** The shot as an animated document, rebuilt when its replay or framing changes. */
function useShotDocument(doc: SceneDocument, shot: TrailerShot) {
  const [built, setBuilt] = useState<{ key: string; animated: SceneDocument | null; error: string | null } | null>(null);
  const key = shotKey(doc, shot) + JSON.stringify([shot.camera, shot.to]);
  useEffect(() => {
    let stale = false;
    shotDocument(doc, shot, REPLAY_FPS).then(
      (animated) => !stale && setBuilt({ key, animated, error: null }),
      (error: unknown) => !stale && setBuilt({ key, animated: null, error: error instanceof Error ? error.message : String(error) }),
    );
    return () => {
      stale = true;
    };
    // `key` covers everything of `doc` and `shot` that changes the result.
  }, [key]);
  return { animated: built?.animated ?? null, error: built?.error ?? null, loading: built?.key !== key };
}

function Player({ doc, shot, index }: { doc: SceneDocument; shot: TrailerShot; index: number }) {
  const { animated, error, loading } = useShotDocument(doc, shot);
  const quality = useTrailer((s) => s.quality);
  const traced = useTrailer((s) => s.traced[tracedKey(doc, shot, quality)]);
  const live = useTrailer((s) => (s.live?.shot === index ? s.live.image : null));
  const job = useTrailer((s) => s.job);
  const [view, setView] = useState<"preview" | "traced">(traced ? "traced" : "preview");
  const [playing, setPlaying] = useState(true);
  const [seconds, setSeconds] = useState(0);
  const length = shot.duration;
  // A render gets the whole machine.
  const held = !!job && job.kind !== "find";

  useEffect(() => {
    if (traced) setView("traced");
  }, [traced]);

  useEffect(() => {
    if (!playing || held) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const step = Math.min(0.25, Math.max(0, now - last) / 1000);
      last = now;
      setSeconds((t) => (t + step) % length);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, length, held]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.key !== " " || target.closest?.("button, input, select, textarea, [role=switch], [role=radio]")) return;
      // The shot plays, not the scene's timeline.
      event.preventDefault();
      event.stopPropagation();
      setPlaying((on) => !on);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const showTraced = view === "traced" && !!traced;
  const picture = live ?? (showTraced ? traced[Math.min(traced.length - 1, Math.floor((seconds / length) * traced.length))] : null);
  // A preview hidden behind a traced picture is not redrawn.
  const drawn = useRef(0);
  if (!picture) drawn.current = Math.min(seconds, length);

  return (
    <>
      <div className="trailer-view">
        <div className="trailer-frame">
          <ShotView animated={animated} seconds={drawn.current} />
          {picture && <img className="trailer-picture" src={picture} alt={`Path traced picture of ${shot.label}`} />}
          {loading && !picture && <p className="trailer-badge">Replaying</p>}
          {picture && <p className="trailer-badge">Path traced</p>}
        </div>
        {error && <p className="trailer-note">{error}</p>}
      </div>
      <div className="trailer-transport">
        <button type="button" className="btn btn-ghost btn-icon" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause (Space)" : "Play (Space)"} onClick={() => setPlaying((on) => !on)}>
          <Icon name={playing ? "pause" : "play"} />
        </button>
        <input
          type="range"
          aria-label="Position in the shot"
          min={0}
          max={length}
          step={0.01}
          value={Math.min(seconds, length)}
          onChange={(e) => {
            setPlaying(false);
            setSeconds(Number(e.target.value));
          }}
        />
        <span className="trailer-time">
          {Math.min(seconds, length).toFixed(1)} / {length.toFixed(1)} s
        </span>
        <div className="seg" role="radiogroup" aria-label="Picture">
          {(["preview", "traced"] as const).map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={(showTraced ? "traced" : "preview") === option}
              className={`seg-btn${(showTraced ? "traced" : "preview") === option ? " active" : ""}`}
              disabled={option === "traced" && (!traced || !!job)}
              onClick={() => setView(option)}
            >
              {option === "preview" ? "Preview" : "Path traced"}
            </button>
          ))}
        </div>
      </div>
      <p className="trailer-caption">
        <strong>{shot.label}</strong> <span>{origin(shot)}</span>
      </p>
    </>
  );
}

function RenderBar({ doc, shots, selected }: { doc: SceneDocument; shots: TrailerShot[]; selected: number }) {
  const { quality, titles, job, error, traced } = useTrailer();
  const rendering = job && job.kind !== "find" ? job : null;
  const none = shots.length === 0;
  const total = shots.reduce((sum, s) => sum + s.duration, 0);
  const { fps } = traceSize(quality);
  const ready = shots.filter((s) => traced[tracedKey(doc, s, quality)]).length;

  return (
    <div className="trailer-render">
      <div className="trailer-options">
        <Segmented label="Quality" options={["Draft", "Final"]} value={QUALITIES.indexOf(quality)} disabled={!!job} onChange={(i) => useTrailer.setState({ quality: QUALITIES[i]! })} />
        <span className="trailer-hint">{qualityNote(quality)}</span>
        <label className="trailer-switch">
          <span>Title cards</span>
          <Toggle label="Title cards" on={titles} disabled={!!job} onChange={(on) => useTrailer.setState({ titles: on })} />
        </label>
        <div className="trailer-actions">
          <button type="button" className="btn trailer-secondary" disabled={none || !!job} onClick={() => void traceSelected(selected)}>
            Path trace shot
          </button>
          <button type="button" className="btn btn-primary" disabled={none || !!job} onClick={() => void renderTrailer()}>
            <Icon name="film" />
            Render trailer
          </button>
        </div>
      </div>
      {rendering ? (
        <div className="trailer-progress" role="status">
          <span className="trailer-step">{rendering.label}</span>
          <progress max={rendering.total || 1} value={rendering.done} />
          <span className="trailer-count">
            {rendering.done} / {rendering.total}
            {rendering.left !== null && rendering.done < rendering.total && ` · about ${readable(rendering.left)} left`}
          </span>
          <button type="button" className="btn btn-danger" onClick={cancelTrailerJob}>
            Cancel
          </button>
        </div>
      ) : (
        <p className={error ? "trailer-error" : "trailer-hint"} role={error ? "alert" : undefined}>
          {error ??
            (none
              ? "Add shots to render a trailer."
              : `${Math.round(total * fps)} frames to trace on ${atOnce() === 1 ? "one core" : `${atOnce()} cores`}. ${ready ? `${ready} of ${shots.length} shots already traced.` : "Time left shows after the first frame."}`)}
        </p>
      )}
    </div>
  );
}
