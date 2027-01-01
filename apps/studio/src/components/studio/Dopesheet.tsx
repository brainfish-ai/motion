import { useCallback, useState } from "react";
import type { Command, Easing, SceneDocument, SceneObject, Track } from "../../engine/types";
import { selectedObject, useSnapshot, useStudio } from "../../store/studio";
import { evaluate } from "../../viewport3d/timeline";
import { NumberBox } from "../controls";
import { Icon } from "../Icon";
import { timecode, Transport, useScrub, useTimelineKeys } from "../Playback";
import { Popover } from "../Popover";

/** Space at each end of the lanes, so that the first and last keyframes are whole. */
const TRACK_INSET = 12;

const EASINGS: [Easing, string][] = [
  ["ease_in_out", "Ease in-out"],
  ["linear", "Linear"],
  ["ease_in", "Ease in"],
  ["ease_out", "Ease out"],
  ["hold", "Hold"],
];

interface Channel {
  label: string;
  /** Properties keyed together, with their values at the playhead. */
  values: [string, number][];
}

/** What can be keyed on an object, read from the scene as it stands at the playhead. */
export function channels(doc: SceneDocument, object: SceneObject): Channel[] {
  const t = object.transform;
  const xyz = (prefix: string, v: number[]): [string, number][] => ["x", "y", "z"].map((a, i) => [`${prefix}.${a}`, v[i]]);
  const out: Channel[] = [];
  if (object.camera) {
    out.push({ label: "Camera position", values: xyz("cam.pos", t.position) });
    out.push({ label: "Camera target", values: xyz("cam.target", object.camera.target ?? [0, 0, 0]) });
    out.push({ label: "Focal length", values: [["cam.focal_mm", object.camera.focal_mm]] });
    if (object.camera.projection === "orthographic") {
      out.push({ label: "Ortho height", values: [["cam.ortho_height", object.camera.ortho_height ?? 4.5]] });
    }
    return out;
  }
  out.push({ label: "Position", values: xyz("pos", t.position) });
  if (object.light) {
    out.push({ label: "Light intensity", values: [["light.intensity", object.light.intensity]] });
    out.push({ label: "Light colour", values: [["light.kelvin", object.light.kelvin]] });
    return out;
  }
  out.push({ label: "Rotation", values: xyz("rot", t.rotation) });
  out.push({ label: "Scale", values: [["scale", t.scale[0]]] });
  out.push({ label: "Opacity", values: [["opacity", object.opacity ?? 1]] });
  if (object.geometry?.type === "shape") {
    const trim = object.geometry.trim ?? [0, 1];
    out.push({ label: "Trim start", values: [["trim_start", trim[0]]] });
    out.push({ label: "Trim end", values: [["trim_end", trim[1]]] });
    out.push({ label: "Morph", values: [["morph", 0]] });
  }
  if (object.svg) {
    out.push({ label: "Morph", values: [["morph", 0]] });
    out.push({ label: "Bend", values: [["bend", 0]] });
  }
  const material = doc.materials.find((m) => m.id === object.material);
  if (material) {
    out.push({ label: "Roughness", values: [["material.roughness", material.roughness]] });
    out.push({ label: "Metallic", values: [["material.metallic", material.metallic]] });
    out.push({ label: "Opacity", values: [["material.opacity", material.opacity ?? 1]] });
  }
  return out;
}

