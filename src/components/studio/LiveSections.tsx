// Inspector sections for scenes drawn in 3D.

import { useEffect, useState } from "react";
import { TEXTURE_SLOTS } from "../../engine/scene";
import type {
  FontFamily,
  Geometry,
  LightKind,
  Material,
  MaterialFields,
  SceneObject,
  Shape2d,
  TextAlign,
  TextAnimationPreset,
  Vec3,
} from "../../engine/types";
import { useSnapshot, useStudio } from "../../store/studio";
import { transport } from "../../transport";
import { activeCamera } from "../../viewport3d/camera";
import { NumberBox, Segmented, Slider, Toggle } from "../controls";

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
  heightfield: [["segments", "Segments"]],
  extrude: [["depth", "Depth"], ["bevel", "Bevel"]],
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
              value={record[field] ?? 0}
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

const FONTS: [FontFamily, string][] = [
  ["inter", "Inter"],
  ["inter_bold", "Inter Bold"],
  ["space_grotesk", "Space Grotesk"],
  ["jetbrains_mono", "JetBrains Mono"],
  ["playfair_display", "Playfair Display"],
  ["display_black", "Display Black"],
];

const TEXT_ANIMS: [TextAnimationPreset | "", string][] = [
  ["", "None"],
  ["fade_up", "Fade up"],
  ["typewriter", "Typewriter"],
  ["pop_in", "Pop in"],
  ["blur_in", "Blur in"],
  ["split_flip", "Split flip"],
  ["flip_in", "Flip in"],
  ["drop_in", "Drop in"],
  ["spin_in", "Spin in"],
  ["tumble_in", "Tumble in"],
];

const ALIGNS: TextAlign[] = ["left", "center", "right"];

export function Shape2dSection({ object }: { object: SceneObject }) {
  const dispatch = useStudio((s) => s.dispatch);
  const shape = object.geometry as Shape2d;
  const set = (patch: Partial<Shape2d>, coalesce?: string) =>
    void dispatch({ type: "SetGeometry", id: object.id, geometry: { ...shape, ...patch } }, coalesce);
  const trim = shape.trim ?? [0, 1];
  return (
    <div className="insp-sec">
      <div className="insp-sec-head">
        <span>Vector Shape</span>
        <span className="mono insp-head-meta">shape</span>
      </div>
      {shape.rect &&
        (["Width", "Height"] as const).map((label, i) => (
          <div className="toggle-row" key={label}>
            <span>{label}</span>
            <span className="insp-number">
              <NumberBox
                label={`Shape ${label.toLowerCase()}`}
                value={shape.rect![i]}
                decimals={2}
                step={0.05}
                disabled={object.locked}
                onCommit={(n) => set({ rect: i === 0 ? [Math.max(0.01, n), shape.rect![1]] : [shape.rect![0], Math.max(0.01, n)] })}
              />
            </span>
          </div>
        ))}
      {shape.circle != null && (
        <div className="toggle-row">
          <span>Radius</span>
          <span className="insp-number">
            <NumberBox
              label="Circle radius"
              value={shape.circle}
              decimals={2}
              step={0.05}
              disabled={object.locked}
              onCommit={(n) => set({ circle: Math.max(0.01, n) })}
            />
          </span>
        </div>
      )}
      {shape.ellipse &&
        (["Radius X", "Radius Y"] as const).map((label, i) => (
          <div className="toggle-row" key={label}>
            <span>{label}</span>
            <span className="insp-number">
              <NumberBox
                label={label}
                value={shape.ellipse![i]}
                decimals={2}
                step={0.05}
                disabled={object.locked}
                onCommit={(n) =>
                  set({ ellipse: i === 0 ? [Math.max(0.01, n), shape.ellipse![1]] : [shape.ellipse![0], Math.max(0.01, n)] })
                }
              />
            </span>
          </div>
        ))}
      <div className="toggle-row">
        <span>Corner radius</span>
        <span className="insp-number">
          <NumberBox
            label="Corner radius"
            value={shape.radius ?? 0}
            decimals={3}
            step={0.01}
            disabled={object.locked}
            onCommit={(n) => set({ radius: Math.max(0, n) })}
          />
        </span>
      </div>
      <div className="toggle-row">
        <span>Stroke</span>
        <span className="insp-number">
          <NumberBox
            label="Stroke width"
            value={shape.stroke ?? 0}
            decimals={3}
            step={0.01}
            disabled={object.locked}
            onCommit={(n) => set({ stroke: n > 0 ? n : undefined })}
          />
        </span>
      </div>
      <Slider label="Trim start" value={trim[0]} disabled={object.locked} onChange={(v, c) => set({ trim: [v, trim[1]] }, c)} />
      <Slider label="Trim end" value={trim[1]} disabled={object.locked} onChange={(v, c) => set({ trim: [trim[0], v] }, c)} />
      <div className="toggle-row">
        <span>Round caps</span>
        <Toggle label="Round caps" on={!!shape.round} disabled={object.locked} onChange={(round) => set({ round })} />
      </div>
      <div className="toggle-row">
        <span>Smooth</span>
        <Toggle label="Smooth" on={!!shape.smooth} disabled={object.locked} onChange={(smooth) => set({ smooth })} />
      </div>
      {shape.wobble != null && (
        <Slider label="Wobble" value={shape.wobble} disabled={object.locked} onChange={(wobble, c) => set({ wobble }, c)} />
      )}
    </div>
  );
}

