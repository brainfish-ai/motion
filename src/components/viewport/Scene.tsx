import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import type { SceneDocument, SceneObject, Vec3 } from "../../engine/types";
import { useSnapshot, useStudio } from "../../store/studio";
import {
  animated,
  assetUrl,
  delta,
  lighting,
  materialFilter,
  referenceFor,
  screenOffset,
  shadingFilter,
} from "./appearance";

/** `bot` and `studio` follow the two mockups' framing; `inset` is the node editor preview. */
export type Framing = "bot" | "studio" | "inset";

interface Box {
  width: number;
  height: number;
  left: number;
  top: number;
}

const ASPECT = 16 / 9;

function stageBox(framing: Framing, w: number, h: number): Box {
  const clamp = (left: number, width: number) => Math.min(0, Math.max(w - width, left));
  if (framing === "bot") {
    const width = Math.max(w, h * 1.883);
    return { width, height: h, left: clamp(0.69 * w - 0.6897 * width, width), top: 0 };
  }
  if (framing === "studio") {
    const height = Math.max(h * 1.025, w / 1.779);
    const width = height * 1.779;
    return { width, height, left: clamp(0.652 * w - 0.6872 * width, width), top: -10 };
  }
  const width = Math.max(w, h * ASPECT);
  const height = width / ASPECT;
  return { width, height, left: (w - width) * 0.64, top: (h - height) * 0.48 };
}

/** The rectangle the image occupies inside the stage under `object-fit: cover`. */
function imageBox(stage: Box): Box {
  const wide = stage.width / stage.height > ASPECT;
  const width = wide ? stage.width : stage.height * ASPECT;
  const height = wide ? stage.width / ASPECT : stage.height;
  return { width, height, left: (stage.width - width) / 2, top: (stage.height - height) / 2 };
}

/** A region of the render in image percentages, and where to clone clean pixels from to hide it. */
interface Region {
  id: string;
  rect: [number, number, number, number];
  patch: [number, number];
  shape: string;
  /** Feathers the patch into the shadow the object leaves around it. */
  feather?: { rect: [number, number, number, number]; filter: string };
}

// Silhouette of the upright cylinder base: two elliptical caps joined by straight sides.
const CYLINDER =
  "polygon(0% 28%, 3% 19%, 10% 12%, 22% 6%, 36% 2%, 50% 1%, 64% 2%, 78% 6%, 90% 12%, 97% 19%, 100% 28%, 100% 74%, 97% 83%, 90% 89%, 78% 95%, 64% 99%, 50% 100%, 36% 99%, 22% 95%, 10% 89%, 3% 83%, 0% 74%)";

// Listed front to back, so the first hit wins.
const LAMP_REGIONS: Region[] = [
  { id: "dimmer_dial", rect: [66.55, 34.3, 4.5, 7.1], patch: [6, 0], shape: "ellipse(50% 50%)" },
  { id: "head_cylinder", rect: [39.4, 12.8, 12.4, 25], patch: [-13.5, 0], shape: "inset(0 round 28%)" },
  { id: "arm_horizontal", rect: [50.6, 21.6, 15.4, 12.4], patch: [0, -13.5], shape: "polygon(0 0, 100% 46%, 100% 100%, 0 54%)" },
  { id: "stem_tube", rect: [63.9, 26.8, 4.6, 40], patch: [8.5, 0], shape: "inset(0 round 30%)" },
  {
    id: "travertine_base",
    rect: [48.3, 64.7, 26, 22.5],
    patch: [-27, 0],
    shape: CYLINDER,
    feather: { rect: [47.6, 63.8, 27.8, 24.4], filter: "blur(5px) brightness(0.84)" },
  },
];

const BASE_MATERIAL_SHAPE: Record<string, string> = {
  travertine_base: CYLINDER,
};

