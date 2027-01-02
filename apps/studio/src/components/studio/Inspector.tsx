import { useCallback, useState } from "react";
import {
  defaultParams,
  fixedOnSample,
  MODIFIER_LABELS,
  NOT_DRAGGABLE,
  POSITION_LIMIT,
  SCALE_MAX,
  SCALE_MIN,
} from "../../engine/apply";
import * as fmt from "../../engine/format";
import type { Material, Modifier, ModifierKind, SceneObject, Vec3 } from "../../engine/types";
import { selectedObject, useSnapshot, useStudio, type InspectorTab } from "../../store/studio";
import { NumberBox, Segmented, Slider, Toggle } from "../controls";
import { Icon } from "../Icon";
import { Popover } from "../Popover";
import { isGame } from "../../play/scripts";
import { usesLiveViewport } from "../../viewport3d/compile";
import { evaluate } from "../../viewport3d/timeline";
import {
  AssignSection,
  CameraExtras,
  DeleteSection,
  EnvironmentSection,
  GeometrySection,
  LightExtras,
  Node2dSection,
  Shape2dSection,
  SurfaceSection,
  SvgSection,
  TextSection,
} from "./LiveSections";
import { ComponentsSection } from "./Components";
import { canChangeLevel, levelOf, levelsOf, moveToLevel } from "./levels";

const TABS: InspectorTab[] = ["object", "material", "light", "render"];
const AXES = ["x", "y", "z"] as const;

const FIXED_HINT = `${NOT_DRAGGABLE[0].toUpperCase()}${NOT_DRAGGABLE.slice(1)}`;

function TransformRows({ object: base }: { object: SceneObject }) {
  const dispatch = useStudio((s) => s.dispatch);
  const doc = useSnapshot().document;
  const frame = useStudio((s) => s.frame);
  const fixed = fixedOnSample(doc, base);
  // Animated values are shown, and keyed, as they are at the playhead.
  const live = usesLiveViewport(doc);
  const object = live ? evaluate(doc, frame).objects.find((o) => o.id === base.id)! : base;
  const commit = (field: "position" | "rotation" | "scale", axis: number, value: number) => {
    const next = [...object.transform[field]] as Vec3;
    next[axis] = value;
    const prefix = { position: "pos", rotation: "rot", scale: "scale" }[field];
    const property = `${prefix}.${AXES[axis]}`;
    const tracked = doc.timeline.tracks.find(
      (t) => t.object === object.id && (t.property === property || (field === "scale" && t.property === "scale")),
    );
    void dispatch(
      live && tracked
        ? { type: "SetKeyframe", object_id: object.id, property: tracked.property, frame, value }
        : { type: "SetTransform", object: object.id, [field]: next },
    );
  };
  const rows = [
    { label: "Position", field: "position", decimals: 3, suffix: "", step: 0.01, min: -POSITION_LIMIT, max: POSITION_LIMIT },
    { label: "Rotation", field: "rotation", decimals: 1, suffix: "°", step: 1, min: undefined, max: undefined },
    { label: "Scale", field: "scale", decimals: 2, suffix: "", step: 0.05, min: SCALE_MIN, max: SCALE_MAX },
  ] as const;
  return (
    <>
      {rows.map((row) => (
        <div className="vec-row" key={row.field}>
          <span className="vec-lbl">{row.label}</span>
          <div className="vec-inputs">
            {AXES.map((axis, i) => (
              <NumberBox
                key={`${object.id}-${axis}`}
                axis={axis}
                label={`${row.label} ${axis.toUpperCase()}`}
                value={object.transform[row.field][i]}
                decimals={row.decimals}
                suffix={row.suffix}
                step={row.step}
                disabled={object.locked || fixed}
                min={row.min}
                max={row.max}
                title={
                  object.locked
                    ? `${object.name} is locked`
                    : fixed
                      ? FIXED_HINT
                      : row.min === undefined
                        ? undefined
                        : `${row.label}: ${row.min} to ${row.max}`
                }
                onCommit={(v) => commit(row.field, i, v)}
              />
            ))}
          </div>
        </div>
      ))}
      {fixed && <div className="insp-note">{FIXED_HINT}.</div>}
    </>
  );
}

