// Still and video export options inside the export dialog.

import { useEffect, useRef, useState } from "react";
import { useSnapshot, useStudio } from "../../store/studio";
import { transport } from "../../transport";
import type { FilmFrame, FilmSettings } from "../../transport/types";
import { usesLiveViewport } from "../../viewport3d/compile";
import {
  exportFrames,
  exportVideo,
  parseBeatMarkers,
  renderStill,
  RESOLUTIONS,
} from "../../viewport3d/export";
import { defaultFilmSettings, filmFrames, filmOmissions } from "../../viewport3d/film";
import { loadAsset } from "../../viewport3d/load";
import { Icon } from "../Icon";
import { Segmented } from "../controls";
import { FilmControls } from "./FilmControls";

interface Progress {
  done: number;
  total: number;
  sample?: { done: number; total: number };
}

const OR = new Intl.ListFormat("en", { type: "disjunction" });
const DENOISED: Record<string, string> = { oidn: "denoised with OIDN", atrous: "denoised with A-Trous" };

function filmStatus({ done, total, sample }: Progress, elapsed: number) {
  if (done >= total) return "Encoding…";
  const at = total > 1 ? `Frame ${done + 1} of ${total}` : "";
  if (!sample) return at ? `${at}, preparing…` : "Preparing…";
  const status = `${at ? `${at}, sample` : "Sample"} ${sample.done} of ${sample.total}`;
  const share = (done + sample.done / sample.total) / total;
  if (elapsed < 5 || share <= 0) return status;
  const left = (elapsed * (1 - share)) / share;
  return `${status} · about ${left < 90 ? `${Math.ceil(left)} s` : `${Math.round(left / 60)} min`} left`;
}