export function Dopesheet() {
  const snapshot = useSnapshot();
  const doc = snapshot.document;
  const { timeline, objects } = doc;
  const frame = useStudio((s) => s.frame);
  const select = useStudio((s) => s.select);
  const setFrame = useStudio((s) => s.setFrame);
  const dispatch = useStudio((s) => s.dispatch);
  const scrub = useScrub(timeline.frames, TRACK_INSET);
  const keys = useTimelineKeys(timeline.frames, timeline.fps);
  const at = (f: number) => `calc(${TRACK_INSET}px + (100% - ${TRACK_INSET * 2}px) * ${Math.min(1, f / timeline.frames)})`;
  const seconds = Math.floor(timeline.frames / timeline.fps);
  const secondStep = Math.max(1, Math.ceil(seconds / 12));
  const active = snapshot.selection;
  const selected = selectedObject(snapshot);
  const [adding, setAdding] = useState(false);
  const close = useCallback(() => setAdding(false), []);
  const [trackId, setTrackId] = useState<string | null>(null);

  const track = timeline.tracks.find((t) => t.id === trackId);
  const key = track?.keys.find((k) => Math.abs(k.frame - frame) < 0.5);
  const loops = timeline.loop ?? true;

  const addKey = (channel: Channel) => {
    setAdding(false);
    if (!selected) return;
    const group = `key-${selected.id}-${frame}-${Date.now()}`;
    void (async () => {
      for (const [property, value] of channel.values) {
        const command: Command = { type: "SetKeyframe", object_id: selected.id, property, frame, value };
        if (await dispatch(command, group)) return;
      }
      const made = useStudio
        .getState()
        .snapshot?.document.timeline.tracks.find((t) => t.object === selected.id && t.property === channel.values[0][0]);
      setTrackId(made?.id ?? null);
    })();
  };

  const remove = (from: Track, at: number) => void dispatch({ type: "DeleteKeyframe", track_id: from.id, frame: at });

  const evaluated = selected ? evaluate(doc, frame) : null;
  const options = selected && evaluated ? channels(evaluated, evaluated.objects.find((o) => o.id === selected.id)!) : [];

  return (
    <div
      className="timeline"
      onKeyDown={(e) => {
        const typing = (e.target as HTMLElement).tagName === "INPUT";
        if ((e.key === "Delete" || e.key === "Backspace") && !typing && track && key) {
          e.preventDefault();
          remove(track, key.frame);
        }
      }}
    >
      <div className="tl-bar">
        <div className="tl-bar-left">
          <span className="tl-title">Dopesheet</span>
          <div className="tl-transport">
            <Transport />
          </div>
          <span className="tl-tc">{timecode(frame, timeline.fps)}</span>
          <Popover
            open={adding}
            onClose={close}
            align="left"
            above
            trigger={
              <button
                className="btn btn-subtle tl-add"
                disabled={!selected || selected.locked || selected.kind === "root"}
                title={selected ? `Add a key for ${selected.name} at this frame` : "Select an object to key it"}
                onClick={() => setAdding(!adding)}
              >
                <Icon name="plus" />
                Key
              </button>
            }
          >
            <div className="popover-title">Key {selected?.name} at frame {frame}</div>
            {options.map((channel) => (
              <button key={channel.label} className="menu-item" onClick={() => addKey(channel)}>
                {channel.label}
              </button>
            ))}
          </Popover>
          <button
            className="btn btn-ghost btn-icon"
            aria-label="Delete key"
            title="Delete the selected key"
            disabled={!key}
            onClick={() => track && key && remove(track, key.frame)}
          >
            <Icon name="trash" />
          </button>
          <select
            className="tl-easing"
            aria-label="Key easing"
            disabled={!key}
            value={key?.easing ?? "ease_in_out"}
            onChange={(e) =>
              track &&
              key &&
              void dispatch({
                type: "SetKeyframe",
                track_id: track.id,
                object_id: track.object,
                property: track.property,
                frame: key.frame,
                value: key.value,
                easing: e.target.value as Easing,
              })
            }
          >
            {EASINGS.map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <div className="tl-meta">
          <span className="tl-field">
            <NumberBox
              label="Timeline FPS"
              value={timeline.fps}
              decimals={0}
              step={1}
              min={1}
              max={120}
              suffix=" fps"
              onCommit={(fps) => void dispatch({ type: "SetTimeline", fps: Math.round(fps) })}
            />
          </span>
          <span className="tl-field">
            <NumberBox
              label="Duration in seconds"
              value={timeline.frames / timeline.fps}
              decimals={2}
              step={0.5}
              min={1 / timeline.fps}
              max={3600 / timeline.fps}
              suffix=" s"
              onCommit={(s) => void dispatch({ type: "SetTimeline", frames: Math.max(1, Math.round(s * timeline.fps)) })}
            />
          </span>
          <button
            className="btn btn-ghost btn-icon"
            aria-label="Loop timeline"
            aria-pressed={loops}
            title={loops ? "Loops" : "Plays once"}
            style={loops ? undefined : { opacity: 0.4 }}
            onClick={() => void dispatch({ type: "SetTimeline", loop: !loops })}
          >
            <Icon name="repeat" />
          </button>
          <span>
            {doc.shots?.length ? `${doc.shots.length} shot${doc.shots.length === 1 ? "" : "s"} · ` : ""}
            Frame {frame} / {timeline.frames}
          </span>
        </div>
      </div>

      <div className="tl-grid">
        <div className="tl-labels">
          <div className="tl-ruler-pad">CHANNEL</div>
          {timeline.tracks.map((track) => {
            const baseId = track.object.split("#")[0];
            const object = objects.find((o) => o.id === baseId);
            const icon = object?.light
              ? "sun"
              : object?.camera
                ? "camera"
                : object?.svg
                  ? "svg"
                  : object?.text
                    ? "type"
                    : object?.geometry?.type === "shape"
                      ? "shape"
                      : "cube";
            const selected = baseId === active;
            // Long object names truncate; the channel stays readable.
            const [name, channel] =
              object && track.label.startsWith(`${object.name}.`)
                ? [object.name, track.label.slice(object.name.length).replace(/^\.cam\./, ".")]
                : [track.label, ""];
            return (
              <button
                key={track.id}
                className={`tl-track-lbl${selected ? " sel" : ""}${track.id === trackId ? " picked" : ""}`}
                title={track.label}
                onClick={() => {
                  setTrackId(track.id);
                  void select(baseId);
                }}
              >
                <Icon name={icon} style={{ color: selected ? "var(--accent-text)" : "var(--ink-3)" }} />
                <span className="tl-name">
                  <span>{name}</span>
                  {channel && <b>{channel}</b>}
                </span>
              </button>
            );
          })}
        </div>
        <div className="tl-lanes" {...scrub}>
          <div className="tl-ruler" role="slider" aria-label="Playhead" {...keys}>
            {Array.from({ length: Math.floor(seconds / secondStep) + 1 }, (_, i) => i * secondStep).map((s) => (
              <span
                key={s}
                className="ruler-mark"
                style={
                  s * timeline.fps === timeline.frames
                    ? { right: TRACK_INSET, left: "auto", alignItems: "flex-end" }
                    : { left: at(s * timeline.fps) }
                }
              >
                <span>{timecode(s * timeline.fps, timeline.fps)}</span>
                <i className="tick" />
              </span>
            ))}
            <span className="tl-playhead-cap" style={{ left: at(frame) }} />
          </div>
          {timeline.tracks.map((track) => (
            <div key={track.id} className={`tl-lane${track.object === active ? " sel" : ""}`}>
              {track.keys.map((k) => (
                <button
                  key={k.frame}
                  className={`kf${track.object === active && Math.abs(k.frame - frame) < 1 ? " on" : ""}${k.easing === "hold" ? " hold" : ""}`}
                  style={{ left: at(k.frame) }}
                  data-frame={k.frame}
                  data-track={track.id}
                  aria-label={`${track.label} key at frame ${Math.round(k.frame)}`}
                  onPointerDown={() => {
                    setTrackId(track.id);
                    void select(track.object);
                  }}
                  // Pointer presses are handled by the lanes; this is for the keyboard.
                  onClick={(e) => {
                    if (e.detail !== 0) return;
                    setTrackId(track.id);
                    setFrame(k.frame);
                  }}
                />
              ))}
            </div>
          ))}
          {!timeline.tracks.length && (
            <div className="tl-empty">No keys yet. Select an object, move the playhead and press + Key.</div>
          )}
          <span className="tl-playhead-line" style={{ left: at(frame) }} />
        </div>
      </div>
    </div>
  );
}
