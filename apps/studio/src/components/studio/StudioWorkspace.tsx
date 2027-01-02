import { SHADING_LABELS } from "../../engine/format";
import type { Shading } from "../../engine/types";
import { selectedObject, useSnapshot, useStudio } from "../../store/studio";
import { BotBar } from "../BotBar";
import { ChatRail } from "../bot/ChatRail";
import { activeCamera } from "../../viewport3d/camera";
import { usesLiveViewport } from "../../viewport3d/compile";
import { Scene } from "../viewport/Scene";
import { Dopesheet } from "./Dopesheet";
import { Inspector } from "./Inspector";
import { Outliner } from "./Outliner";

const SHADING: Shading[] = ["solid", "lit", "path_trace"];

function Viewport() {
  const snapshot = useSnapshot();
  const { render } = snapshot.document;
  const dispatch = useStudio((s) => s.dispatch);
  const live = usesLiveViewport(snapshot.document);
  const camera = activeCamera(snapshot.document);
  const selected = selectedObject(snapshot);
  return (
    <div className="pro-viewport">
      <Scene framing="studio" />
      <div className="vp-vignette" />
      <div className="shading-pills" role="radiogroup" aria-label="Viewport shading">
        {SHADING.map((id) => (
          <button
            key={id}
            role="radio"
            aria-checked={render.shading === id}
            className={`sh-btn${render.shading === id ? " active" : ""}`}
            title={
              id === "path_trace"
                ? "Exports get every effect. On a software GPU the viewport skips them. Rasterised with WebGL 2, not path traced."
                : undefined
            }
            onClick={() => dispatch({ type: "SetRenderParam", param: "shading", value: id })}
          >
            {id === "path_trace" && render.shading === id && <span className="dot-accent" style={{ width: 4.5, height: 4.5 }} />}
            {SHADING_LABELS[id]}
          </button>
        ))}
      </div>
      <div
        className="vp-right-stats"
        title={
          live
            ? "Real-time 3D preview through the active camera. Drag to orbit, double-click to return."
            : "The viewport shows a pre-rendered sample image with live scene adjustments"
        }
      >
        <span>AgX</span>
        <span style={{ color: "var(--ink-3)" }}>·</span>
        <span style={{ color: "var(--success)" }}>{live ? "Live 3D" : "Sample render"}</span>
      </div>
      <div className="vp-cam-bottom">
        {camera?.camera && (
          <>
            <span>{camera.name}</span>
            <span style={{ color: "var(--ink-3)" }}>·</span>
            <span className="num">
              f/{camera.camera.aperture} · ISO {camera.camera.iso}
            </span>
            <span style={{ color: "var(--ink-3)" }}>·</span>
          </>
        )}
        <span style={{ color: "var(--accent-text)" }}>Selected: {selected?.name ?? "nothing"}</span>
      </div>
    </div>
  );
}

function SidePanel() {
  const tab = useStudio((s) => s.editTab);
  const set = useStudio((s) => s.set);
  return (
    <div className="studio-side">
      <div className="side-tabs" role="tablist" aria-label="Side panel">
        {(["properties", "agent"] as const).map((id) => (
          <button key={id} role="tab" aria-selected={tab === id} className={`side-tab${tab === id ? " active" : ""}`} onClick={() => set({ editTab: id })}>
            {id === "agent" ? "Agent" : "Properties"}
          </button>
        ))}
      </div>
      {tab === "properties" ? (
        <Inspector />
      ) : (
        <div className="scope scope-bot">
          <ChatRail />
        </div>
      )}
    </div>
  );
}

export function StudioWorkspace() {
  const tab = useStudio((s) => s.editTab);
  return (
    <div className="scope scope-studio">
      <main className="pro-body">
        <Outliner />
        <section className="center-col">
          <Viewport />
          <Dopesheet />
        </section>
        <SidePanel />
      </main>
      {tab === "properties" && <BotBar />}
    </div>
  );
}