function SelectionSection({ object, children }: { object: SceneObject; children?: React.ReactNode }) {
  const game = isGame(useSnapshot().document);
  return (
    <div className="insp-sec">
      <div className="sel-obj-head">
        <span className="sel-obj-name">{object.name}</span>
        {game ? (
          <span className="schema-badge">
            {object.instances?.length ? `${object.instances.length} copies` : object.components?.level ? "level" : object.kind}
          </span>
        ) : (
          <span className="schema-badge" title="Fields follow the schema exported by the core (schemars 1)">
            schemars v1
          </span>
        )}
      </div>
      <TransformRows object={object} />
      {children}
    </div>
  );
}

const swatch = (color: string) =>
  `radial-gradient(circle at 34% 30%, color-mix(in srgb, ${color} 55%, white) 0%, ${color} 38%, color-mix(in srgb, ${color} 62%, black) 78%, color-mix(in srgb, ${color} 36%, black) 100%)`;

function MaterialSection({ object, material }: { object: SceneObject; material: Material }) {
  const dispatch = useStudio((s) => s.dispatch);
  const { objects } = useSnapshot().document;
  const users = objects.filter((o) => o.material === material.id).length;
  const holder = objects.find((o) => o.locked && o.material === material.id);
  const locked = holder ? `${holder.name} is locked, so this material cannot change` : undefined;
  const knurl = object.modifiers?.find((m) => m.kind === "radial_knurl");
  const set = (param: "roughness" | "metallic" | "anisotropy" | "bump") => (value: number, coalesce: string) =>
    void dispatch({ type: "SetMaterialParam", material: material.id, param, value }, coalesce);

  return (
    <div className="insp-sec">
      <div className="insp-sec-head">
        <span>Material</span>
        <span className="mono" style={{ fontSize: "var(--text-micro)", color: "var(--accent-text)" }}>
          physically-based
        </span>
      </div>
      <div className="mat-card">
        <div className="mat-swatch" style={{ background: swatch(material.base_color) }} />
        <div className="mat-info">
          <span className="mat-name">{material.name}</span>
          <span className="mat-sub">
            {material.kind} · shared ({users})
          </span>
        </div>
      </div>
      <div className="color-row">
        <span className="sl-lbl">Base Color</span>
        <label className={`hex-chip${locked ? " disabled" : ""}`} title={locked}>
          <span className="hex-sq" style={{ background: material.base_color }} />
          {material.base_color}
          <input
            type="color"
            aria-label="Base colour"
            disabled={!!locked}
            className="color-input"
            value={material.base_color}
            onChange={(e) =>
              void dispatch(
                { type: "SetMaterialParam", material: material.id, param: "base_color", value: e.target.value },
                `color-${material.id}`,
              )
            }
          />
        </label>
      </div>
      {(["metallic", "roughness", "anisotropy", "bump"] as const).map((param) => {
        const value = material[param];
        if (value === undefined || value === null) return null;
        return (
          <Slider
            key={param}
            label={param[0].toUpperCase() + param.slice(1)}
            value={value}
            disabled={!!locked}
            title={locked}
            onChange={set(param)}
          />
        );
      })}
      {locked && <div className="insp-note">{locked}.</div>}
      {knurl && (
        <Slider
          label="Knurl Pitch"
          neutral
          max={2}
          step={0.05}
          disabled={object.locked}
          value={knurl.params.pitch_mm}
          format={(v) => `${fmt.num(v, 1)} mm`}
          onChange={(value, coalesce) =>
            void dispatch(
              { type: "SetModifierParam", object: object.id, modifier: knurl.id, param: "pitch_mm", value },
              coalesce,
            )
          }
        />
      )}
    </div>
  );
}

function summary(m: Modifier): string {
  const p = m.params;
  switch (m.kind) {
    case "bevel":
      return `${fmt.num(p.width_mm)} mm · ${p.segments} segs`;
    case "radial_knurl":
      return `${p.teeth} teeth · ${fmt.num(p.pitch_mm)} mm`;
    case "subdivision":
      return `level ${p.levels}`;
    case "mirror":
      return `axis ${"XYZ"[p.axis] ?? "X"}`;
    case "array":
      return `${p.count} × ${fmt.num(p.offset_mm)} mm`;
  }
}

const PARAM_RANGES: Record<string, [number, number, number, string]> = {
  pitch_mm: [0, 2, 0.05, "Pitch mm"],
  depth_mm: [0, 2, 0.05, "Depth mm"],
  teeth: [3, 96, 1, "Teeth"],
  segments: [1, 12, 1, "Segments"],
  width_mm: [0, 4, 0.1, "Width mm"],
  levels: [0, 5, 1, "Levels"],
  count: [1, 24, 1, "Count"],
  offset_mm: [0, 100, 1, "Offset mm"],
};

