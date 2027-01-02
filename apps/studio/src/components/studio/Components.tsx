// The gameplay side of an object: what Play reads the next time it starts.

import { useCallback, useState } from "react";
import type { Components, SceneDocument, SceneObject, Vec3 } from "../../engine/types";
import { useSnapshot, useStudio } from "../../store/studio";
import { NumberBox, Segmented, Slider } from "../controls";
import { Icon } from "../Icon";
import { Popover } from "../Popover";
import { colliderSize } from "../viewport/collider";
import { COMPONENT_META, componentKinds, withComponent, type ComponentKind } from "./components-model";
import { levelsOf } from "./levels";

const BODY_TYPES = ["static", "kinematic", "dynamic"] as const;
const SHAPES = ["box", "sphere", "capsule", "plane"] as const;
const AXES = ["x", "y", "z"] as const;
const title = (word: string) => word[0].toUpperCase() + word.slice(1);

/** What a newly added component starts as, fitted to the object. */
function starter(doc: SceneDocument, object: SceneObject, kind: ComponentKind): NonNullable<Components[ComponentKind]> {
  switch (kind) {
    case "rigid_body":
      return { type: "dynamic", mass: 1, friction: 0.5, restitution: 0.2 };
    case "collider": {
      const type = object.geometry?.type;
      const shape = type === "sphere" || type === "capsule" || type === "plane" ? type : "box";
      // A group has no mesh to take a size from.
      return colliderSize(doc, object) ? { shape } : { shape, size: [1, 1, 1] };
    }
    case "controller":
      return { type: doc.objects.find((o) => o.components?.controller)?.components?.controller?.type ?? "custom", params: {} };
    case "script":
      return { file: doc.main_script };
    case "level":
      return { order: Math.max(0, ...levelsOf(doc).map((l) => l.order)) + 1 };
  }
}

function TextField({ label, value, disabled, onCommit }: { label: string; value: string; disabled: boolean; onCommit(v: string): void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="asset-row">
      <span className="sl-lbl">{label}</span>
      <input
        className="bare-input"
        aria-label={label}
        disabled={disabled}
        value={draft ?? value}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const next = draft?.trim();
          if (next && next !== value) onCommit(next);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") {
            e.stopPropagation();
            setDraft(null);
          }
        }}
      />
    </label>
  );
}

function AddParam({ taken, disabled, onAdd }: { taken: string[]; disabled: boolean; onAdd(name: string): void }) {
  const [name, setName] = useState("");
  const clean = name.trim();
  const add = () => {
    if (!clean || taken.includes(clean)) return;
    onAdd(clean);
    setName("");
  };
  return (
    <div className="cmp-add-param">
      <input
        className="bare-input"
        aria-label="New parameter name"
        placeholder="New parameter"
        disabled={disabled}
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && add()}
      />
      <button className="btn btn-subtle" disabled={disabled || !clean || taken.includes(clean)} onClick={add}>
        Add
      </button>
    </div>
  );
}