export function SvgSection({ object }: { object: SceneObject }) {
  const dispatch = useStudio((s) => s.dispatch);
  const svg = object.svg!;
  const set = (patch: Partial<typeof svg>, coalesce?: string) =>
    void dispatch({ type: "SetSvg", id: object.id, svg: { ...svg, ...patch } }, coalesce);
  return (
    <div className="insp-sec">
      <div className="insp-sec-head">
        <span>SVG</span>
        <span className="mono insp-head-meta">svg</span>
      </div>
      <label className="asset-row">
        <span className="sl-lbl">Source</span>
        <input
          className="bare-input"
          aria-label="SVG source"
          value={svg.src}
          disabled={object.locked}
          placeholder="assets/logo.svg or <svg>..."
          onChange={(e) => set({ src: e.target.value }, `svg-src-${object.id}`)}
        />
      </label>
      <div className="toggle-row">
        <span>Width</span>
        <span className="insp-number">
          <NumberBox
            label="SVG width"
            value={svg.width ?? 2}
            decimals={2}
            step={0.1}
            disabled={object.locked}
            onCommit={(n) => set({ width: Math.max(0.01, n) })}
          />
        </span>
      </div>
      {svg.bones && Object.keys(svg.bones).length > 0 && (
        <div className="insp-note">Bones: {Object.keys(svg.bones).join(", ")}</div>
      )}
      {svg.morph && Object.keys(svg.morph).length > 0 && (
        <div className="insp-note">Morph targets: {Object.keys(svg.morph).join(", ")}</div>
      )}
    </div>
  );
}

