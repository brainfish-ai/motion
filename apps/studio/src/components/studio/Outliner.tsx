import { useCallback, useState } from "react";
import type { SceneObject } from "../../engine/types";
import { useSnapshot, useStudio } from "../../store/studio";
import { geometryOf, usesLiveViewport } from "../../viewport3d/compile";
import { triangles } from "../../viewport3d/geometry";
import { addShape, SHAPES, type ShapeId } from "../../viewport3d/shapes";
import { Icon, type IconName } from "../Icon";
import { Popover } from "../Popover";

function AddMenu() {
  const doc = useSnapshot().document;
  const dispatch = useStudio((s) => s.dispatch);
  const select = useStudio((s) => s.select);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const add = async (shape: ShapeId) => {
    setOpen(false);
    const { commands, id } = addShape(doc, shape);
    const group = `add-${id}-${Date.now()}`;
    for (const command of commands) if (await dispatch(command, group)) return;
    await select(id);
  };
  return (
    <Popover
      open={open}
      onClose={close}
      trigger={
        <button className="add-object" aria-label="Add object" title="Add to the scene" onClick={() => setOpen(!open)}>
          <Icon name="plus" />
        </button>
      }
    >
      <div className="add-menu">
        {["Product", "Primitive", "2D & Motion", "Studio"].map((group) => (
          <div key={group}>
            <div className="popover-title">{group}</div>
            {SHAPES.filter((s) => s.group === group).map((shape) => (
              <button key={shape.id} className="menu-item" onClick={() => void add(shape.id)}>
                {shape.label}
              </button>
            ))}
          </div>
        ))}
      </div>
    </Popover>
  );
}

function glyph(object: SceneObject): IconName {
  switch (object.kind) {
    case "root":
    case "floor":
      return "layers";
    case "group":
      return "cube";
    case "light":
      return "sun";
    case "camera":
      return "camera";
    case "svg":
      return "svg";
    case "text":
      return "type";
    case "mesh":
      if (object.geometry?.type === "shape") return "shape";
      return object.modifiers?.length ? "cube" : "sphere";
  }
}

interface Row {
  object: SceneObject;
  depth: number;
  parent: boolean;
}

function rows(objects: SceneObject[], filter: string, collapsed: Set<string>): Row[] {
  const query = filter.trim().toLowerCase();
  const children = (id: string | null) =>
    objects.filter((o) => (o.parent ?? (o.kind === "root" ? null : "scene_root")) === id);
  const matches = (o: SceneObject): boolean =>
    !query || o.name.toLowerCase().includes(query) || children(o.id).some(matches);
  const walk = (object: SceneObject, depth: number): Row[] => {
    if (!matches(object)) return [];
    const nested = children(object.id);
    const open = query !== "" || !collapsed.has(object.id);
    return [
      { object, depth, parent: nested.length > 0 },
      ...(open ? nested.flatMap((child) => walk(child, depth + 1)) : []),
    ];
  };
  return children(null).flatMap((root) => walk(root, 0));
}

export function Outliner() {
  const snapshot = useSnapshot();
  const doc = snapshot.document;
  const { objects } = doc;
  const tris = usesLiveViewport(doc)
    ? objects.reduce((total, o) => {
        const shape = geometryOf(o);
        return total + (shape ? triangles(shape) : 0);
      }, 0)
    : doc.tris;
  const select = useStudio((s) => s.select);
  const dispatch = useStudio((s) => s.dispatch);
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState(new Set<string>());
  const list = rows(objects, filter, collapsed);

  const collapse = (id: string) => {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    setCollapsed(next);
  };

  return (
    <aside className="outliner">
      <div className="panel-head">
        <span>Outliner</span>
        <AddMenu />
      </div>
      <div className="search-wrap">
        <label className="search-input">
          <Icon name="search" />
          <input
            className="bare-input"
            placeholder="Filter scene…"
            aria-label="Filter scene"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
      </div>
      <div className="tree" role="tree">
        {list.map(({ object, depth, parent }) => (
          <div
            key={object.id}
            role="treeitem"
            data-object={object.id}
            tabIndex={0}
            aria-selected={snapshot.selection === object.id}
            aria-expanded={parent ? !collapsed.has(object.id) : undefined}
            className={[
              "tree-row",
              parent ? "parent" : "",
              depth ? `ind-${Math.min(depth, 2)}` : "",
              snapshot.selection === object.id ? "selected" : "",
              object.visible ? "" : "hidden-object",
              object.kind === "floor" ? "spaced" : "",
            ].join(" ")}
            onClick={() => select(object.id)}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                e.preventDefault();
                const sibling = e.key === "ArrowUp" ? "previousElementSibling" : "nextElementSibling";
                const next = e.currentTarget[sibling] as HTMLElement | null;
                if (next) {
                  next.focus();
                  void select(next.dataset.object!);
                }
              }
              if (e.key === "Enter" || (e.key === " " && e.target === e.currentTarget)) {
                e.preventDefault();
                void select(object.id);
              }
              if (parent && (e.key === "ArrowLeft" || e.key === "ArrowRight")) collapse(object.id);
              if ((e.key === "Delete" || e.key === "Backspace") && object.kind !== "root" && usesLiveViewport(doc)) {
                e.preventDefault();
                void dispatch({ type: "DeleteObject", id: object.id });
              }
            }}
          >
            <span className="left">
              {parent && (
                <button
                  className="twisty"
                  aria-label={`${collapsed.has(object.id) ? "Expand" : "Collapse"} ${object.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    collapse(object.id);
                  }}
                >
                  <Icon name={collapsed.has(object.id) ? "chevronRight" : "chevronDown"} />
                </button>
              )}
              <span className="t-glyph">
                <Icon name={glyph(object)} />
              </span>
              <span className="t-name">{object.name}</span>
            </span>
            <span className="icons">
              <button
                className={`row-toggle${object.locked ? " on" : ""}`}
                aria-label={`${object.locked ? "Unlock" : "Lock"} ${object.name}`}
                aria-pressed={object.locked}
                onClick={(e) => {
                  e.stopPropagation();
                  void dispatch({ type: "SetLocked", object: object.id, locked: !object.locked });
                }}
              >
                <Icon name={object.locked ? "lock" : "unlock"} />
              </button>
              <button
                className="row-toggle on"
                aria-label={`${object.visible ? "Hide" : "Show"} ${object.name}`}
                aria-pressed={!object.visible}
                onClick={(e) => {
                  e.stopPropagation();
                  void dispatch({ type: "SetVisibility", object: object.id, visible: !object.visible });
                }}
              >
                <Icon name={object.visible ? "eye" : "eyeOff"} />
              </button>
            </span>
          </div>
        ))}
        {list.length === 0 && <div className="tree-empty">No objects match “{filter}”</div>}
      </div>
      <div className="outliner-foot">
        <span>{objects.length} objects</span>
        <span className="num">{(tris / 1000).toFixed(1)}k tris</span>
      </div>
    </aside>
  );
}
