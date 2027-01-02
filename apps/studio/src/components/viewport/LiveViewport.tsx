// The real-time 3D view of the scene document at the playhead.

import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode, type WheelEvent } from "react";
import { isGame } from "../../play/scripts";
import type { Vec3 } from "../../engine/types";
import { useSnapshot, useStudio } from "../../store/studio";
import { add, cameraPose, fittedFov, length, normalize, orbit, pan, project, scale as scaled, sub, type View } from "../../viewport3d/camera";
import { compileScene, emptyLibrary, geometryOf, type TextureLibrary } from "../../viewport3d/compile";
import { loadAsset } from "../../viewport3d/load";
import { SceneRenderer } from "../../viewport3d/renderer";
import { prepareTextures, textureKey } from "../../viewport3d/textures";
import { evaluate } from "../../viewport3d/timeline";
import { Icon, type IconName } from "../Icon";
import { colliderOverlay } from "./collider";
import { gizmoFor, startDrag, type Handle } from "./gizmo";
import { GizmoOverlay } from "./GizmoOverlay";
import { groupOf, pickObject, selectionBounds, selectionRect } from "./pick";
import type { Framing } from "./Scene";

const OUTPUT_ASPECT = 16 / 9;

const TOOLS: { tool: "select" | "move" | "rotate" | "scale"; label: string; icon: IconName; key: string }[] = [
  { tool: "select", label: "Select", icon: "pointer", key: "V" },
  { tool: "move", label: "Move", icon: "move", key: "G" },
  { tool: "rotate", label: "Rotate", icon: "rotate", key: "R" },
  { tool: "scale", label: "Scale", icon: "scale", key: "S" },
];

interface FreeCamera {
  position: Vec3;
  target: Vec3;
}