function cloneStyle(asset: string, rect: Region["rect"], from: [number, number]): CSSProperties {
  const [x, y, w, h] = rect;
  const sx = (x + from[0]) / 100;
  const sy = (y + from[1]) / 100;
  const fw = w / 100;
  const fh = h / 100;
  return {
    left: `${x}%`,
    top: `${y}%`,
    width: `${w}%`,
    height: `${h}%`,
    backgroundImage: `url(${asset})`,
    backgroundSize: `${100 / fw}% ${100 / fh}%`,
    backgroundPosition: `${(sx / (1 - fw)) * 100}% ${(sy / (1 - fh)) * 100}%`,
  };
}

function KnurlOverlay({ doc, object, frame }: { doc: SceneDocument; object: SceneObject; frame: number }) {
  const knurl = object.modifiers?.find((m) => m.id === "radial_knurl");
  const region = LAMP_REGIONS[0];
  const [x, y, w, h] = region.rect;
  const reference = referenceFor(doc).objects.find((o) => o.id === object.id);
  const rest = reference?.modifiers?.find((m) => m.id === "radial_knurl");
  const change = delta(object, reference);
  const [dx, dy] = screenOffset(change.position);
  const spin = change.rotation[2] + animated(doc, object.id, "rotation.z", frame);
  const smooth = !knurl?.enabled || knurl.params.pitch_mm === 0;
  const changed =
    !smooth &&
    rest !== undefined &&
    (knurl.params.teeth !== rest.params.teeth ||
      knurl.params.pitch_mm !== rest.params.pitch_mm ||
      knurl.params.depth_mm !== rest.params.depth_mm);
  if (!smooth && !changed && Math.abs(spin) < 0.05) return null;
  const step = 360 / Math.max(6, (knurl?.params.teeth ?? 48) / 2);
  const depth = Math.min(0.9, 0.25 + (knurl?.params.depth_mm ?? 0.35));
  return (
    <div
      className="vp-layer"
      style={{
        left: `${x + dx}%`,
        top: `${y + dy}%`,
        width: `${w}%`,
        height: `${h}%`,
        transform: `scale(${change.scale})`,
      }}
    >
      <div
        className="vp-layer"
        style={{
          ...cloneStyle(assetUrl(doc.render_asset!), region.rect, [0, 0]),
          left: 0,
          top: 0,
          width: "100%",
          height: "100%",
          clipPath: "ellipse(47% 47%)",
          transform: `rotate(${spin}deg)`,
          filter: smooth ? "blur(1.7px) contrast(0.86)" : "none",
        }}
      />
      {changed && (
        <div
          className="vp-layer"
          style={{
            inset: "6%",
            borderRadius: "50%",
            transform: `rotate(${spin}deg)`,
            background: `repeating-conic-gradient(rgba(40,26,8,${depth}) 0deg ${step / 2}deg, rgba(255,236,190,${depth}) ${step / 2}deg ${step}deg)`,
            maskImage: "radial-gradient(circle, transparent 42%, #000 58%, #000 68%, transparent 72%)",
          }}
        />
      )}
    </div>
  );
}

