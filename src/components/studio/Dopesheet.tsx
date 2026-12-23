import { useSnapshot, useStudio } from "../../store/studio";
import { Icon } from "../Icon";
import { timecode, Transport, useScrub } from "../Playback";

export function Dopesheet() {
  const snapshot = useSnapshot();
  const { timeline, objects } = snapshot.document;
  const frame = useStudio((s) => s.frame);
  const select = useStudio((s) => s.select);
  const setFrame = useStudio((s) => s.setFrame);
  const scrub = useScrub(timeline.frames);
  const percent = (f: number) => `${(f / timeline.frames) * 100}%`;
  const seconds = Math.round(timeline.frames / timeline.fps);
  const active = snapshot.selection;

  return (
    <div className="timeline">
      <div className="tl-bar">
        <div className="tl-bar-left">
          <span className="tl-title">Dopesheet</span>
          <div className="tl-transport">
            <Transport />
          </div>
          <span className="tl-tc">{timecode(frame, timeline.fps)}</span>
        </div>
        <div className="tl-meta">
          <span>{timeline.fps} fps</span>
          <span style={{ color: "var(--ink-4)" }}>·</span>
          <span>
            Frame {frame} / {timeline.frames}
          </span>
          <span style={{ color: "var(--ink-4)" }}>·</span>
          <span>Bezier Ease</span>
        </div>
      </div>

      <div className="tl-grid">
        <div className="tl-labels">
          <div className="tl-ruler-pad">CHANNEL</div>
          {timeline.tracks.map((track) => {
            const object = objects.find((o) => o.id === track.object);
            const icon = object?.light ? "sun" : object?.camera ? "camera" : "cube";
            const selected = track.object === active;
            return (
              <button key={track.id} className={`tl-track-lbl${selected ? " sel" : ""}`} onClick={() => select(track.object)}>
                <Icon name={icon} style={{ color: selected ? "var(--brass)" : "var(--ink-3)" }} />
                {track.label}
              </button>
            );
          })}
        </div>
        <div
          className="tl-lanes"
          role="slider"
          aria-label="Playhead"
          aria-valuemin={0}
          aria-valuemax={timeline.frames}
          aria-valuenow={frame}
          {...scrub}
        >
          <div className="tl-ruler">
            {Array.from({ length: seconds + 1 }, (_, i) => (
              <span
                key={i}
                className="ruler-mark"
                style={i === seconds ? { right: 6, left: "auto", alignItems: "flex-end" } : { left: percent(i * timeline.fps) }}
              >
                <span>{timecode(i * timeline.fps, timeline.fps)}</span>
                <i className="tick" />
              </span>
            ))}
          </div>
          {timeline.tracks.map((track) => (
            <div key={track.id} className={`tl-lane${track.object === active ? " sel" : ""}`}>
              {track.keys.map((k) => (
                <button
                  key={k.frame}
                  className={`kf${track.object === active && Math.abs(k.frame - frame) < 1 ? " brass" : ""}`}
                  style={{ left: percent(k.frame) }}
                  aria-label={`${track.label} key at frame ${Math.round(k.frame)}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setFrame(k.frame);
                  }}
                />
              ))}
            </div>
          ))}
          <span className="tl-playhead-line" style={{ left: percent(frame) }} />
          <span className="tl-playhead-cap" style={{ left: percent(frame) }} />
        </div>
      </div>
    </div>
  );
}
