import { useEffect, useRef, useState } from "react";
import { kb, type Budget } from "../../publish/budget";
import { portalBuild, slugOf, webBuild } from "../../publish/build";
import { blockedReason, CHECK_TITLES, type CheckResult, type CheckStatus } from "../../publish/checks";
import { loadPlayer } from "../../publish/player";
import { controlsOf, COVER, describe, renderCover } from "../../publish/portal";
import { emptyReview, reviewGame, type Review } from "../../publish/run";
import { isGame } from "../../play/scripts";
import { useStudio } from "../../store/studio";
import { download } from "../../transport/preview";
import { Icon } from "../Icon";
import { useModalLayer } from "../useModalLayer";

const ORDER = ["secrets", "licences", "size", "speed", "winnable"] as const;

const STATUS: Record<CheckStatus, { label: string; dot: string }> = {
  running: { label: "Checking", dot: "dot-muted publish-pulse" },
  pass: { label: "Passed", dot: "dot-success" },
  warn: { label: "Warning", dot: "dot-warning" },
  fail: { label: "Failed", dot: "dot-danger" },
};

function SizeBar({ budget }: { budget: Budget | null }) {
  const scale = budget ? Math.max(budget.total, budget.limit) : 1;
  return (
    <section className="publish-card" aria-labelledby="publish-size">
      <div className="publish-card-head">
        <h3 id="publish-size">Download size</h3>
        {budget && (
          <span className={`publish-total${budget.over ? " over" : ""}`}>
            {kb(budget.total)} <span>of {kb(budget.limit)}</span>
          </span>
        )}
      </div>
      <div
        className="publish-bar"
        role="meter"
        aria-label="Download size against the budget"
        aria-valuemin={0}
        aria-valuemax={budget?.limit ?? 0}
        aria-valuenow={Math.min(budget?.total ?? 0, budget?.limit ?? 0)}
        aria-valuetext={budget ? `${kb(budget.total)} of ${kb(budget.limit)}` : "Measuring"}
      >
        {budget?.parts.map((part) => (
          <span key={part.id} className={`publish-seg seg-${part.id}`} style={{ width: `${(part.bytes / scale) * 100}%` }} title={`${part.label}: ${kb(part.bytes)}`} />
        ))}
      </div>
      {budget ? (
        <>
          <ul className="publish-legend">
            {budget.parts.map((part) => (
              <li key={part.id}>
                <i className={`seg-${part.id}`} />
                <span>{part.label}</span>
                <b>{kb(part.bytes)}</b>
              </li>
            ))}
          </ul>
          <p className="publish-note">What a browser with WebGPU downloads. Player files are measured with brotli, project files with gzip.</p>
          <p className="publish-note warning">Browsers without WebGPU also download a {kb(budget.webgl2Extra)} WebGL 2 renderer.</p>
        </>
      ) : (
        <p className="publish-note">Measured once the build is ready.</p>
      )}
    </section>
  );
}