function LampLayers({ doc, frame }: { doc: SceneDocument; frame: number }) {
  const asset = assetUrl(doc.render_asset!);
  const reference = referenceFor(doc);
  return (
    <>
      {LAMP_REGIONS.map((region) => {
        const object = doc.objects.find((o) => o.id === region.id);
        if (!object) return null;
        const change = delta(object, reference.objects.find((o) => o.id === region.id));
        const [dx, dy] = screenOffset(change.position);
        const spin = region.id === "dimmer_dial" ? 0 : change.rotation[2];
        const moved =
          Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05 || Math.abs(change.scale - 1) > 0.001 || Math.abs(spin) > 0.05;
        const [x, y, w, h] = region.rect;
        return (
          <div key={region.id}>
            {(!object.visible || moved) && (
              // The blur sits on a wrapper so that it softens the clipped edge.
              <div className="vp-layer" style={{ inset: 0, filter: region.feather?.filter }}>
                <div
                  className="vp-layer vp-patch"
                  style={{ ...cloneStyle(asset, region.feather?.rect ?? region.rect, region.patch), clipPath: region.shape }}
                />
              </div>
            )}
            {object.visible && moved && (
              <div
                className="vp-layer"
                style={{
                  ...cloneStyle(asset, region.rect, [0, 0]),
                  left: `${x + dx}%`,
                  top: `${y + dy}%`,
                  clipPath: region.shape,
                  transform: `scale(${change.scale}) rotate(${spin}deg)`,
                  width: `${w}%`,
                  height: `${h}%`,
                }}
              />
            )}
          </div>
        );
      })}

      {["dimmer_dial", "travertine_base"].map((id) => {
        const object = doc.objects.find((o) => o.id === id);
        const region = LAMP_REGIONS.find((r) => r.id === id)!;
        const look = object?.material ? materialFilter(doc, object.material) : null;
        if (!object?.visible || !look) return null;
        const shape = BASE_MATERIAL_SHAPE[id] ?? region.shape;
        return (
          <div key={id}>
            <div
              className="vp-layer"
              style={{ ...cloneStyle(asset, region.rect, [0, 0]), clipPath: shape, filter: look.filter }}
            />
            {look.tint && (
              <div
                className="vp-layer"
                style={{
                  left: `${region.rect[0]}%`,
                  top: `${region.rect[1]}%`,
                  width: `${region.rect[2]}%`,
                  height: `${region.rect[3]}%`,
                  clipPath: shape,
                  background: look.tint,
                  mixBlendMode: "color",
                  opacity: 0.8,
                }}
              />
            )}
          </div>
        );
      })}

      {doc.objects.find((o) => o.id === "dimmer_dial")?.visible && (
        <KnurlOverlay doc={doc} object={doc.objects.find((o) => o.id === "dimmer_dial")!} frame={frame} />
      )}
    </>
  );
}

function ContactShadow({ doc }: { doc: SceneDocument }) {
  const rest = referenceFor(doc).post.ao ?? 0;
  const now = doc.post.ao_enabled ? (doc.post.ao ?? 0) : 0;
  const change = now - rest;
  if (Math.abs(change) < 0.005 || referenceFor(doc).id !== "architectural-desk-lamp") return null;
  return (
    <div
      className="vp-layer"
      style={{
        left: "45%",
        top: "76%",
        width: "34%",
        height: "16%",
        background: `radial-gradient(ellipse 50% 46% at 50% 45%, ${change > 0 ? "#000" : "#5a5b60"} 30%, transparent 100%)`,
        opacity: Math.min(0.95, Math.abs(change) * 1.6),
        mixBlendMode: change > 0 ? "multiply" : "screen",
        maskImage: "linear-gradient(to bottom, transparent 28%, #000 62%)",
      }}
    />
  );
}

interface GizmoProps {
  doc: SceneDocument;
  object: SceneObject;
  scale: number;
}

/** Drag handle shared by the move, rotate and scale tools. */
function useGizmoDrag({ object, scale }: GizmoProps) {
  const tool = useStudio((s) => s.tool);
  const dispatch = useStudio((s) => s.dispatch);
  const start = useRef<{ x: number; y: number; position: Vec3; rotation: Vec3; scale: Vec3; key: string } | null>(null);
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return {
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = {
        x: event.clientX,
        y: event.clientY,
        ...structuredClone(object.transform),
        key: `gizmo-${object.id}-${Date.now()}`,
      };
    },
    onPointerMove(event: PointerEvent<HTMLButtonElement>) {
      const from = start.current;
      if (!from) return;
      const dx = event.clientX - from.x;
      const dy = event.clientY - from.y;
      const base = { type: "SetTransform" as const, object: object.id };
      if (tool === "move") {
        const position: Vec3 = [
          round(from.position[0] + dx / (scale * 1.07)),
          round(from.position[1] - dy / (scale * (190 / 100) * (9 / 16))),
          from.position[2],
        ];
        void dispatch({ ...base, position }, from.key);
      } else if (tool === "rotate") {
        const rotation: Vec3 = [from.rotation[0], from.rotation[1], Math.round((from.rotation[2] + dx * 0.7) * 10) / 10];
        void dispatch({ ...base, rotation }, from.key);
      } else if (tool === "scale") {
        const factor = Math.max(0.1, 1 + (dx - dy) / 160);
        const next = from.scale.map((v) => round(v * factor)) as Vec3;
        void dispatch({ ...base, scale: next }, from.key);
      }
    },
    onPointerUp() {
      start.current = null;
    },
  };
}

