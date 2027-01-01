import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { useSnapshot, useStudio } from "../store/studio";
import { Icon } from "./Icon";

/** `SS:FF`, matching the timeline's frame-accurate readout. */
export function timecode(frame: number, fps: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(frame / fps))}:${pad(Math.round(frame % fps))}`;
}

export function usePlaybackClock() {
  const playing = useStudio((s) => s.playing);
  const timeline = useStudio((s) => s.snapshot?.document.timeline);
  const fps = timeline?.fps ?? 24;
  const frames = timeline?.frames ?? 1;
  const timelineLoops = timeline?.loop ?? true;
  useEffect(() => {
    if (!playing) return;
    let handle = 0;
    let last = performance.now();
    let position = useStudio.getState().frame;
    const tick = (now: number) => {
      const state = useStudio.getState();
      // A scrub during playback moves the playhead; continue from there.
      if (Math.abs(state.frame - Math.round(position)) > 1) position = state.frame;
      position += ((now - last) / 1000) * fps;
      last = now;
      if (position >= frames) {
        if (!state.loop || !timelineLoops) {
          useStudio.setState({ playing: false, frame: frames });
          return;
        }
        position %= frames;
      }
      state.setFrame(position);
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [playing, fps, frames, timelineLoops]);
}

export function togglePlayback() {
  const { playing, frame, snapshot } = useStudio.getState();
  const frames = snapshot?.document.timeline.frames ?? 0;
  useStudio.setState({ playing: !playing, ...(!playing && frame >= frames ? { frame: 0 } : {}) });
}

/**
 * Pointer handlers that turn a horizontal strip into a frame scrubber, with `inset` pixels unused
 * at each end. Pressing on a `data-frame` child snaps to that frame until the pointer is dragged.
 */
export function useScrub(frames: number, inset = 0) {
  const setFrame = useStudio((s) => s.setFrame);
  const snappedAt = useRef<number | null>(null);
  const seek = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setFrame(((event.clientX - box.left - inset) / (box.width - inset * 2)) * frames);
  };
  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      event.currentTarget.setPointerCapture(event.pointerId);
      const key = (event.target as Element).closest<HTMLElement>("[data-frame]");
      snappedAt.current = key ? event.clientX : null;
      if (key) setFrame(Number(key.dataset.frame));
      else seek(event);
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      if (snappedAt.current !== null && Math.abs(event.clientX - snappedAt.current) < 4) return;
      snappedAt.current = null;
      seek(event);
    },
  };
}

/** Keyboard access for a timeline slider: arrows step a frame, with Shift ten; Page keys a second. */
export function useTimelineKeys(frames: number, fps: number) {
  const frame = useStudio((s) => s.frame);
  const setFrame = useStudio((s) => s.setFrame);
  return {
    tabIndex: 0,
    "aria-valuemin": 0,
    "aria-valuemax": frames,
    "aria-valuenow": frame,
    "aria-valuetext": `${timecode(frame, fps)}, frame ${frame} of ${frames}`,
    onKeyDown(event: KeyboardEvent) {
      const step = event.shiftKey ? 10 : 1;
      const moves: Record<string, number> = {
        ArrowLeft: frame - step,
        ArrowDown: frame - step,
        ArrowRight: frame + step,
        ArrowUp: frame + step,
        PageDown: frame - fps,
        PageUp: frame + fps,
        Home: 0,
        End: frames,
      };
      if (event.key === " ") togglePlayback();
      else if (event.key in moves) setFrame(moves[event.key]);
      else return;
      event.preventDefault();
    },
  };
}

export function Transport({ loopButton }: { loopButton?: boolean }) {
  const playing = useStudio((s) => s.playing);
  const loop = useStudio((s) => s.loop);
  const frames = useStudio((s) => s.snapshot?.document.timeline.frames ?? 0);
  const markers = useStudio((s) => s.snapshot?.document.timeline.markers);
  const tracks = useStudio((s) => s.snapshot?.document.timeline.tracks);
  const set = useStudio((s) => s.set);
  const jump = (direction: 1 | -1) => () => {
    const { frame, setFrame } = useStudio.getState();
    const keyed = tracks?.flatMap((t) => t.keys.map((k) => k.frame)) ?? [];
    const points = [...new Set([0, ...(markers ?? []), ...keyed, frames].map(Math.round))].sort((a, b) => a - b);
    const next =
      direction > 0 ? points.find((p) => p > frame) : [...points].reverse().find((p) => p < frame);
    setFrame(next ?? (direction > 0 ? frames : 0));
  };
  return (
    <>
      <button className="tr-btn" aria-label="Previous keyframe" onClick={jump(-1)}>
        <Icon name="skipBack" />
      </button>
      <button className="tr-btn play" aria-label={playing ? "Pause" : "Play"} onClick={togglePlayback}>
        <Icon name={playing ? "pause" : "play"} />
      </button>
      <button className="tr-btn" aria-label="Next keyframe" onClick={jump(1)}>
        <Icon name="skipFwd" />
      </button>
      {loopButton && (
        <button
          className="tr-btn"
          aria-label="Loop"
          aria-pressed={loop}
          title={loop ? "Looping" : "Play once"}
          onClick={() => set({ loop: !loop })}
          style={loop ? undefined : { opacity: 0.4 }}
        >
          <Icon name="repeat" />
        </button>
      )}
    </>
  );
}

export function PlaybackStrip() {
  const { timeline } = useSnapshot().document;
  const frame = useStudio((s) => s.frame);
  const scrub = useScrub(timeline.frames);
  const keys = useTimelineKeys(timeline.frames, timeline.fps);
  const percent = (f: number) => `${(f / timeline.frames) * 100}%`;
  return (
    <div className="playback-strip">
      <div className="transport">
        <Transport loopButton />
      </div>
      <span className="timecode">{timecode(frame, timeline.fps)}</span>
      <div
        className="scrubber-wrap"
        role="slider"
        aria-label="Timeline"
        {...keys}
        {...scrub}
      >
        <div className="scrubber-track">
          <div className="scrubber-fill" style={{ width: percent(frame) }} />
          {timeline.markers.map((m) => (
            <span key={m} className={`kf-tick${Math.abs(m - frame) < 1 ? " active" : ""}`} style={{ left: percent(m) }} />
          ))}
          <span className="playhead" style={{ left: percent(frame) }} />
        </div>
      </div>
      <span className="timecode-total">{timecode(timeline.frames, timeline.fps)}</span>
      <div className="strip-meta">
        <span>{timeline.fps} fps</span>
        <span style={{ color: "var(--ink-3)" }}>·</span>
        <span>{timeline.frames} f</span>
      </div>
    </div>
  );
}