export function ComponentsSection({ object }: { object: SceneObject }) {
  const dispatch = useStudio((s) => s.dispatch);
  const set = useStudio((s) => s.set);
  const setMode = useStudio((s) => s.setMode);
  const doc = useSnapshot().document;
  const [adding, setAdding] = useState(false);
  const close = useCallback(() => setAdding(false), []);
  if (object.kind === "root" || object.camera) return null;

  const components = object.components ?? {};
  const locked = object.locked;
  const kinds = componentKinds(object);
  const missing = kinds.filter((k) => !components[k]);
  const write = <K extends ComponentKind>(kind: K, value: Components[K] | undefined, coalesce?: string) =>
    void dispatch(
      { type: "SetComponents", id: object.id, components: withComponent(components, kind, value) },
      coalesce && `components-${object.id}-${coalesce}`,
    );

  const { rigid_body: body, collider, controller, script, level } = components;
  const size = collider ? (colliderSize(doc, object) ?? [1, 1, 1]) : null;
  const meshSize = collider ? colliderSize(doc, { ...object, components: undefined }) : null;

  const block = (kind: ComponentKind, children: React.ReactNode) => (
    <div className="cmp-block" data-component={kind} key={kind}>
      <div className="cmp-head">
        <Icon name={COMPONENT_META[kind].icon} />
        <span>{COMPONENT_META[kind].label}</span>
        <button
          className="cmp-remove"
          aria-label={`Remove ${COMPONENT_META[kind].label.toLowerCase()}`}
          title="Remove"
          disabled={locked}
          onClick={() => write(kind, undefined)}
        >
          <Icon name="close" />
        </button>
      </div>
      {children}
    </div>
  );

  return (
    <div className="insp-sec components">
      <div className="insp-sec-head">
        <span>Components</span>
        <Popover
          open={adding}
          onClose={close}
          trigger={
            <button className="add-mod" disabled={locked || !missing.length} onClick={() => setAdding(!adding)}>
              + Add component
            </button>
          }
        >
          {missing.map((kind) => (
            <button
              key={kind}
              className="menu-item"
              onClick={() => {
                setAdding(false);
                write(kind, starter(doc, object, kind));
              }}
            >
              <Icon name={COMPONENT_META[kind].icon} />
              {COMPONENT_META[kind].label}
            </button>
          ))}
        </Popover>
      </div>
      {!kinds.some((k) => components[k]) && <div className="insp-empty">Scenery only. Add a component to make it play.</div>}

      {level &&
        block(
          "level",
          <div className="cmp-row">
            <span className="sl-lbl">Order</span>
            <span className="insp-number">
              <NumberBox
                label="Level order"
                value={level.order}
                decimals={0}
                step={1}
                disabled={locked}
                onCommit={(v) => write("level", { order: Math.round(v) })}
              />
            </span>
          </div>,
        )}

      {body &&
        block(
          "rigid_body",
          <>
            <Segmented
              label="Type"
              options={BODY_TYPES.map(title)}
              value={BODY_TYPES.indexOf(body.type)}
              disabled={locked}
              onChange={(i) => write("rigid_body", { ...body, type: BODY_TYPES[i] })}
            />
            <div className="cmp-row">
              <span className="sl-lbl">Mass</span>
              <span className="insp-number">
                <NumberBox
                  label="Mass"
                  value={body.mass ?? 1}
                  decimals={body.mass !== undefined && body.mass < 1 ? 3 : 2}
                  suffix=" kg"
                  step={0.1}
                  min={0}
                  max={100000}
                  disabled={locked}
                  onCommit={(mass) => write("rigid_body", { ...body, mass: Math.min(100000, Math.max(0, mass)) })}
                />
              </span>
            </div>
            <Slider
              label="Friction"
              min={0}
              max={4}
              step={0.01}
              disabled={locked}
              value={body.friction ?? 0.5}
              onChange={(friction, c) => write("rigid_body", { ...body, friction }, c)}
            />
            <Slider
              label="Bounce"
              disabled={locked}
              value={body.restitution ?? 0.2}
              onChange={(restitution, c) => write("rigid_body", { ...body, restitution }, c)}
            />
          </>,
        )}

      {collider &&
        size &&
        block(
          "collider",
          <>
            <Segmented
              label="Shape"
              options={SHAPES.map(title)}
              value={SHAPES.indexOf(collider.shape)}
              disabled={locked}
              onChange={(i) => write("collider", { ...collider, shape: SHAPES[i] })}
            />
            <div className="vec-row">
              <span className="vec-lbl">Size</span>
              <div className="vec-inputs">
                {AXES.map((axis, i) => (
                  <NumberBox
                    key={`${object.id}-${axis}`}
                    axis={axis}
                    label={`Collider size ${axis.toUpperCase()}`}
                    value={size[i]}
                    decimals={2}
                    step={0.05}
                    min={0}
                    max={10000}
                    disabled={locked}
                    onCommit={(v) => {
                      const next = [...size] as Vec3;
                      next[i] = Math.min(10000, Math.max(0, v));
                      write("collider", { ...collider, size: next });
                    }}
                  />
                ))}
              </div>
            </div>
            <div className="cmp-row">
              <span className="insp-note">{collider.size ? "Custom size, in metres." : "Follows the mesh."}</span>
              {collider.size && meshSize && (
                <button className="btn btn-subtle" disabled={locked} onClick={() => write("collider", { shape: collider.shape })}>
                  From mesh
                </button>
              )}
            </div>
          </>,
        )}

      {controller &&
        block(
          "controller",
          <>
            <TextField
              label="Controller"
              value={controller.type}
              disabled={locked}
              onCommit={(type) => write("controller", { ...controller, type })}
            />
            {Object.entries(controller.params ?? {}).map(([name, value]) => (
              <div className="cmp-param" key={name}>
                <span className="sl-lbl" title={name}>
                  {name}
                </span>
                <NumberBox
                  label={name}
                  value={value}
                  decimals={Number.isInteger(value) ? 0 : 2}
                  step={Math.abs(value) >= 10 ? 1 : 0.1}
                  disabled={locked}
                  onCommit={(v) => write("controller", { ...controller, params: { ...controller.params, [name]: v } })}
                />
                <button
                  className="cmp-remove"
                  aria-label={`Remove ${name}`}
                  disabled={locked}
                  onClick={() => {
                    const params = { ...controller.params };
                    delete params[name];
                    write("controller", { ...controller, params });
                  }}
                >
                  <Icon name="close" />
                </button>
              </div>
            ))}
            <AddParam
              taken={Object.keys(controller.params ?? {})}
              disabled={locked}
              onAdd={(name) => write("controller", { ...controller, params: { ...controller.params, [name]: 1 } })}
            />
          </>,
        )}

      {script &&
        block(
          "script",
          <>
            <label className="asset-row">
              <span className="sl-lbl">File</span>
              <select
                aria-label="Script file"
                value={script.file}
                disabled={locked}
                onChange={(e) => write("script", { file: e.target.value })}
              >
                {!doc.scripts.some((s) => s.name === script.file) && <option value={script.file}>{script.file} (missing)</option>}
                {doc.scripts.map((s) => (
                  <option key={s.name} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="btn btn-subtle"
              disabled={!doc.scripts.some((s) => s.name === script.file)}
              onClick={() => {
                set({ activeScript: script.file });
                setMode("code");
              }}
            >
              Open in Code
            </button>
          </>,
        )}
    </div>
  );
}