function Check({ check }: { check: CheckResult }) {
  const status = STATUS[check.status];
  return (
    <li className={`publish-check ${check.status}`}>
      <i className={status.dot} aria-hidden="true" />
      <div>
        <div className="publish-check-head">
          <h4>{CHECK_TITLES[check.id]}</h4>
          <span>{status.label}</span>
        </div>
        <p>{check.detail}</p>
        {check.evidence.length > 0 && (
          <details key={check.status} open={check.status === "fail"}>
            <summary>Evidence</summary>
            <ul>
              {check.evidence.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </li>
  );
}

function useReview() {
  const doc = useStudio((s) => s.snapshot!.document);
  const turns = useStudio((s) => s.snapshot!.turns);
  const [review, setReview] = useState<Review>(emptyReview);
  const [attempt, setAttempt] = useState(0);
  const steps = useRef(turns);
  steps.current = turns;
  useEffect(() => {
    if (!isGame(doc)) return;
    const abort = new AbortController();
    setReview(emptyReview());
    void reviewGame(doc, steps.current.flatMap((t) => t.assets ?? []), abort.signal, setReview);
    return () => abort.abort();
  }, [doc, attempt]);
  return { doc, review, again: () => setAttempt((n) => n + 1) };
}

export function PublishScreen() {
  const ref = useRef<HTMLDivElement>(null);
  const close = () => useStudio.setState({ modal: null });
  useModalLayer(ref, close);
  const { doc, review, again } = useReview();
  const { checks, manifest, build, info, playTest } = review;
  const game = isGame(doc);

  const [description, setDescription] = useState<string | null>(null);
  const [busy, setBusy] = useState<"web" | "portal" | null>(null);
  const [outcome, setOutcome] = useState<{ text: string; failed?: boolean } | null>(null);
  const [copied, setCopied] = useState(false);

  const title = info?.title ?? doc.name;
  const slug = slugOf(title);
  const link = `https://play.motionsdk.dev/${slug}`;
  const controls = info ? controlsOf(info.actions) : [];
  const about = description ?? (info ? describe(title, info.actions) : "");
  const list = ORDER.map((id) => checks[id]);
  const blocked = blockedReason(list);
  const ready = !blocked && !!build && !!manifest && !!info;

  const save = async (kind: "web" | "portal") => {
    if (!build || !manifest || !info) return;
    setBusy(kind);
    setOutcome({ text: "Collecting the player" });
    try {
      const player = await loadPlayer(manifest);
      let bytes: Uint8Array<ArrayBuffer>;
      if (kind === "web") {
        bytes = await webBuild(build.files, player);
      } else {
        setOutcome({ text: "Rendering the cover image" });
        const cover = await renderCover(doc, playTest);
        const size = { ...COVER, downloadBytes: build.budget.total };
        bytes = await portalBuild(build.files, player, { title, description: about, controls, orientation: "landscape", size, cover: "cover.png" }, cover);
      }
      const name = `${slug}-${kind}.zip`;
      download(name, new Blob([bytes], { type: "application/zip" }));
      setOutcome({ text: `Saved ${name} (${kb(bytes.length)})` });
    } catch (error) {
      setOutcome({ text: error instanceof Error ? error.message : String(error), failed: true });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="scope-publish">
      <div className="publish-backdrop">
        <div className="publish-sheet" role="dialog" aria-modal="true" aria-labelledby="publish-title" tabIndex={-1} ref={ref}>
          <header className="publish-head">
            <div>
              <h2 id="publish-title">Publish {title}</h2>
              <p>Check the build, then export it for any static host or a game portal.</p>
            </div>
            <div className="publish-head-actions">
              {game && (
                <button className="btn btn-ghost" onClick={again} disabled={busy !== null}>
                  <Icon name="repeat" />
                  Check again
                </button>
              )}
              <button className="btn btn-ghost btn-icon" aria-label="Close" onClick={close}>
                <Icon name="close" size="sm" />
              </button>
            </div>
          </header>
          {!game ? (
            <p className="publish-empty">Publish is for games. This project's main script does not call defineGame.</p>
          ) : (
            <div className="publish-body">
              <div className="publish-column">
                <SizeBar budget={build?.budget ?? null} />
                <section className="publish-card" aria-labelledby="publish-checks">
                  <div className="publish-card-head">
                    <h3 id="publish-checks">Before you publish</h3>
                  </div>
                  <ul className="publish-checks">
                    {list.map((check) => (
                      <Check key={check.id} check={check} />
                    ))}
                  </ul>
                </section>
              </div>
              <div className="publish-column">
                <section className="publish-card" aria-labelledby="publish-export">
                  <div className="publish-card-head">
                    <h3 id="publish-export">Export</h3>
                  </div>
                  <p className="publish-note">
                    A ZIP with the game at its root and relative paths. The portal ZIP adds a description, controls and a cover image.
                  </p>
                  <label className="publish-field">
                    <span>Portal description</span>
                    <textarea className="input" rows={3} maxLength={400} value={about} onChange={(e) => setDescription(e.target.value)} />
                  </label>
                  <div className="publish-actions">
                    <button className="btn btn-primary" disabled={!ready || busy !== null} onClick={() => void save("web")}>
                      <Icon name="download" />
                      Web build
                    </button>
                    <button className="btn" disabled={!ready || busy !== null} onClick={() => void save("portal")}>
                      <Icon name="download" />
                      Portal ZIP
                    </button>
                  </div>
                  {blocked && <p className={`publish-note${list.some((c) => c.status === "fail") ? " danger" : ""}`}>{blocked}</p>}
                  <p className={`publish-note${outcome?.failed ? " danger" : ""}`} role="status">
                    {outcome?.text}
                  </p>
                </section>
                <section className="publish-card" aria-labelledby="publish-link">
                  <div className="publish-card-head">
                    <h3 id="publish-link">Share link</h3>
                    <span className="publish-chip">Not hosted yet</span>
                  </div>
                  <div className="publish-link">
                    <code>{link}</code>
                    <button
                      className="btn"
                      onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true), () => setCopied(false))}
                    >
                      {copied ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <p className="publish-note">Reserved for hosting that is not live. Nothing is uploaded; put the web build on your own host to share it today.</p>
                </section>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
