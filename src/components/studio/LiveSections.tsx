// Inspector sections for scenes drawn in 3D.

import { useEffect, useState } from "react";
import { TEXTURE_SLOTS } from "../../engine/scene";
import type { Geometry, LightKind, Material, MaterialFields, SceneObject, Vec3 } from "../../engine/types";
import { useSnapshot, useStudio } from "../../store/studio";
import { transport } from "../../transport";
import { activeCamera } from "../../viewport3d/camera";
import { NumberBox, Segmented, Slider } from "../controls";

/** The images a material or sky can bind, refreshed as turns add more. */
export function useAssets() {
  const snapshot = useSnapshot();
  const [assets, setAssets] = useState<string[]>([]);
  const turns = snapshot.turns.length;
  const id = snapshot.document.id;
  useEffect(() => {
    let stale = false;
    void transport.listAssets().then(
      (list) => !stale && setAssets(list),
      () => !stale && setAssets([]),
    );
    return () => {
      stale = true;
    };
  }, [turns, id]);
  return assets;
}

function AssetSelect({ label, value, onChange }: { label: string; value: string | undefined; onChange(path: string): void }) {
  const assets = useAssets();
  const options = value && !assets.includes(value) ? [value, ...assets] : assets;
  return (
    <label className="asset-row">
      <span className="sl-lbl">{label}</span>
      <select aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        <option value="">None</option>
        {options.map((path) => (
          <option key={path} value={path}>
            {path.replace(/^assets\//, "")}
          </option>
        ))}
      </select>
    </label>
  );
}

function Vector({
  label,
  value,
  disabled,
  onCommit,
}: {
  label: string;
  value: Vec3;
  disabled?: boolean;
  onCommit(v: Vec3): void;
}) {
  return (
    <div className="vec-row">
      <span className="vec-lbl">{label}</span>
      <div className="vec-inputs">
        {(["x", "y", "z"] as const).map((axis, i) => (
          <NumberBox
            key={axis}
            axis={axis}
            label={`${label} ${axis.toUpperCase()}`}
            value={value[i]}
            decimals={2}
            step={0.05}
            disabled={disabled}
            onCommit={(n) => {
              const next: Vec3 = [...value];
              next[i] = n;
              onCommit(next);
            }}
          />
        ))}
      </div>
    </div>
  );
}

const SIZE_FIELDS: Partial<Record<Geometry["type"], [string, string][]>> = {
  sphere: [["radius", "Radius"]],
  cylinder: [["radius", "Radius"], ["height", "Height"]],
  cone: [["radius", "Radius"], ["height", "Height"]],
  torus: [["radius", "Radius"], ["tube", "Tube"]],
  capsule: [["radius", "Radius"], ["length", "Length"]],
  cyclorama: [["width", "Width"], ["depth", "Depth"], ["height", "Height"], ["radius", "Cove"]],
  lathe: [["segments", "Segments"]],
};

export function GeometrySection({ object }: { object: SceneObject }) {
  const dispatch = useStudio((s) => s.dispatch);
  const shape = object.geometry!;
  const set = (patch: Record<string, unknown>) =>
    void dispatch({ type: "SetGeometry", id: object.id, geometry: { ...shape, ...patch } as Geometry });
  const record = shape as unknown as Record<string, number>;
  return (
    <div className="insp-sec">
      <div className="insp-sec-head">
        <span>Geometry</span>
        <span className="mono insp-head-meta">{shape.type}</span>
      </div>
      {shape.type === "box" && (
        <>
          <Vector label="Size" value={shape.size} disabled={object.locked} onCommit={(size) => set({ size })} />
          {(
            [
              ["bevel", "Bevel", 0.005, 1],
              ["irregularity", "Irregularity", 0.1, 1],
            ] as const
          ).map(([field, label, step, max]) => (
            <div className="toggle-row" key={field}>
              <span>{label}</span>
              <span className="insp-number">
                <NumberBox
                  label={label}
                  value={shape[field] ?? 0}
                  decimals={3}
                  step={step}
                  disabled={object.locked}
                  onCommit={(n) => set({ [field]: Math.min(max, Math.max(0, n)) })}
                />
              </span>
            </div>
          ))}
        </>
      )}
      {shape.type === "plane" &&
        (["Width", "Depth"] as const).map((label, i) => (
          <div className="toggle-row" key={label}>
            <span>{label}</span>
            <span className="insp-number">
              <NumberBox
                label={`Plane ${label.toLowerCase()}`}
                value={shape.size[i]}
                decimals={2}
                step={0.05}
                disabled={object.locked}
                onCommit={(n) => set({ size: i === 0 ? [n, shape.size[1]] : [shape.size[0], n] })}
              />
            </span>
          </div>
        ))}
      {SIZE_FIELDS[shape.type]?.map(([field, label]) => (
        <div className="toggle-row" key={field}>
          <span>{label}</span>
          <span className="insp-number">
            <NumberBox
              label={label}
              value={record[field]}
              decimals={field === "segments" ? 0 : 3}
              step={field === "segments" ? 8 : 0.01}
              disabled={object.locked}
              onCommit={(n) => set({ [field]: field === "segments" ? Math.round(n) : n })}
            />
          </span>
        </div>
      ))}
      {shape.type === "lathe" && (
        <div className="insp-note">
          {shape.points.length} profile points, {Math.max(...shape.points.map((p) => p[1])).toFixed(2)} m tall.
        </div>
      )}
    </div>
  );
}

export function DeleteSection({ object }: { object: SceneObject }) {
  const dispatch = useStudio((s) => s.dispatch);
  if (object.kind === "root") return null;
  return (
    <div className="insp-sec">
      <button
        className="btn btn-subtle"
        disabled={object.locked}
        onClick={() => void dispatch({ type: object.light ? "RemoveLight" : "DeleteObject", id: object.id })}
      >
        Delete {object.name}
      </button>
    </div>
  );
}

export function AssignSection({ object }: { object: SceneObject }) {
  const dispatch = useStudio((s) => s.dispatch);
  const materials = useSnapshot().document.materials;
  const create = async () => {
    let n = 1;
    while (materials.some((m) => m.id === `material_${n}`)) n++;
    const group = `material-${object.id}-${Date.now()}`;
    const failed = await dispatch(
      { type: "AddMaterial", id: `material_${n}`, label: `Material ${n}` },
      group,
    );
    if (!failed) await dispatch({ type: "AssignMaterial", object_id: object.id, material_id: `material_${n}` }, group);
  };
  return (
    <div className="insp-sec">
      <label className="asset-row">
        <span className="sl-lbl">Assigned</span>
        <select
          aria-label="Assigned material"
          value={object.material ?? ""}
          disabled={object.locked}
          onChange={(e) =>
            void dispatch({ type: "AssignMaterial", object_id: object.id, material_id: e.target.value || null })
          }
        >
          <option value="">None</option>
          {materials.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      <button className="btn btn-subtle" disabled={object.locked} onClick={create}>
        New material
      </button>
    </div>
  );
}

export function SurfaceSection({ material, locked }: { material: Material; locked: boolean }) {
  const dispatch = useStudio((s) => s.dispatch);
  const update = (fields: MaterialFields, coalesce?: string) =>
    void dispatch({ type: "UpdateMaterial", id: material.id, ...fields }, coalesce);
  const slider = (key: "clearcoat" | "clearcoat_roughness" | "transmission" | "opacity", label: string, fallback: number) => (
    <Slider
      label={label}
      value={material[key] ?? fallback}
      disabled={locked}
      onChange={(v, c) => update({ [key]: v }, c)}
    />
  );
  return (
    <div className="insp-sec">
      <div className="insp-sec-head">
        <span>Surface</span>
      </div>
      {slider("clearcoat", "Clearcoat", 0)}
      {!!material.clearcoat && slider("clearcoat_roughness", "Coat rough", 0.05)}
      {slider("transmission", "Transmission", 0)}
      {slider("opacity", "Opacity", 1)}
      <Slider
        label="IOR"
        neutral
        min={1}
        max={3}
        value={material.ior ?? 1.5}
        disabled={locked}
        onChange={(v, c) => update({ ior: v }, c)}
      />
      {!!material.transmission && (
        <div className="insp-note">
          See-through by blending, not refraction. Transmission and Opacity set how clear it is; Roughness mostly shapes
          highlights.
        </div>
      )}
      {material.textures?.normal && (
        <Slider
          label="Normals"
          neutral
          min={0}
          max={2}
          step={0.05}
          value={material.normal_scale ?? 1}
          disabled={locked}
          onChange={(v, c) => update({ normal_scale: v }, c)}
        />
      )}
      <div className="insp-sec-head">
        <span>Textures</span>
      </div>
      {TEXTURE_SLOTS.map((slot) => (
        <AssetSelect
          key={slot}
          label={`${slot[0].toUpperCase()}${slot.slice(1)} map`}
          value={material.textures?.[slot]}
          onChange={(path) => update({ textures: { [slot]: path || null } })}
        />
      ))}
    </div>
  );
}

const KINDS: LightKind[] = ["area", "spot", "point", "directional"];

export function LightExtras({ light }: { light: SceneObject }) {
  const dispatch = useStudio((s) => s.dispatch);
  const props = light.light!;
  return (
    <>
      <Segmented
        label="Kind"
        options={["Area", "Spot", "Point", "Sun"]}
        value={KINDS.indexOf(props.kind ?? "area")}
        disabled={light.locked}
        onChange={(i) => void dispatch({ type: "SetLight", id: light.id, kind: KINDS[i] })}
      />
      <Vector
        label="Target"
        value={props.target ?? [0, 0, 0]}
        disabled={light.locked}
        onCommit={(target) => void dispatch({ type: "SetLight", id: light.id, target })}
      />
    </>
  );
}

export function CameraExtras({ camera }: { camera: SceneObject }) {
  const dispatch = useStudio((s) => s.dispatch);
  const doc = useSnapshot().document;
  const active = activeCamera(doc)?.id === camera.id;
  return (
    <>
      <Vector
        label="Look at"
        value={camera.camera!.target ?? [0, 0, 0]}
        disabled={camera.locked}
        onCommit={(target) => void dispatch({ type: "SetActiveCamera", id: camera.id, target })}
      />
      {!active && (
        <button className="btn btn-subtle" onClick={() => void dispatch({ type: "SetActiveCamera", id: camera.id })}>
          Look through {camera.name}
        </button>
      )}
    </>
  );
}

export function EnvironmentSection() {
  const dispatch = useStudio((s) => s.dispatch);
  const env = useSnapshot().document.environment ?? { intensity: 1, rotation: 0 };
  return (
    <div className="insp-sec">
      <div className="insp-sec-head">
        <span>Environment</span>
      </div>
      <AssetSelect
        label="Sky image"
        value={env.sky_asset}
        onChange={(path) => void dispatch({ type: "SetEnvironment", sky_asset: path })}
      />
      <Slider
        label="Sky light"
        min={0}
        max={4}
        step={0.05}
        value={env.intensity}
        onChange={(intensity, c) => void dispatch({ type: "SetEnvironment", intensity }, c)}
      />
      <Slider
        label="Rotation"
        neutral
        min={-180}
        max={180}
        step={1}
        value={env.rotation}
        format={(v) => `${v}°`}
        onChange={(rotation, c) => void dispatch({ type: "SetEnvironment", rotation }, c)}
      />
      <label className="asset-row">
        <span className="sl-lbl">Backdrop</span>
        <input
          type="color"
          aria-label="Backdrop colour"
          value={env.cyclorama_color ?? "#1c1d20"}
          onChange={(e) => void dispatch({ type: "SetEnvironment", cyclorama_color: e.target.value }, "backdrop")}
        />
      </label>
    </div>
  );
}