function Gizmo(props: GizmoProps & { at: [number, number] }) {
  const tool = useStudio((s) => s.tool);
  const drag = useGizmoDrag(props);
  const [x, y] = props.at;
  const name = props.object.name;
  const size = props.object.size_mm;
  const tag = size ? `${name} · Ø${Math.round(size.diameter)}mm` : name;
  return (
    <>
      <svg className="knob-gizmo" style={{ left: `${x}%`, top: `${y}%` }} viewBox="0 0 160 160" fill="none">
        <circle cx="80" cy="80" r="30" stroke="#c9a86a" strokeWidth="1" strokeDasharray="3 3" opacity="0.65" />
        <circle cx="80" cy="80" r="3" fill="#c9a86a" opacity="0.95" />
        {tool === "move" && (
          <>
            <line x1="80" y1="80" x2="128" y2="91" stroke="#c97463" strokeWidth="1.4" strokeLinecap="round" />
            <polygon points="133,92.1 125.5,87.5 124.2,93.2" fill="#c97463" />
            <line x1="80" y1="80" x2="80" y2="27" stroke="#68ad84" strokeWidth="1.4" strokeLinecap="round" />
            <polygon points="80,21.5 76.9,29 83.1,29" fill="#68ad84" />
            <line x1="80" y1="80" x2="43" y2="99" stroke="#7198ce" strokeWidth="1.4" strokeLinecap="round" />
            <polygon points="38,101.6 46,100.6 43.2,95.4" fill="#7198ce" />
          </>
        )}
        {tool === "rotate" && (
          <g strokeWidth="1.4">
            <ellipse cx="80" cy="80" rx="44" ry="15" stroke="#68ad84" />
            <ellipse cx="80" cy="80" rx="15" ry="44" stroke="#c97463" />
            <circle cx="80" cy="80" r="48" stroke="#7198ce" />
          </g>
        )}
        {tool === "scale" && (
          <g strokeWidth="1.4">
            <path d="M80 80L126 91" stroke="#c97463" />
            <rect x="124" y="88" width="7" height="7" fill="#c97463" />
            <path d="M80 80V30" stroke="#68ad84" />
            <rect x="76.5" y="23" width="7" height="7" fill="#68ad84" />
            <path d="M80 80L45 98" stroke="#7198ce" />
            <rect x="39" y="96" width="7" height="7" fill="#7198ce" />
          </g>
        )}
      </svg>
      {tool !== "select" && !props.object.locked && (
        <button
          className="gizmo-handle"
          style={{ left: `${x}%`, top: `${y}%` }}
          aria-label={`${tool} ${name}`}
          title={`Drag to ${tool} ${name}`}
          {...drag}
        />
      )}
      <div className="knob-tag" style={{ left: `calc(${x}% + 32px)`, top: `calc(${y}% - 50px)` }}>
        <span className="dot" />
        {tag}
      </div>
    </>
  );
}

function Reticle({ at }: { at: [number, number] }) {
  return (
    <svg className="sel-reticle" style={{ left: `${at[0]}%`, top: `${at[1]}%` }} viewBox="0 0 80 80" fill="none">
      <circle cx="40" cy="40" r="27" stroke="#c9a86a" strokeWidth="1.25" opacity="0.88" />
      <path d="M40 7v6M40 67v6M7 40h6M67 40h6" stroke="#c9a86a" strokeWidth="1" opacity="0.65" />
      <circle cx="40" cy="40" r="2" fill="#c9a86a" />
    </svg>
  );
}

