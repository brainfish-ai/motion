// Still and video export options inside the export dialog.

import { useRef, useState } from "react";
import { useSnapshot, useStudio } from "../../store/studio";
import { transport } from "../../transport";
import { usesLiveViewport } from "../../viewport3d/compile";
import {
  exportFrames,
  exportVideo,
  parseBeatMarkers,
  renderStill,
  RESOLUTIONS,
} from "../../viewport3d/export";
import { loadAsset } from "../../viewport3d/load";
import { Icon } from "../Icon";
import { Segmented } from "../controls";

export function VideoExport() {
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
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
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
    setProgress(null);
    setBusy(false);
  };

  const still = () =>
    run(async () => {
      const frame = useStudio.getState().frame;
      const image = await renderStill(doc, frame, RESOLUTIONS[size], loadAsset);
      return transport.exportStill(`${name}-frame-${frame}`, image);
    });

  const video = () => {
    abort.current = new AbortController();
    const signal = abort.current.signal;
    return run(() =>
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
      ),
    );
  };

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
      {progress && (
        <div className="export-progress" role="status">
          <progress max={progress.total} value={progress.done} />
          <span className="num">
            {progress.done < progress.total ? `Rendering ${progress.done} / ${progress.total}` : "Encoding…"}
          </span>
          <button className="btn btn-subtle" onClick={() => abort.current?.abort()}>
            Cancel
          </button>
        </div>
      )}
      <div className="export-actions">
        <button className="btn" disabled={busy} onClick={still}>
          <Icon name="camera" />
          Export Frame
        </button>
        <button className="btn btn-primary" disabled={busy || (format === "mp4" && !transport.canExportMp4)} onClick={video}>
          <Icon name="play" />
          Export Video
        </button>
        <span className="num export-length">
          {total} frames · {(total / fps).toFixed(1)} s
        </span>
      </div>
    </section>
  );
}