export function VideoExport({ onRendering }: { onRendering(rendering: boolean): void }) {
  const snapshot = useSnapshot();
  const doc = snapshot.document;
  const notify = useStudio((s) => s.notify);
  const set = useStudio((s) => s.set);
  const [size, setSize] = useState(0);
  const [fps, setFps] = useState(doc.timeline.fps);
  const [format, setFormat] = useState<"mp4" | "webm">(transport.canExportMp4 ? "mp4" : "webm");
  const [audioPath, setAudioPath] = useState("");
  const [fadeOutSec, setFadeOutSec] = useState(1.0);
  const [beatsText, setBeatsText] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"fast" | "film">("fast");
  const [film, setFilm] = useState<FilmSettings>(() => defaultFilmSettings(doc));
  const abort = useRef<AbortController | null>(null);
  const started = useRef(0);
  const filming = useRef(false);
  const unavailable = mode === "film" && !transport.film;
  // Closing the dialog leaves nothing to cancel a long render with, so it cancels it.
  useEffect(() => () => void (filming.current && abort.current?.abort()), []);
  const live = usesLiveViewport(doc);
  const rates = [...new Set([doc.timeline.fps, 24, 30, 60])].sort((a, b) => a - b);
  const total = exportFrames(doc, fps).length;
  const name = doc.id;

  const run = async (task: () => Promise<string>) => {
    setBusy(true);
    try {
      notify(await task());
      set({ modal: null });
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), "error");
    }
    filming.current = false;
    onRendering(false);
    setProgress(null);
    setBusy(false);
  };

  /** Runs an export with the chosen render mode, then says what traced a Film one. */
  const render = (frames: number, task: (open: ReturnType<typeof filmFrames> | undefined, signal: AbortSignal) => Promise<string>) => {
    abort.current = new AbortController();
    const signal = abort.current.signal;
    if (mode !== "film" || !transport.film) return run(() => task(undefined, signal));
    filming.current = true;
    onRendering(true);
    started.current = performance.now();
    setProgress({ done: 0, total: frames });
    let traced: FilmFrame | undefined;
    const open = filmFrames(
      transport.film,
      film,
      signal,
      (done, all) => setProgress((p) => p && { ...p, sample: { done, total: all } }),
      (frame) => (traced = frame),
    );
    return run(async () => {
      const saved = await task(open, signal);
      return traced ? `${saved} · traced on ${traced.device}, ${DENOISED[traced.denoiser] ?? "not denoised"}` : saved;
    });
  };

  const still = () =>
    render(1, async (open) => {
      const frame = useStudio.getState().frame;
      const image = await renderStill(doc, frame, RESOLUTIONS[size], loadAsset, open);
      return transport.exportStill(`${name}-frame-${frame}`, image);
    });

  const video = () =>
    render(total, (open, signal) =>
      exportVideo(
        doc,
        name,
        {
          ...RESOLUTIONS[size],
          fps,
          format,
          audioPath: audioPath.trim() || null,
          fadeOutSec,
          beatMarkers: parseBeatMarkers(beatsText),
        },
        transport,
        loadAsset,
        (done, all) => setProgress({ done, total: all }),
        signal,
        open,
      ),
    );

  if (!live) {
    return (
      <p className="dialog-note">
        Frame and video export render the 3D scene. This sample is shown as a picture; start an Empty Studio project to
        build and export a 3D one.
      </p>
    );
  }

  return (
    <section className="video-export" aria-label="Render export">
      <Segmented
        label="Render mode"
        options={["Fast (WebGL)", "Film (Path-Traced)"]}
        value={mode === "fast" ? 0 : 1}
        disabled={busy}
        onChange={(i) => setMode(i === 0 ? "fast" : "film")}
      />
      {mode === "film" && (
        <>
          <FilmControls settings={film} disabled={busy} onChange={(patch) => setFilm((f) => ({ ...f, ...patch }))} />
          {unavailable && (
            <p className="dialog-note">
              Film path traces on this computer's GPU or CPU, so it needs the desktop app. Fast exports work here.
            </p>
          )}
          {filmOmissions(doc).length > 0 && (
            <p className="dialog-note">Film does not draw {OR.format(filmOmissions(doc))} yet. Use Fast to keep them.</p>
          )}
        </>
      )}
      <Segmented label="Size" options={RESOLUTIONS.map((r) => r.label)} value={size} disabled={busy} onChange={setSize} />
      <Segmented
        label="Frame rate"
        options={rates.map((r) => `${r} fps`)}
        value={rates.indexOf(fps)}
        disabled={busy}
        onChange={(i) => setFps(rates[i])}
      />
      <Segmented
        label="Video"
        options={["MP4 · H.264", "WebM"]}
        value={format === "mp4" ? 0 : 1}
        disabled={busy}
        onChange={(i) => setFormat(i === 0 ? "mp4" : "webm")}
      />
      {format === "mp4" && (
        <>
          <div className="export-audio" style={{ display: "grid", gap: 8, marginTop: 8 }}>
            <label style={{ display: "grid", gap: 4, fontSize: "var(--text-sm)" }}>
              <span>Audio track (optional, MP3/WAV/M4A/AAC)</span>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  className="input"
                  type="text"
                  placeholder="Path to audio file (leave empty for silent export)"
                  value={audioPath}
                  disabled={busy}
                  onChange={(e) => setAudioPath(e.target.value)}
                  style={{ flex: 1 }}
                />
                {transport.pickAudioFile && (
                  <button
                    className="btn btn-subtle"
                    disabled={busy}
                    onClick={async () => {
                      const picked = await transport.pickAudioFile?.();
                      if (picked) setAudioPath(picked);
                    }}
                  >
                    Browse
                  </button>
                )}
                {audioPath && (
                  <button className="btn btn-subtle" disabled={busy} onClick={() => setAudioPath("")}>
                    Clear
                  </button>
                )}
              </div>
            </label>
            <div style={{ display: "flex", gap: 8, alignItems: "end" }}>
              <label style={{ display: "grid", gap: 4, fontSize: "var(--text-sm)", flex: 1 }}>
                <span>Beat markers (seconds, comma-separated)</span>
                <input
                  className="input"
                  type="text"
                  placeholder="0, 0.5, 1.0, 2.0"
                  value={beatsText}
                  disabled={busy}
                  onChange={(e) => setBeatsText(e.target.value)}
                />
              </label>
              {doc.timeline.markers.length > 0 && (
                <button
                  className="btn btn-subtle"
                  disabled={busy}
                  onClick={() =>
                    setBeatsText(
                      doc.timeline.markers.map((m) => (m / doc.timeline.fps).toFixed(2)).join(", "),
                    )
                  }
                >
                  Sync timeline
                </button>
              )}
              <label style={{ display: "grid", gap: 4, fontSize: "var(--text-sm)", width: 88 }}>
                <span>Fade out (s)</span>
                <input
                  className="input num"
                  type="number"
                  min={0}
                  max={10}
                  step={0.1}
                  value={fadeOutSec}
                  disabled={busy}
                  onChange={(e) => setFadeOutSec(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
                />
              </label>
            </div>
          </div>
          <p className="dialog-note">
            {transport.canExportMp4
              ? "MP4 is encoded by the ffmpeg installed on this computer (stereo AAC 48 kHz when audio is provided)."
              : "MP4 needs the desktop app and ffmpeg. The browser preview exports WebM."}
          </p>
        </>
      )}
      <div className="export-foot">
        {progress && (
          <div className={`export-progress${filming.current ? " film" : ""}`} role="status">
            <progress
              max={progress.total}
              value={progress.done + (progress.done < progress.total && progress.sample ? progress.sample.done / progress.sample.total : 0)}
            />
            <span className="num">
              {filming.current
                ? filmStatus(progress, (performance.now() - started.current) / 1000)
                : progress.done < progress.total
                  ? `Rendering ${progress.done} / ${progress.total}`
                  : "Encoding…"}
            </span>
            <button className="btn btn-subtle" onClick={() => abort.current?.abort()}>
              Cancel
            </button>
          </div>
        )}
        <div className="export-actions">
          <button className="btn" disabled={busy || unavailable} onClick={still}>
            <Icon name="camera" />
            Export Frame
          </button>
          <button
            className="btn btn-primary"
            disabled={busy || unavailable || (format === "mp4" && !transport.canExportMp4)}
            onClick={video}
          >
            <Icon name="play" />
            Export Video
          </button>
          <span className="num export-length">
            {total} frames · {(total / fps).toFixed(1)} s
          </span>
        </div>
      </div>
    </section>
  );
}