function ModifierSection({ object }: { object: SceneObject }) {
  const dispatch = useStudio((s) => s.dispatch);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const close = useCallback(() => setAdding(false), []);
  const modifiers = object.modifiers ?? [];
  const available = (Object.keys(MODIFIER_LABELS) as ModifierKind[]).filter((k) => !modifiers.some((m) => m.kind === k));

  return (
    <div className="insp-sec">
      <div className="insp-sec-head">
        <span>Modifiers</span>
        <Popover
          open={adding}
          onClose={close}
          trigger={
            <button className="add-mod" disabled={object.locked || !available.length} onClick={() => setAdding(!adding)}>
              + Add
            </button>
          }
        >
          {available.map((kind) => (
            <button
              key={kind}
              className="menu-item"
              onClick={() => {
                setAdding(false);
                setOpen(kind);
                void dispatch({ type: "AddModifier", object: object.id, kind });
              }}
            >
              {MODIFIER_LABELS[kind]}
              <span className="meta">{Object.keys(defaultParams(kind)).length} params</span>
            </button>
          ))}
        </Popover>
      </div>
      {modifiers.length === 0 && <div className="insp-empty">No modifiers on this object.</div>}
      {modifiers.map((m) => (
        <div key={m.id} className={`mod-block${m.kind === "radial_knurl" ? " accent" : ""}${m.enabled ? "" : " disabled"}`}>
          <button className="mod-item" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? null : m.id)}>
            <span>{m.label}</span>
            <span className="m-meta">{m.enabled ? summary(m) : "off"}</span>
          </button>
          {open === m.id && (
            <div className="mod-params">
              {Object.entries(m.params).map(([param, value]) => {
                if (param === "axis") {
                  return (
                    <Segmented
                      key={param}
                      label="Axis"
                      options={["X", "Y", "Z"]}
                      value={value}
                      disabled={object.locked}
                      onChange={(v) =>
                        void dispatch({ type: "SetModifierParam", object: object.id, modifier: m.id, param, value: v })
                      }
                    />
                  );
                }
                const [min, max, step, label] = PARAM_RANGES[param];
                return (
                  <Slider
                    key={param}
                    label={label}
                    neutral
                    min={min}
                    max={max}
                    step={step}
                    value={value}
                    disabled={object.locked}
                    format={(v) => fmt.num(v)}
                    onChange={(v, coalesce) =>
                      void dispatch(
                        { type: "SetModifierParam", object: object.id, modifier: m.id, param, value: v },
                        coalesce,
                      )
                    }
                  />
                );
              })}
              <div className="mod-actions">
                <button
                  className="btn btn-subtle"
                  onClick={() =>
                    dispatch({ type: "SetModifierEnabled", object: object.id, modifier: m.id, enabled: !m.enabled })
                  }
                >
                  {m.enabled ? "Disable" : "Enable"}
                </button>
                <button
                  className="btn btn-subtle"
                  onClick={() => dispatch({ type: "RemoveModifier", object: object.id, modifier: m.id })}
                >
                  Remove
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function RenderSection({ full }: { full?: boolean }) {
  const doc = useSnapshot().document;
  const { render, post } = doc;
  const live = usesLiveViewport(doc);
  const dispatch = useStudio((s) => s.dispatch);
  const ao = post.ao ?? 0;
  const final = render.shading === "path_trace";
  return (
    <div className="insp-sec">
      <div className="insp-sec-head">
        <span>Render Settings</span>
        <button
          className="mode-state"
          aria-label="Final (raster) mode"
          aria-pressed={final}
          title={
            live
              ? "Final adds ambient occlusion, contact shadows, bloom, grade and depth of field to exports, and to the viewport on a hardware GPU. Rasterised with WebGL 2, not ray traced."
              : "The viewport shows a sample image; this only tints it."
          }
          onClick={() => dispatch({ type: "SetRenderParam", param: "shading", value: final ? "lit" : "path_trace" })}
        >
          {fmt.SHADING_LABELS[render.shading]}
        </button>
      </div>
      <div className="toggle-row">
        <span>Contact AO ({fmt.num(ao)})</span>
        <Toggle
          label="Contact AO"
          on={post.ao_enabled}
          onChange={(value) => void dispatch({ type: "SetPostParam", param: "ao_enabled", value })}
        />
      </div>
      {full && (
        <>
          <Slider
            label="AO"
            value={ao}
            onChange={(value, c) => void dispatch({ type: "SetPostParam", param: "ao", value }, c)}
          />
          <Slider
            label="Exposure"
            min={-2}
            max={2}
            step={0.05}
            value={post.exposure_ev}
            format={(v) => `${v > 0 ? "+" : ""}${v.toFixed(2)}`}
            onChange={(value, c) => void dispatch({ type: "SetPostParam", param: "exposure_ev", value }, c)}
          />
        </>
      )}
      <div className="toggle-row">
        <span>{post.tonemap === "agx" ? "AgX" : "Neutral"} tonemap · WebGL 2 raster</span>
      </div>
    </div>
  );
}

function LightSection({ light }: { light: SceneObject }) {
  const live = usesLiveViewport(useSnapshot().document);
  const dispatch = useStudio((s) => s.dispatch);
  const select = useStudio((s) => s.select);
  const [x, y, z] = light.transform.position;
  return (
    <div className="insp-sec">
      <div className="sel-obj-head">
        <button className="sel-obj-name" title="Select this light" onClick={() => select(light.id)}>
          {light.name}
        </button>
        <span className="schema-badge">{light.visible ? "on" : "hidden"}</span>
      </div>
      <div className="vec-row">
        <span className="vec-lbl">Position</span>
        <div className="vec-inputs">
          {[x, y, z].map((v, i) => (
            <NumberBox
              key={AXES[i]}
              axis={AXES[i]}
              label={`${light.name} ${AXES[i].toUpperCase()}`}
              value={v}
              decimals={2}
              step={0.1}
              disabled={light.locked}
              onCommit={(n) => {
                const position: Vec3 = [x, y, z];
                position[i] = n;
                void dispatch({ type: "MoveLight", light: light.id, position });
              }}
            />
          ))}
        </div>
      </div>
      <Slider
        label="Intensity"
        min={0}
        max={3}
        step={0.05}
        disabled={light.locked}
        value={light.light!.intensity}
        onChange={(value, c) => void dispatch({ type: "SetLightParam", light: light.id, param: "intensity", value }, c)}
      />
      <Slider
        label="Kelvin"
        neutral
        min={2000}
        max={9000}
        step={100}
        disabled={light.locked}
        value={light.light!.kelvin}
        format={(v) => `${v}K`}
        onChange={(value, c) => void dispatch({ type: "SetLightParam", light: light.id, param: "kelvin", value }, c)}
      />
      {live && <LightExtras light={light} />}
      {live && (
        <button
          className="btn btn-subtle"
          disabled={light.locked}
          onClick={() => void dispatch({ type: "RemoveLight", id: light.id })}
        >
          Remove light
        </button>
      )}
    </div>
  );
}

function LevelRow({ object }: { object: SceneObject }) {
  const dispatch = useStudio((s) => s.dispatch);
  const select = useStudio((s) => s.select);
  const doc = useSnapshot().document;
  const levels = levelsOf(doc);
  if (!levels.length || !canChangeLevel(doc, object)) return null;
  const move = async (id: string) => {
    const group = `level-${object.id}-${Date.now()}`;
    for (const command of moveToLevel(doc, object, id || null)) {
      if (await dispatch(command, group)) return;
    }
    await select(object.id);
  };
  return (
    <label className="asset-row">
      <span className="sl-lbl">Level</span>
      <select
        aria-label="Level"
        value={levelOf(doc, object)?.id ?? ""}
        disabled={object.locked}
        onChange={(e) => void move(e.target.value)}
      >
        <option value="">All levels</option>
        {levels.map((level) => (
          <option key={level.object.id} value={level.object.id}>
            {level.order} · {level.object.name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Settings for flat artwork, folded away on a game's 3D objects until asked for. */
function Layering({ object, folded }: { object: SceneObject; folded: boolean }) {
  const [open, setOpen] = useState(false);
  const flat = !!object.svg || !!object.text || object.geometry?.type === "shape";
  if (!folded || flat || open) return <Node2dSection object={object} />;
  return (
    <div className="insp-sec">
      <button className="insp-more" aria-expanded={false} onClick={() => setOpen(true)}>
        <span>2D Layer &amp; Mask</span>
        <Icon name="chevronRight" />
      </button>
    </div>
  );
}

function ObjectTab({ object }: { object: SceneObject }) {
  const dispatch = useStudio((s) => s.dispatch);
  const doc = useSnapshot().document;
  const live = usesLiveViewport(doc);
  const game = isGame(doc);
  return (
    <>
      <SelectionSection object={object}>
        <div className="toggle-row">
          <span>Visible</span>
          <Toggle
            label="Visible"
            on={object.visible}
            onChange={(visible) => void dispatch({ type: "SetVisibility", object: object.id, visible })}
          />
        </div>
        <div className="toggle-row">
          <span>Locked</span>
          <Toggle
            label="Locked"
            on={object.locked}
            onChange={(locked) => void dispatch({ type: "SetLocked", object: object.id, locked })}
          />
        </div>
        {game && <LevelRow object={object} />}
      </SelectionSection>
      <ComponentsSection key={`components-${object.id}`} object={object} />
      {object.size_mm && (
        <div className="insp-sec">
          <div className="insp-sec-head">
            <span>Dimensions</span>
          </div>
          <div className="toggle-row">
            <span>{object.size_mm.rectangular ? "Width" : "Diameter"}</span>
            <span className="num">{fmt.num(object.size_mm.diameter)} mm</span>
          </div>
          <div className="toggle-row">
            <span>Height</span>
            <span className="num">{fmt.num(object.size_mm.height)} mm</span>
          </div>
        </div>
      )}
      {object.camera && (
        <div className="insp-sec">
          <div className="insp-sec-head">
            <span>Camera</span>
          </div>
          {(
            [
              ["focal_mm", "Focal mm", 10, 200, 1],
              ["aperture", "Aperture", 1, 22, 0.1],
              ["iso", "ISO", 50, 3200, 50],
            ] as const
          ).map(([param, label, min, max, step]) => (
            <Slider
              key={param}
              label={label}
              neutral
              min={min}
              max={max}
              step={step}
              disabled={object.locked}
              value={object.camera![param]}
              format={(v) => fmt.num(v)}
              onChange={(value, c) => void dispatch({ type: "SetCameraParam", camera: object.id, param, value }, c)}
            />
          ))}
          {live && <CameraExtras camera={object} />}
        </div>
      )}
      {object.geometry &&
        (object.geometry.type === "shape" ? <Shape2dSection object={object} /> : <GeometrySection object={object} />)}
      {object.svg && <SvgSection object={object} />}
      {object.text && <TextSection object={object} />}
      {live && !object.light && !object.camera && object.kind !== "root" && <Layering key={`layer-${object.id}`} object={object} folded={game} />}
      {object.kind === "mesh" && !object.geometry && <ModifierSection object={object} />}
      {live && <DeleteSection object={object} />}
    </>
  );
}

export function Inspector() {
  const snapshot = useSnapshot();
  const live = usesLiveViewport(snapshot.document);
  const tab = useStudio((s) => s.inspectorTab);
  const set = useStudio((s) => s.set);
  const object = selectedObject(snapshot);
  const material = snapshot.document.materials.find((m) => m.id === object?.material);
  const lights = snapshot.document.objects
    .filter((o) => o.light)
    .sort((a, b) => Number(b.id === object?.id) - Number(a.id === object?.id));

  return (
    <aside className="inspector">
      <div className="insp-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={`insp-tab${tab === t ? " active" : ""}`}
            onClick={() => set({ inspectorTab: t })}
          >
            {t[0].toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>
      <div className="insp-scroll">
        {(tab === "object" || tab === "material") && !object && (
          <div className="insp-sec insp-empty">Select an object in the outliner or viewport.</div>
        )}
        {tab === "object" && object && <ObjectTab object={object} />}
        {tab === "material" && object && (
          <>
            <SelectionSection object={object} />
            {live && !object.light && !object.camera && <AssignSection object={object} />}
            {material ? (
              <MaterialSection object={object} material={material} />
            ) : (
              <div className="insp-sec insp-empty">This object has no material.</div>
            )}
            {live && material && (
              <SurfaceSection
                material={material}
                locked={snapshot.document.objects.some((o) => o.locked && o.material === material.id)}
              />
            )}
            {object.kind === "mesh" && !object.geometry && <ModifierSection object={object} />}
            <RenderSection />
          </>
        )}
        {tab === "light" && lights.map((light) => <LightSection key={light.id} light={light} />)}
        {tab === "light" && lights.length === 0 && <div className="insp-sec insp-empty">No lights in this scene.</div>}
        {tab === "render" && (
          <>
            <RenderSection full />
            {live && <EnvironmentSection />}
          </>
        )}
      </div>
    </aside>
  );
}
