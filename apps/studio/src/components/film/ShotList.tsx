import { useEffect, useRef } from "react";
import type { SceneDocument } from "../../engine/types";
import { buildShotList, editShot, setShots, trailerShots, useTrailer } from "../../film/store";
import { MAX_SECONDS, MIN_SECONDS, moveItem, PRESET_LABELS, PRESETS, toShot, type Preset, type TrailerShot } from "../../film/shots";
import { NumberBox } from "../controls";
import { Icon } from "../Icon";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function origin(shot: TrailerShot): string {
  const { source } = shot;
  return source ? `${capital(source.skill)} run ${source.seed} at ${clock(source.time)}` : "Added by hand";
}

export function ShotList({ doc }: { doc: SceneDocument }) {
  const shots = trailerShots(doc);
  const selected = Math.min(useTrailer((s) => s.selected), Math.max(0, shots.length - 1));
  const job = useTrailer((s) => s.job);
  const busy = !!job;
  const total = shots.reduce((sum, s) => sum + s.duration, 0);
  const active = useRef<HTMLLIElement>(null);
  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which is not a cleanup.
    active.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const save = (next: TrailerShot[], select: number) => {
    useTrailer.setState({ selected: Math.max(0, Math.min(select, next.length - 1)) });
    void setShots(next.map(toShot));
  };

  return (
    <aside className="trailer-list" aria-label="Shot list">
      <header>
        <h2>Shots</h2>
        {shots.length > 0 && (
          <span className="trailer-sum">
            {shots.length} · {total.toFixed(1)} s
          </span>
        )}
      </header>

      {shots.length === 0 ? (
        <div className="trailer-none">
          <p className="trailer-none-title">No shots yet</p>
          <p>Cut a trailer from play-test moments. With no play-test yet, the agent plays a few runs first.</p>
          {job?.kind === "find" ? (
            <Finding />
          ) : (
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void buildShotList()}>
              Find moments
            </button>
          )}
        </div>
      ) : (
        <>
          <ol>
            {shots.map((shot, i) => (
              <li key={`${i}-${shot.label}`} ref={i === selected ? active : undefined} className={i === selected ? "on" : ""}>
                <button type="button" className="trailer-pick" aria-current={i === selected} onClick={() => useTrailer.setState({ selected: i })}>
                  <span className="trailer-index">{i + 1}</span>
                  <span className="trailer-name">{shot.label}</span>
                  <span className="trailer-origin">
                    {origin(shot)} · {shot.duration.toFixed(1)} s
                  </span>
                </button>
                {i === selected && (
                  <div className="trailer-edit">
                    <label className="trailer-field">
                      <span>Camera</span>
                      <select value={shot.preset} disabled={busy || !shot.source} onChange={(e) => void editShot(i, { preset: e.target.value as Preset })}>
                        {PRESETS.map((preset) => (
                          <option key={preset} value={preset}>
                            {PRESET_LABELS[preset]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="trailer-field">
                      <span>Length</span>
                      <NumberBox
                        label="Shot length in seconds"
                        value={shot.duration}
                        decimals={1}
                        step={0.1}
                        suffix=" s"
                        min={MIN_SECONDS}
                        max={MAX_SECONDS}
                        disabled={busy}
                        onCommit={(duration) => void editShot(i, { duration: Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, duration)) })}
                      />
                    </div>
                    <div className="trailer-order">
                      <button type="button" className="btn btn-ghost btn-icon" aria-label="Move up" title="Move up" disabled={busy || i === 0} onClick={() => save(moveItem(shots, i, i - 1), i - 1)}>
                        <Icon name="chevronDown" style={{ transform: "rotate(180deg)" }} />
                      </button>
                      <button type="button" className="btn btn-ghost btn-icon" aria-label="Move down" title="Move down" disabled={busy || i === shots.length - 1} onClick={() => save(moveItem(shots, i, i + 1), i + 1)}>
                        <Icon name="chevronDown" />
                      </button>
                      <button type="button" className="btn btn-ghost btn-icon" aria-label="Remove shot" title="Remove shot" disabled={busy} onClick={() => save(shots.filter((_, n) => n !== i), i)}>
                        <Icon name="trash" />
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ol>
          <footer>
            {job?.kind === "find" ? (
              <Finding />
            ) : (
              <button type="button" className="btn btn-ghost" disabled={busy} title="Replaces this list. Undo brings it back." onClick={() => void buildShotList()}>
                Cut again from moments
              </button>
            )}
          </footer>
        </>
      )}
    </aside>
  );
}

function Finding() {
  const job = useTrailer((s) => s.job)!;
  return (
    <div className="trailer-finding" role="status">
      <span>
        {job.label}
        {job.total > 0 && `, run ${job.done + 1} of ${job.total}`}
      </span>
      <progress max={job.total || undefined} value={job.total ? job.done : undefined} />
    </div>
  );
}