export function LiveViewport({ framing, children }: { framing: Framing; children?: ReactNode }) {
  const snapshot = useSnapshot();
  const doc = snapshot.document;
  const frame = useStudio((s) => s.frame);
  const tool = useStudio((s) => s.tool);
  const select = useStudio((s) => s.select);
  const dispatch = useStudio((s) => s.dispatch);
  const set = useStudio((s) => s.set);
  const container = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<SceneRenderer | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [problem, setProblem] = useState<string | null>(null);
  const [library, setLibrary] = useState<TextureLibrary>(emptyLibrary);
  const [software, setSoftware] = useState(false);
  const [preparing, setPreparing] = useState(true);
  const [drawing, setDrawing] = useState(true);
  const [free, setFree] = useState<FreeCamera | null>(null);

  useEffect(() => {
    const element = container.current!;
    const measure = () => setSize({ w: element.clientWidth, h: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const key = textureKey(doc);
  useEffect(() => {
    let stale = false;
    setPreparing(true);
    void prepareTextures(doc, loadAsset)
      .then(
        (next) => !stale && setLibrary(next),
        (error) => !stale && setProblem(`Textures: ${String(error)}`),
      )
      .finally(() => !stale && setPreparing(false));
    return () => {
      stale = true;
    };
    // The key covers everything the textures are made from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const aspect = size.w && size.h ? size.w / size.h : OUTPUT_ASPECT;
  const evaluated = useMemo(() => evaluate(doc, frame), [doc, frame]);
  const scene = useMemo(
    () =>
      // The engine widens a canvas narrower than 16:9 by itself. Compiling for the
      // export shape keeps that to once, so the picture lines up with the overlays.
      compileScene(evaluated, {
        aspect: OUTPUT_ASPECT,
        outputAspect: OUTPUT_ASPECT,
        quality: software ? "preview" : "final",
        camera: free,
        library,
      }),
    [evaluated, software, free, library],
  );
  const latest = useRef(scene);
  latest.current = scene;

  const measured = size.w > 0 && size.h > 0;
  useEffect(() => {
    if (!measured) return;
    const canvas = document.createElement("canvas");
    canvas.className = "live-canvas";
    host.current!.append(canvas);
    let made: SceneRenderer | null = null;
    let cancelled = false;
    SceneRenderer.create(canvas, latest.current, { onError: (message) => setProblem(message) }).then(
      async (next) => {
        if (cancelled) return next.destroy();
        made = renderer.current = next;
        setSoftware(next.software);
        next.update(latest.current);
        await next.settled();
        if (!cancelled) setStatus("ready");
      },
      (error) => {
        if (cancelled) return;
        setStatus("failed");
        setProblem(String(error));
      },
    );
    return () => {
      cancelled = true;
      made?.destroy();
      renderer.current = null;
      canvas.remove();
    };
  }, [measured]);

  useEffect(() => {
    const current = renderer.current;
    if (!current) return;
    current.update(scene);
    current.seek(frame / Math.max(1, doc.timeline.fps || 24));
    let stale = false;
    setDrawing(true);
    void current.settled().then(() => !stale && setDrawing(false));
    return () => {
      stale = true;
    };
  }, [scene, status, frame, doc.timeline.fps]);

  useEffect(() => {
    renderer.current?.wake(3);
  }, [size]);

  const pose = cameraPose(evaluated);
  const camera = free ?? pose;
  const view: View = {
    position: camera.position,
    target: camera.target,
    fov: fittedFov(pose.focalMm, aspect, OUTPUT_ASPECT),
    width: size.w,
    height: size.h,
    projection: free ? "perspective" : pose.projection,
    orthoHeight: pose.orthoHeight,
  };

  const selected = evaluated.objects.find((o) => o.id === snapshot.selection);
  const box = measured && selected && selected.visible && selected.kind !== "floor" ? selectionRect(evaluated, view, selected) : null;

  /** Moves the free camera so the selection, or everything, fills the view. */
  const frameSelection = () => {
    const bounds = selected && selectionBounds(evaluated, selected);
    const root = evaluated.objects.find((o) => o.kind === "root");
    const all = bounds ?? (root && selectionBounds(evaluated, root));
    if (!all) return;
    const centre = all.min.map((v, i) => (v + all.max[i]) / 2) as Vec3;
    const radius = Math.max(0.15, length(sub(all.max, all.min)) / 2);
    const distance = Math.max(0.6, (radius / Math.sin((view.fov * Math.PI) / 360)) * 1.45);
    const from = normalize(sub(camera.position, camera.target));
    setFree({ position: add(centre, scaled(from, distance)), target: centre });
  };
  const framer = useRef(frameSelection);
  framer.current = frameSelection;

  useEffect(() => {
    if (framing !== "studio") return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const typing = target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if (typing || event.ctrlKey || event.metaKey || event.altKey || event.key.toLowerCase() !== "f") return;
      framer.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [framing]);

  const press = useRef<{ x: number; y: number; moved: boolean; from: FreeCamera; panning: boolean } | null>(null);
  const local = (event: { clientX: number; clientY: number }) => {
    const rect = container.current!.getBoundingClientRect();
    // The preview may sit inside a scaled stage, so convert through the measured rectangle.
    return [((event.clientX - rect.left) / rect.width) * size.w, ((event.clientY - rect.top) / rect.height) * size.h];
  };

  const orbitHandlers = {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      event.currentTarget.setPointerCapture(event.pointerId);
      const [x, y] = local(event);
      press.current = {
        x,
        y,
        moved: false,
        from: { position: camera.position, target: camera.target },
        panning: event.button !== 0 || event.shiftKey,
      };
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      const start = press.current;
      if (!start) return;
      const [x, y] = local(event);
      const [dx, dy] = [x - start.x, y - start.y];
      if (!start.moved && Math.hypot(dx, dy) < 4) return;
      start.moved = true;
      setFree(
        start.panning
          ? pan({ ...view, ...start.from }, dx, dy)
          : orbit(start.from, (-dx / Math.max(1, size.h)) * Math.PI * 1.6, (-dy / Math.max(1, size.h)) * Math.PI),
      );
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const start = press.current;
      press.current = null;
      if (!start || start.moved || event.button !== 0 || framing === "inset") return;
      const [x, y] = local(event);
      const hit = pickObject(evaluated, view, x, y);
      void select(hit && event.altKey ? groupOf(evaluated, hit, snapshot.selection) : hit);
    },
    onWheel(event: WheelEvent<HTMLDivElement>) {
      if (framing === "inset") return;
      setFree(orbit(camera, 0, 0, Math.exp(Math.max(-200, Math.min(200, event.deltaY)) * 0.0015)));
    },
    onDoubleClick: () => setFree(null),
    onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
  };

  const [grabbed, setGrabbed] = useState<string | null>(null);
  const release = useRef<(() => void) | null>(null);
  useEffect(() => () => release.current?.(), []);
  const movable = !!selected && !selected.locked && selected.kind !== "root" && !selected.camera && tool !== "select";
  const gizmo =
    box && movable && framing !== "inset" && (!selected!.light || tool === "move")
      ? gizmoFor(evaluated, view, selected!, tool)
      : null;
  const knob = gizmo && project(view, gizmo.origin);

  // Listeners live on the window so a handle redrawn mid-drag keeps the pointer.
  const grab = (handle: Handle, id: string, event: PointerEvent) => {
    if (event.button !== 0 || !selected || tool === "select") return;
    event.preventDefault();
    event.stopPropagation();
    release.current?.();
    const drag = startDrag(evaluated, view, structuredClone(selected), tool, handle, local(event) as [number, number], frame);
    if (!drag) return;
    const key = `gizmo-${selected.id}-${Date.now()}`;
    const move = (moved: globalThis.PointerEvent) => {
      const snap = moved.ctrlKey || moved.metaKey || moved.shiftKey;
      void (async () => {
        for (const command of drag.to(local(moved) as [number, number], snap)) await dispatch(command, key);
      })();
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      release.current = null;
      setGrabbed(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
    release.current = end;
    setGrabbed(id);
  };

  const collider =
    measured && framing === "studio" && selected && selected.visible && isGame(doc)
      ? colliderOverlay(evaluated, view, selected)
      : null;

  const frameWidth = aspect > OUTPUT_ASPECT ? size.h * OUTPUT_ASPECT : size.w;
  const frameHeight = frameWidth / OUTPUT_ASPECT;
  const shape = selected && geometryOf(selected);

  return (
    <div
      className="vp-measure live-viewport"
      ref={container}
      data-viewport="live"
      data-status={status}
      data-settled={status === "ready" && !preparing && !drawing}
      data-textures={Object.keys(library.textures).length}
    >
      <div className="live-host" ref={host} />
      <div className="live-input" aria-label="3D viewport" {...orbitHandlers} />
      {framing !== "inset" && measured && (
        <div className="export-frame" style={{ width: frameWidth, height: frameHeight }} aria-hidden="true" />
      )}
      {collider && (
        <>
          <svg className="collider-lines" width={size.w} height={size.h} aria-hidden="true">
            <path d={collider.path} />
          </svg>
          {collider.at && (
            <div
              className="collider-tag"
              style={{ left: Math.min(size.w - 130, Math.max(130, collider.at[0])), top: Math.min(size.h - 46, collider.at[1] + 8) }}
            >
              {collider.label}
            </div>
          )}
        </>
      )}
      {box && framing !== "inset" && (
        <>
          <div
            className="sel-outline"
            style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
            aria-hidden="true"
          />
          <div className="knob-tag live-tag" style={{ left: box.left, top: Math.max(4, box.top - 24) }}>
            <span className="dot" />
            {selected!.name}
            {shape ? ` · ${shape.type}` : ""}
          </div>
        </>
      )}
      {gizmo && (
        <>
          <GizmoOverlay gizmo={gizmo} view={view} name={selected!.name} active={grabbed} onGrab={grab} />
          {knob && (
            <button
              className="gizmo-handle live-handle"
              style={{ left: knob[0], top: knob[1] }}
              aria-label={`${tool} ${selected!.name}`}
              title={`Drag to ${tool} ${selected!.name} freely. Hold Ctrl or Shift to snap.`}
              onPointerDown={(event) => grab({ kind: "free" }, "free", event)}
            />
          )}
        </>
      )}
      {framing === "studio" && (
        <div className="vp-tools" role="toolbar" aria-label="Transform tools">
          {TOOLS.map((t) => (
            <button
              key={t.tool}
              className={`vp-tool${tool === t.tool ? " active" : ""}`}
              aria-pressed={tool === t.tool}
              aria-label={t.label}
              title={`${t.label} (${t.key})`}
              onClick={() => set({ tool: t.tool })}
            >
              <Icon name={t.icon} size="sm" />
            </button>
          ))}
          <button className="vp-tool vp-frame" aria-label="Frame selection" title="Frame selection (F)" onClick={frameSelection}>
            <Icon name="search" size="sm" />
          </button>
        </div>
      )}
      {status === "loading" && <div className="live-status" role="status">Starting the 3D renderer…</div>}
      {status === "failed" && (
        <div className="live-status failed" role="alert">
          {/webgl|context|adapter|gpu/i.test(problem ?? "")
            ? `The 3D view needs WebGL 2, which could not start. ${problem}`
            : `Scene could not start. ${problem ?? ""}`}
        </div>
      )}
      {status === "ready" && (library.missing.length > 0 || problem) && (
        <div className="live-status warn" role="note">
          {library.missing.length ? `Missing ${library.missing.join(", ")}` : problem}
        </div>
      )}
      {free && framing !== "inset" && (
        <button className="btn camera-view" onClick={() => setFree(null)}>
          Camera view
        </button>
      )}
      {children}
    </div>
  );
}
