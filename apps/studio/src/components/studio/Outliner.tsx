import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { SceneObject } from "../../engine/types";
import { isGame } from "../../play/scripts";
import { useSnapshot, useStudio } from "../../store/studio";
import { geometryOf, usesLiveViewport } from "../../viewport3d/compile";
import { triangles } from "../../viewport3d/geometry";
import { addShape, SHAPES, type ShapeId } from "../../viewport3d/shapes";
import { Icon, type IconName } from "../Icon";
import { Popover } from "../Popover";
import { descendants } from "../viewport/pick";
import { COMPONENT_META, type ComponentKind } from "./components-model";
import { addLevel, levelsOf } from "./levels";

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
  open: boolean;
}

interface Section {
  key: string;
  heading?: "levels" | "shared";
  rows: Row[];
}

const BADGES: ComponentKind[] = ["rigid_body", "collider", "controller", "script"];

const parentId = (o: SceneObject) => o.parent ?? (o.kind === "root" ? null : "scene_root");

/** Tree rows, and for a game the levels first, then what every level shares. */
function sections(
  objects: SceneObject[],
  filter: string,
  isOpen: (o: SceneObject) => boolean,
  levels: SceneObject[] | null,
): Section[] {
  const query = filter.trim().toLowerCase();
  const children = (id: string | null) => objects.filter((o) => parentId(o) === id);
  const matches = (o: SceneObject): boolean =>
    !query || o.name.toLowerCase().includes(query) || children(o.id).some(matches);
  const walk = (object: SceneObject, depth: number, skip: Set<string>): Row[] => {
    if (!matches(object) || skip.has(object.id)) return [];
    const nested = children(object.id);
    const open = query !== "" || isOpen(object);
    return [
      { object, depth, parent: nested.length > 0, open },
      ...(open ? nested.flatMap((child) => walk(child, depth + 1, skip)) : []),
    ];
  };
  if (!levels) return [{ key: "scene", rows: children(null).flatMap((root) => walk(root, 0, new Set())) }];

  const own = new Set(levels.map((l) => l.id));
  const roots = objects.filter((o) => o.kind === "root");
  const shared = [...roots.flatMap((r) => children(r.id)), ...children(null).filter((o) => o.kind !== "root")];
  return [
    // A level nested in another is listed as a level of its own.
    { key: "levels", heading: "levels", rows: levels.flatMap((l) => walk(l, 0, new Set([...own].filter((id) => id !== l.id)))) },
    { key: "shared", heading: "shared", rows: shared.flatMap((o) => walk(o, 0, own)) },
  ];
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
  const [expanded, setExpanded] = useState(new Map<string, boolean>());
  const tree = useRef<HTMLDivElement>(null);
  const game = isGame(doc);
  const levels = game ? levelsOf(doc) : [];
  // A game opens on its levels; the parts inside each group wait to be asked for.
  const isOpen = (o: SceneObject) => expanded.get(o.id) ?? (!game || !!o.components?.level);
  const list = sections(objects, filter, isOpen, game ? levels.map((l) => l.object) : null);
  const shown = list.reduce((n, s) => n + s.rows.length, 0);

  const toggle = (object: SceneObject) => setExpanded(new Map(expanded).set(object.id, !isOpen(object)));

  // A selection made in the viewport is brought into view.
  const selection = snapshot.selection;
  useEffect(() => {
    if (!selection) return;
    setExpanded((current) => {
      const next = new Map(current);
      const seen = new Set<string>();
      for (let at = objects.find((o) => o.id === selection)?.parent; at && !seen.has(at); ) {
        seen.add(at);
        next.set(at, true);
        at = objects.find((o) => o.id === at)?.parent;
      }
      return next;
    });
    const frame = requestAnimationFrame(() =>
      tree.current?.querySelector(`[data-object="${CSS.escape(selection)}"]`)?.scrollIntoView({ block: "nearest" }),
    );
    return () => cancelAnimationFrame(frame);
    // Only a new selection reveals itself; edits leave the tree as the person arranged it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);

  const createLevel = async () => {
    const { id, commands } = addLevel(doc);
    const group = `add-${id}-${Date.now()}`;
    for (const command of commands) if (await dispatch(command, group)) return;
    await select(id);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>, { object, parent, open }: Row) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const items = [...tree.current!.querySelectorAll<HTMLElement>('[role="treeitem"]')];
      const next = items[items.indexOf(e.currentTarget) + (e.key === "ArrowUp" ? -1 : 1)];
      if (next) {
        next.focus();
        void select(next.dataset.object!);
      }
    }
    if (e.key === "Enter" || (e.key === " " && e.target === e.currentTarget)) {
      e.preventDefault();
      void select(object.id);
    }
    if (parent && (e.key === "ArrowLeft" ? open : e.key === "ArrowRight" && !open)) toggle(object);
    if ((e.key === "Delete" || e.key === "Backspace") && object.kind !== "root" && usesLiveViewport(doc)) {
      e.preventDefault();
      void dispatch({ type: "DeleteObject", id: object.id });
    }
  };

  const row = (entry: Row) => {
    const { object, depth, parent, open } = entry;
    const level = game ? object.components?.level : undefined;
    return (
      <div
        key={object.id}
        role="treeitem"
        data-object={object.id}
        tabIndex={0}
        aria-selected={selection === object.id}
        aria-expanded={parent ? open : undefined}
        className={[
          "tree-row",
          parent ? "parent" : "",
          depth ? `ind-${Math.min(depth, game ? 4 : 2)}` : "",
          level ? "level-row" : "",
          selection === object.id ? "selected" : "",
          object.visible ? "" : "hidden-object",
          object.kind === "floor" ? "spaced" : "",
        ].join(" ")}
        onClick={() => select(object.id)}
        onKeyDown={(e) => onKeyDown(e, entry)}
      >
        <span className="left">
          {game && !parent && <span className="twisty" aria-hidden="true" />}
          {parent && (
            <button
              className="twisty"
              aria-label={`${open ? "Collapse" : "Expand"} ${object.name}`}
              onClick={(e) => {
                e.stopPropagation();
                toggle(object);
              }}
            >
              <Icon name={open ? "chevronDown" : "chevronRight"} />
            </button>
          )}
          {level ? (
            <span className="level-chip" title={`Level ${level.order}`}>
              {level.order}
            </span>
          ) : (
            <span className="t-glyph">
              <Icon name={glyph(object)} />
            </span>
          )}
          <span className="t-name">{object.name}</span>
        </span>
        <span className="icons">
          {game &&
            BADGES.filter((kind) => object.components?.[kind]).map((kind) => (
              <span key={kind} className={`cmp-badge ${kind}`} title={COMPONENT_META[kind].label}>
                <Icon name={COMPONENT_META[kind].icon} />
              </span>
            ))}
          {level && (
            <span className="level-count" title="Objects in this level">
              {descendants(doc, object.id).length}
            </span>
          )}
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
    );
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
      <div className="tree" role="tree" ref={tree}>
        {list.map((section) => [
          section.heading === "levels" && (
            <div className="tree-heading" role="presentation" key="levels">
              <span>Levels</span>
              <button onClick={() => void createLevel()}>
                <Icon name="plus" />
                Add level
              </button>
            </div>
          ),
          section.heading === "shared" && section.rows.length > 0 && (
            <div className="tree-heading" role="presentation" key="shared">
              <span>{levels.length ? "All levels" : "Scene"}</span>
            </div>
          ),
          ...section.rows.map(row),
        ])}
        {shown === 0 && filter && <div className="tree-empty">No objects match “{filter}”</div>}
      </div>
      <div className="outliner-foot">
        <span>{objects.length} objects</span>
        <span className="num">{(tris / 1000).toFixed(1)}k tris</span>
      </div>
    </aside>
  );
}