/** Where the selection marker sits, in percent of the stage. */
function markerPosition(doc: SceneDocument, object: SceneObject, framing: Framing): [number, number] | null {
  if (!object.anchor) return null;
  // The studio mockup frames the dial a quarter point to the left of its stage anchor.
  const nudge = framing === "studio" && object.id === "dimmer_dial" ? [-0.25, 0.07] : [0, 0];
  const rest = referenceFor(doc).objects.find((o) => o.id === object.id);
  const [dx, dy] = object.light ? [0, 0] : screenOffset(delta(object, rest).position);
  return [object.anchor[0] + nudge[0] + dx, object.anchor[1] + nudge[1] + dy];
}

export function Scene({ framing, children }: { framing: Framing; children?: ReactNode }) {
  const snapshot = useSnapshot();
  const frame = useStudio((s) => s.frame);
  const select = useStudio((s) => s.select);
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: framing === "inset" ? 300 : 900, h: framing === "inset" ? 180 : 700 });

  useLayoutEffect(() => {
    const element = ref.current!;
    const measure = () => setSize({ w: element.clientWidth, h: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const doc = snapshot.document;
  const stage = stageBox(framing, size.w, size.h);
  const image = imageBox(stage);
  const { brightness, layers } = lighting(doc, frame);
  const reference = referenceFor(doc);
  const camera = doc.objects.find((o) => o.camera);
  const restCamera = reference.objects.find((o) => o.id === camera?.id);
  const zoom =
    1 +
    ((camera?.camera?.focal_mm ?? 50) - (restCamera?.camera?.focal_mm ?? 50)) * 0.006 +
    (camera ? animated(doc, camera.id, "dolly", frame) : 0);
  const filter = [shadingFilter(doc.render.shading), `brightness(${brightness.toFixed(3)})`]
    .filter((f) => f && f !== "brightness(1.000)")
    .join(" ");
  const selected = doc.objects.find((o) => o.id === snapshot.selection);
  const marker = selected?.visible ? markerPosition(doc, selected, framing) : null;
  const isLamp = reference.id === "architectural-desk-lamp";
  const floor = doc.objects.find((o) => o.kind === "floor");

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    // The preview may sit inside a scaled stage, so convert through the measured rectangle.
    const x = ((event.clientX - box.left) / box.width) * 100;
    const y = ((event.clientY - box.top) / box.height) * 100;
    if (!isLamp) return;
    const hit = LAMP_REGIONS.find(({ id, rect: [rx, ry, rw, rh] }) => {
      const object = doc.objects.find((o) => o.id === id);
      return object?.visible && x >= rx && x <= rx + rw && y >= ry && y <= ry + rh;
    });
    void select(hit?.id ?? null);
  };

  return (
    <div className="vp-measure" ref={ref}>
      <div
        className={framing === "studio" ? "pro-lamp-stage" : "lamp-stage"}
        style={{ position: "absolute", ...stage }}
      >
        <div className="vp-camera" style={{ transform: zoom === 1 ? undefined : `scale(${zoom})` }}>
          {doc.render_asset ? (
            <div className="vp-render" style={{ ...image, filter: filter || undefined }}>
              <img src={assetUrl(doc.render_asset)} alt={`${doc.name} render`} draggable={false} />
              {isLamp && <LampLayers doc={doc} frame={frame} />}
              <ContactShadow doc={doc} />
              {floor && !floor.visible && <div className="vp-layer vp-floor-grid" />}
              {layers.map((l) => (
                <div
                  key={l.key}
                  className="vp-layer"
                  style={{
                    inset: 0,
                    mixBlendMode: l.blend,
                    opacity: l.opacity,
                    background: `radial-gradient(ellipse 48% 62% at ${l.x}% ${l.y}%, ${l.color}, transparent 100%)`,
                  }}
                />
              ))}
              <div className="vp-hit" onPointerDown={pick} />
            </div>
          ) : (
            <div className="vp-empty" style={{ filter: filter || undefined }}>
              <div className="vp-layer vp-floor-grid" />
            </div>
          )}
        </div>
        {marker && selected && framing === "bot" && (
          <Gizmo doc={doc} object={selected} at={marker} scale={image.width / 100} />
        )}
        {marker && framing === "studio" && <Reticle at={marker} />}
      </div>
      {children}
    </div>
  );
}
