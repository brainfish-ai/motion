// The real-time 3D view of the scene document at the playhead.

import { useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode, type WheelEvent } from "react";
import type { SceneObject, Vec3 } from "../../engine/types";
import { useSnapshot, useStudio } from "../../store/studio";
import { cameraPose, fittedFov, orbit, pan, type View } from "../../viewport3d/camera";
import { compileScene, emptyLibrary, geometryOf, type TextureLibrary } from "../../viewport3d/compile";
import { dragCommands, outline, pick } from "../../viewport3d/interact";
import { loadAsset } from "../../viewport3d/load";
import { SceneRenderer } from "../../viewport3d/renderer";
import { prepareTextures, textureKey } from "../../viewport3d/textures";
import { evaluate } from "../../viewport3d/timeline";
import type { Framing } from "./Scene";

const OUTPUT_ASPECT = 16 / 9;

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
      compileScene(evaluated, {
        aspect,
        outputAspect: OUTPUT_ASPECT,
        quality: software ? "preview" : "final",
        camera: free,
        library,
      }),
    [evaluated, aspect, software, free, library],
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
  const box = measured && selected && selected.visible && selected.kind !== "floor" ? outline(evaluated, view, selected) : null;

  const press = useRef<{ x: number; y: number; moved: boolean; from: FreeCamera; panning: boolean } | null>(null);
  const local = (event: PointerEvent | WheelEvent) => {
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
      void select(pick(evaluated, view, x, y));
    },
    onWheel(event: WheelEvent<HTMLDivElement>) {
      if (framing === "inset") return;
      setFree(orbit(camera, 0, 0, Math.exp(Math.max(-200, Math.min(200, event.deltaY)) * 0.0015)));
    },
    onDoubleClick: () => setFree(null),
    onContextMenu: (event: React.MouseEvent) => event.preventDefault(),
  };

  const drag = useRef<{ x: number; y: number; from: SceneObject; key: string } | null>(null);
  const movable = !!selected && !selected.locked && selected.kind !== "root" && !selected.camera && tool !== "select";
  const gizmoHandlers = {
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      const [x, y] = local(event);
      drag.current = { x, y, from: structuredClone(selected!), key: `gizmo-${selected!.id}-${Date.now()}` };
    },
    async onPointerMove(event: PointerEvent<HTMLButtonElement>) {
      const start = drag.current;
      if (!start || tool === "select") return;
      const [x, y] = local(event);
      for (const command of dragCommands(doc, view, start.from, tool, x - start.x, y - start.y, frame)) {
        await dispatch(command, start.key);
      }
    },
    onPointerUp() {
      drag.current = null;
    },
  };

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
          {movable && (
            <button
              className="gizmo-handle live-handle"
              style={{ left: box.centre[0], top: box.centre[1] }}
              aria-label={`${tool} ${selected!.name}`}
              title={`Drag to ${tool} ${selected!.name}`}
              {...gizmoHandlers}
            />
          )}
        </>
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
