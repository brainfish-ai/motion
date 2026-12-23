import type { Shading } from "../../engine/types";
import { selectedObject, useSnapshot, useStudio } from "../../store/studio";
import { BotBar } from "../BotBar";
import { Scene } from "../viewport/Scene";
import { Dopesheet } from "./Dopesheet";
import { Inspector } from "./Inspector";
import { Outliner } from "./Outliner";

const SHADING: { id: Shading; label: string }[] = [
  { id: "solid", label: "Solid" },
  { id: "lit", label: "Lit" },
  { id: "path_trace", label: "Path Trace" },
];

function Viewport() {
  const snapshot = useSnapshot();
  const { render, objects } = snapshot.document;
  const dispatch = useStudio((s) => s.dispatch);
  const camera = objects.find((o) => o.camera);
  const selected = selectedObject(snapshot);
  return (
    <div className="pro-viewport">
      <Scene framing="studio" />
      <div className="vp-vignette" />
      <div className="shading-pills" role="radiogroup" aria-label="Viewport shading">
        {SHADING.map((s) => (
          <button
            key={s.id}
            role="radio"
            aria-checked={render.shading === s.id}
            className={`sh-btn${render.shading === s.id ? " active" : ""}`}
            onClick={() => dispatch({ type: "SetRenderParam", param: "shading", value: s.id })}
          >
            {s.id === "path_trace" && render.shading === s.id && (
              <span className="dot-brass" style={{ width: 4.5, height: 4.5 }} />
            )}
            {s.label}
          </button>
        ))}
      </div>
      <div className="vp-right-stats" title="The viewport shows a pre-rendered sample image with live scene adjustments">
        <span className="num">
          {render.path_tracer ? `${render.spp}/${render.max_spp} spp` : "raster preview"}
        </span>
        <span style={{ color: "var(--ink-4)" }}>·</span>
        <span>AgX</span>
        <span style={{ color: "var(--ink-4)" }}>·</span>
        <span style={{ color: "var(--sage)" }}>Sample render</span>
      </div>
      <div className="vp-cam-bottom">
        {camera?.camera && (
          <>
            <span>{camera.name}</span>
            <span style={{ color: "var(--ink-4)" }}>·</span>
            <span className="num">
              f/{camera.camera.aperture} · ISO {camera.camera.iso}
            </span>
            <span style={{ color: "var(--ink-4)" }}>·</span>
          </>
        )}
        <span style={{ color: "var(--brass-bright)" }}>Selected: {selected?.name ?? "nothing"}</span>
      </div>
    </div>
  );
}

export function StudioWorkspace() {
  return (
    <div className="scope scope-studio">
      <main className="pro-body">
        <Outliner />
        <section className="center-col">
          <Viewport />
          <Dopesheet />
        </section>
        <Inspector />
      </main>
      <BotBar />
    </div>
  );
}
