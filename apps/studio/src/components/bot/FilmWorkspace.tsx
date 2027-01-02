import { SHADING_LABELS } from "../../engine/format";
import type { Shading } from "../../engine/types";
import { useSnapshot, useStudio, type Tool } from "../../store/studio";
import { Icon, type IconName } from "../Icon";
import { PlaybackStrip } from "../Playback";
import { activeCamera } from "../../viewport3d/camera";
import { usesLiveViewport } from "../../viewport3d/compile";
import { Scene } from "../viewport/Scene";
import { AxisWidget } from "../viewport/AxisWidget";
import { canDrag } from "../viewport/drag";
import { ChatRail } from "./ChatRail";

const TOOLS: { id: Tool; icon: IconName; label: string }[] = [
  { id: "select", icon: "pointer", label: "Select (V)" },
  { id: "move", icon: "move", label: "Move (G)" },
  { id: "rotate", icon: "rotate", label: "Rotate (R)" },
  { id: "scale", icon: "scale", label: "Scale (S)" },
];

const NEXT_SHADING: Record<Shading, Shading> = { path_trace: "solid", solid: "lit", lit: "path_trace" };

function Toolbar() {
  const { document: doc, selection } = useSnapshot();
  const { render, verify_asset: hasSheet } = doc;
  const tool = useStudio((s) => s.tool);
  const set = useStudio((s) => s.set);
  const dispatch = useStudio((s) => s.dispatch);
  const selected = doc.objects.find((o) => o.id === selection);
  const fixed = !!selected && !canDrag(doc, selected);
  return (
    <div className="vp-toolbar" role="toolbar" aria-label="Viewport tools">
      {TOOLS.map((t) => {
        const off = fixed && t.id !== "select";
        return (
          <button
            key={t.id}
            className={`tool-btn${tool === t.id && !off ? " active" : ""}`}
            title={off && !usesLiveViewport(doc) ? `${t.label}: ${selected.name} can’t be dragged on the sample image` : t.label}
            aria-label={t.label}
            aria-pressed={tool === t.id}
            disabled={off}
            onClick={() => set({ tool: t.id })}
          >
            <Icon name={t.icon} size="sm" />
          </button>
        );
      })}
      <span className="tb-sep" />
      {hasSheet && (
        <button className="tool-btn" onClick={() => set({ modal: "fourview" })}>
          <Icon name="grid4" />
          4-View
        </button>
      )}
      <button
        className="tool-btn accent-pill"
        title="Cycle viewport shading"
        onClick={() => dispatch({ type: "SetRenderParam", param: "shading", value: NEXT_SHADING[render.shading] })}
      >
        {SHADING_LABELS[render.shading]}
      </button>
    </div>
  );
}

export function FilmWorkspace() {
  const { document: doc } = useSnapshot();
  const live = usesLiveViewport(doc);
  const camera = activeCamera(doc);
  const focal = camera?.camera?.focal_mm ?? 50;
  return (
    <div className="scope scope-bot">
    <main className="workspace">
      <section className="viewport-col">
        <div className="vp-frame">
          <Scene framing="bot" />
          <div className="vp-vignette" />
          {camera?.camera && (
            <div className="vp-cam-chip">
              <Icon name="camera" />
              <strong>{camera.name.replace(/_\d+mm$/, "")}</strong>
              <span style={{ color: "var(--ink-3)" }}>·</span>
              <span className="num" style={{ fontSize: "var(--text-xs)" }}>
                {camera.camera.projection === "orthographic"
                  ? `ortho ${(camera.camera.ortho_height ?? 4.5).toFixed(1)}`
                  : `${focal}mm f/${camera.camera.aperture}`}
              </span>
            </div>
          )}
          <Toolbar />
          <div className="vp-stats-bar">
            <AxisWidget />
            <div className="vp-readout">
              <span>{camera?.camera?.projection === "orthographic" ? "Orthographic" : "Perspective"}</span>
              <span className="sep">·</span>
              <span>
                {camera?.camera?.projection === "orthographic"
                  ? `h=${(camera.camera.ortho_height ?? 4.5).toFixed(1)}`
                  : `${focal}mm`}
              </span>
              <span className="sep">·</span>
              <span>{doc.objects.length} objects</span>
              <span className="sep">·</span>
              <span>{live ? "Live 3D" : `${(doc.tris / 1000).toFixed(1)}k tris`}</span>
            </div>
          </div>
          <div
            className="vp-live-badge"
            title={
              live
                ? "Real-time 3D preview through the active camera. Drag to orbit, double-click to return."
                : "The viewport shows a pre-rendered sample image with live scene adjustments"
            }
          >
            <span>{live ? "AgX · Live 3D" : "AgX · Sample render"}</span>
          </div>
        </div>
        <PlaybackStrip />
      </section>
      <ChatRail />
    </main>
    </div>
  );
}