export function TextSection({ object }: { object: SceneObject }) {
  const dispatch = useStudio((s) => s.dispatch);
  const tx = object.text!;
  const set = (patch: Partial<typeof tx>, coalesce?: string) =>
    void dispatch({ type: "SetText", id: object.id, text: { ...tx, ...patch } }, coalesce);
  return (
    <div className="insp-sec">
      <div className="insp-sec-head">
        <span>Typography</span>
        <span className="mono insp-head-meta">text</span>
      </div>
      <label className="asset-row">
        <span className="sl-lbl">Content</span>
        <input
          className="bare-input"
          aria-label="Text content"
          value={tx.content}
          disabled={object.locked}
          onChange={(e) => set({ content: e.target.value }, `text-content-${object.id}`)}
        />
      </label>
      <label className="asset-row">
        <span className="sl-lbl">Font</span>
        <select
          aria-label="Font family"
          value={tx.font ?? "inter"}
          disabled={object.locked}
          onChange={(e) => set({ font: e.target.value as FontFamily })}
        >
          {FONTS.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="toggle-row">
        <span>Size</span>
        <span className="insp-number">
          <NumberBox
            label="Text size"
            value={tx.size ?? 0.5}
            decimals={2}
            step={0.05}
            disabled={object.locked}
            onCommit={(n) => set({ size: Math.max(0.01, n) })}
          />
        </span>
      </div>
      <Segmented
        label="Align"
        options={["Left", "Center", "Right"]}
        value={Math.max(0, ALIGNS.indexOf(tx.align ?? "left"))}
        disabled={object.locked}
        onChange={(i) => set({ align: ALIGNS[i] })}
      />
      <label className="asset-row">
        <span className="sl-lbl">Entrance</span>
        <select
          aria-label="Text entrance preset"
          value={tx.animate_in?.preset ?? ""}
          disabled={object.locked}
          onChange={(e) => {
            const preset = e.target.value as TextAnimationPreset | "";
            if (!preset) {
              const { animate_in: _, ...rest } = tx;
              void dispatch({ type: "SetText", id: object.id, text: rest });
            } else {
              set({ animate_in: { preset, start: tx.animate_in?.start ?? 0, stagger: tx.animate_in?.stagger ?? 0.04 } });
            }
          }}
        >
          {TEXT_ANIMS.map(([id, label]) => (
            <option key={label} value={id}>
              {label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

export function Node2dSection({ object }: { object: SceneObject }) {
  const dispatch = useStudio((s) => s.dispatch);
  const clip = object.clip;
  return (
    <div className="insp-sec">
      <div className="insp-sec-head">
        <span>2D Layer &amp; Mask</span>
      </div>
      <div className="toggle-row">
        <span>Layer</span>
        <span className="insp-number">
          <NumberBox
            label="Layer order"
            value={object.layer ?? 0}
            decimals={0}
            step={1}
            min={-1000}
            max={1000}
            disabled={object.locked}
            onCommit={(n) => void dispatch({ type: "SetNode2d", id: object.id, layer: Math.round(n) })}
          />
        </span>
      </div>
      <Slider
        label="Opacity"
        value={object.opacity ?? 1}
        disabled={object.locked}
        onChange={(opacity, c) => void dispatch({ type: "SetNode2d", id: object.id, opacity }, c)}
      />
      <div className="color-row">
        <span className="sl-lbl">Tint</span>
        <label className={`hex-chip${object.locked ? " disabled" : ""}`}>
          <span className="hex-sq" style={{ background: object.color ?? "#ffffff" }} />
          {object.color ?? "none"}
          <input
            type="color"
            aria-label="Node tint color"
            disabled={object.locked}
            className="color-input"
            value={object.color ?? "#ffffff"}
            onChange={(e) => void dispatch({ type: "SetNode2d", id: object.id, color: e.target.value }, `tint-${object.id}`)}
          />
        </label>
      </div>
      <div className="toggle-row">
        <span>Clip mask</span>
        <Toggle
          label="Clip mask"
          on={!!clip}
          disabled={object.locked}
          onChange={(on) =>
            void dispatch(
              on
                ? { type: "SetNode2d", id: object.id, clip: { rect: [2, 1.2], radius: 0.1 } }
                : { type: "SetNode2d", id: object.id, clear_clip: true },
            )
          }
        />
      </div>
      {clip && (
        <>
          <div className="toggle-row">
            <span>Clip width</span>
            <span className="insp-number">
              <NumberBox
                label="Clip width"
                value={clip.rect[0]}
                decimals={2}
                step={0.1}
                disabled={object.locked}
                onCommit={(w) =>
                  void dispatch({ type: "SetNode2d", id: object.id, clip: { ...clip, rect: [Math.max(0.01, w), clip.rect[1]] } })
                }
              />
            </span>
          </div>
          <div className="toggle-row">
            <span>Clip height</span>
            <span className="insp-number">
              <NumberBox
                label="Clip height"
                value={clip.rect[1]}
                decimals={2}
                step={0.1}
                disabled={object.locked}
                onCommit={(h) =>
                  void dispatch({ type: "SetNode2d", id: object.id, clip: { ...clip, rect: [clip.rect[0], Math.max(0.01, h)] } })
                }
              />
            </span>
          </div>
          <div className="toggle-row">
            <span>Clip radius</span>
            <span className="insp-number">
              <NumberBox
                label="Clip radius"
                value={clip.radius ?? 0}
                decimals={2}
                step={0.02}
                disabled={object.locked}
                onCommit={(r) => void dispatch({ type: "SetNode2d", id: object.id, clip: { ...clip, radius: Math.max(0, r) } })}
              />
            </span>
          </div>
        </>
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
  const [albedoDraft, setAlbedoDraft] = useState(material.textures?.albedo ?? "");
  useEffect(() => {
    setAlbedoDraft(material.textures?.albedo ?? "");
  }, [material.id, material.textures?.albedo]);
  const commitAlbedo = () => {
    const next = albedoDraft.trim();
    if (next === (material.textures?.albedo ?? "")) return;
    update({ textures: { albedo: next || null } });
  };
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
      <div className="toggle-row">
        <span>Unlit (flat 2D)</span>
        <Toggle
          label="Unlit material"
          on={!!material.unlit}
          disabled={locked}
          onChange={(unlit) => update({ unlit })}
        />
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
      {!!material.transmission && (
        <div className="insp-note">
          See-through by blending, not refraction. Transmission and Opacity set how clear it is; Roughness mostly shapes
          highlights.
        </div>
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
      <label className="asset-row">
        <span className="sl-lbl">Gradient / Pattern</span>
        <input
          className="bare-input"
          aria-label="Procedural albedo pattern"
          value={albedoDraft}
          disabled={locked}
          placeholder="linear-gradient(90deg, #0a84ff, #fff) or paper(0.25)"
          onChange={(e) => setAlbedoDraft(e.target.value)}
          onBlur={commitAlbedo}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              setAlbedoDraft(material.textures?.albedo ?? "");
              e.currentTarget.blur();
            }
          }}
        />
      </label>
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
  const ortho = camera.camera!.projection === "orthographic";
  return (
    <>
      <Segmented
        label="Projection"
        options={["Perspective", "Orthographic"]}
        value={ortho ? 1 : 0}
        disabled={camera.locked}
        onChange={(i) =>
          void dispatch({
            type: "SetActiveCamera",
            id: camera.id,
            projection: i === 1 ? "orthographic" : "perspective",
            ...(i === 1 && camera.camera!.ortho_height == null ? { ortho_height: 4.5 } : {}),
          })
        }
      />
      {ortho && (
        <Slider
          label="Ortho height"
          neutral
          min={0.5}
          max={20}
          step={0.1}
          value={camera.camera!.ortho_height ?? 4.5}
          disabled={camera.locked}
          onChange={(value, c) => void dispatch({ type: "SetCameraParam", camera: camera.id, param: "ortho_height", value }, c)}
        />
      )}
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
