import { useEffect, useState } from "react";
import { modelName, providerOf } from "../../agent/routing";
import type { AssetStatus, AssetStep } from "../../engine/types";
import { useStudio } from "../../store/studio";
import { transport } from "../../transport";
import { Icon } from "../Icon";

const STATUS: Record<AssetStatus, { label: string; tone: "pass" | "warn" | "fail" }> = {
  generated: { label: "Generated", tone: "pass" },
  cached: { label: "From cache", tone: "pass" },
  needs_key: { label: "Key needed", tone: "warn" },
  failed: { label: "Not generated", tone: "fail" },
};

const KIND_NAMES: Record<AssetStep["kind"], string> = {
  albedo: "Albedo map",
  normal: "Normal map",
  roughness: "Roughness map",
  metallic: "Metallic map",
  detail: "Detail map",
  texture: "Texture",
  sky: "360° sky",
  decal: "Decal",
  concept: "Concept sheet",
};

function cost(step: AssetStep) {
  if (step.status === "cached") return "$0.00";
  if (step.cost_usd === null) return step.path ? "Cost not reported" : null;
  return `$${step.cost_usd.toFixed(step.cost_usd < 0.01 ? 4 : 3)}`;
}

const latency = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

export function AssetCard({ step }: { step: AssetStep }) {
  const routing = useStudio((s) => s.routing);
  const set = useStudio((s) => s.set);
  const [preview, setPreview] = useState<string | null>(null);
  const status = STATUS[step.status];
  const provider = providerOf(routing, step.provider)?.label ?? step.provider;
  const price = cost(step);

  useEffect(() => {
    let live = true;
    setPreview(null);
    if (step.path) void transport.assetPreview(step.path).then((url) => live && setPreview(url));
    return () => {
      live = false;
    };
  }, [step.path]);

  return (
    <div className="asset-card" data-status={step.status}>
      <div className="asset-head">
        <span className="asset-kind">
          <Icon name="layers" style={{ color: "var(--ink-3)" }} />
          <strong>{KIND_NAMES[step.kind]}</strong>
          <span className="num">
            {step.width}×{step.height}
          </span>
        </span>
        <span className={`asset-status ${status.tone}`}>{status.label}</span>
      </div>
      <div className="asset-body">
        {preview && <img className="asset-thumb" src={preview} alt={`${KIND_NAMES[step.kind]}: ${step.prompt}`} />}
        <div className="asset-meta">
          {step.model && (
            <div>
              {provider} · <span title={step.model}>{modelName(step.model, routing.model_labels)}</span>
            </div>
          )}
          {step.path && <code className="asset-path">{step.path}</code>}
          {(step.status === "generated" || step.status === "cached") && (
            <div className="num">
              {price} · {latency(step.latency_ms)}
            </div>
          )}
          {step.message && <div className="asset-note">{step.message}</div>}
        </div>
      </div>
      {(step.status === "needs_key" || step.status === "failed") && (
        <div className="asset-foot">
          <span>{price ? `Spent ${price}` : "Nothing was generated"}</span>
          <button
            className="btn"
            onClick={() => set({ modal: "models", modelsSection: "roles", modelsRole: "asset_gen", popover: null })}
          >
            <Icon name="key" />
            Open Models &amp; Providers
          </button>
        </div>
      )}
    </div>
  );
}
