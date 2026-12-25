import { Fragment, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import type { SceneDocument, SceneObject, Transform } from "../../engine/types";
import { useSnapshot, useStudio } from "../../store/studio";
import { usesLiveViewport } from "../../viewport3d/compile";
import { LiveViewport } from "./LiveViewport";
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
import { canDrag, dragTransform } from "./drag";
import { BASE, KNOB, type Rect } from "./plates";
import { knurlOff, previewNote } from "./preview-note";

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
  rect: Rect;
  patch: [number, number];
  shape: string;
  /** Feathers the patch into the shadow the object leaves around it. */
  feather?: { rect: Rect; filter: string };
}

interface Pose {
  dx: number;
  dy: number;
  scale: number;
  spin: number;
}

const STILL: Pose = { dx: 0, dy: 0, scale: 1, spin: 0 };

type Look = ReturnType<typeof materialFilter>;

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

/** Places a layer cut at `rect` where its object now is, scaling about the centre of `about`. */
function placed(rect: Rect, about: Rect, pose: Pose): CSSProperties {
  const [x, y, w, h] = rect;
  const origin = (start: number, size: number, i: 0 | 1) => ((about[i] + about[i + 2] / 2 - start) / size) * 100;
  return {
    left: `${x + pose.dx}%`,
    top: `${y + pose.dy}%`,
    width: `${w}%`,
    height: `${h}%`,
    transformOrigin: `${origin(x, w, 0)}% ${origin(y, h, 1)}%`,
    transform: pose.scale === 1 && !pose.spin ? undefined : `scale(${pose.scale}) rotate(${pose.spin}deg)`,
  };
}

/** A cut-out drawn with its material's filter and tint, clipped to its own silhouette. */
function Sprite({ src, style, look }: { src: string; style: CSSProperties; look: Look }) {
  const url = assetUrl(src);
  return (
    <>
      <img className="vp-layer" src={url} alt="" draggable={false} style={{ ...style, filter: look?.filter }} />
      {look?.tint && (
        <div
          className="vp-layer vp-tint"
          style={{ ...style, background: look.tint, maskImage: `url(${url})`, maskSize: "100% 100%" }}
        />
      )}
    </>
  );
}

function KnobLayers({ doc, frame, stemAtRest }: { doc: SceneDocument; frame: number; stemAtRest: boolean }) {
  const dial = doc.objects.find((o) => o.id === "dimmer_dial");
  if (!dial) return null;
  const reference = referenceFor(doc).objects.find((o) => o.id === dial.id);
  const change = delta(dial, reference);
  const [dx, dy] = screenOffset(change.position);
  const pose = { dx, dy, scale: change.scale, spin: 0 };
  const moved = Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05 || Math.abs(change.scale - 1) > 0.001;
  // Rotation is about the knob's own axis, which on screen reads as the ridges rolling past.
  const teeth = dial.modifiers?.find((m) => m.id === "radial_knurl")?.params.teeth ?? 48;
  const turns = (change.rotation[2] + animated(doc, dial.id, "rotation.z", frame)) / (360 / Math.max(3, teeth));
  const roll = (turns - Math.floor(turns)) * KNOB.ridgePitch;
  const rolled = Math.abs(turns) > 0.01;
  const smooth = knurlOff(dial);
  const look = dial.material ? materialFilter(doc, dial.material) : null;
  const region = LAMP_REGIONS[0];

  return (
    <>
      {(!dial.visible || moved) &&
        (stemAtRest ? (
          <img
            className="vp-layer"
            src={assetUrl(KNOB.plate)}
            alt=""
            draggable={false}
            style={placed(KNOB.rect, KNOB.rect, STILL)}
          />
        ) : (
          <div
            className="vp-layer vp-patch"
            style={{ ...cloneStyle(assetUrl(doc.render_asset!), region.rect, region.patch), clipPath: region.shape }}
          />
        ))}
      {dial.visible && (moved || rolled || smooth || look) && (
        <>
          <Sprite src={KNOB.sprite} style={placed(KNOB.rect, region.rect, pose)} look={look} />
          {(rolled || smooth) && (
            <div
              className="vp-layer vp-ridges"
              style={{
                ...placed(KNOB.rect, region.rect, pose),
                clipPath: KNOB.ridges,
                filter: [look?.filter, smooth ? "blur(1.6px)" : ""].filter(Boolean).join(" ") || undefined,
              }}
            >
              <img src={assetUrl(KNOB.sprite)} alt="" draggable={false} style={{ transform: `translateY(${roll}%)` }} />
              {look?.tint && <div className="vp-layer vp-tint" style={{ inset: 0, background: look.tint }} />}
            </div>
          )}
        </>
      )}
    </>
  );
}

function LampLayers({ doc, frame }: { doc: SceneDocument; frame: number }) {
  const asset = assetUrl(doc.render_asset!);
  const reference = referenceFor(doc);
  const poseOf = (object: SceneObject) => {
    const change = delta(object, reference.objects.find((o) => o.id === object.id));
    const [dx, dy] = screenOffset(change.position);
    const pose = { dx, dy, scale: change.scale, spin: change.rotation[2] };
    const moved =
      Math.abs(dx) > 0.05 ||
      Math.abs(dy) > 0.05 ||
      Math.abs(change.scale - 1) > 0.001 ||
      Math.abs(change.rotation[2]) > 0.05;
    return { pose, moved };
  };
  const stem = doc.objects.find((o) => o.id === "stem_tube");
  const stemAtRest = !!stem?.visible && !poseOf(stem).moved;

  return (
    <>
      {[...LAMP_REGIONS].reverse().map((region) => {
        if (region.id === "dimmer_dial") {
          return <KnobLayers key={region.id} doc={doc} frame={frame} stemAtRest={stemAtRest} />;
        }
        const object = doc.objects.find((o) => o.id === region.id);
        if (!object) return null;
        const { pose, moved } = poseOf(object);
        const look =
          region.id === "travertine_base" && object.material ? materialFilter(doc, object.material) : null;
        return (
          <Fragment key={region.id}>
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
                  ...placed(region.rect, region.rect, pose),
                  clipPath: region.shape,
                }}
              />
            )}
            {object.visible && look && <Sprite src={BASE.sprite} style={placed(BASE.rect, region.rect, pose)} look={look} />}
          </Fragment>
        );
      })}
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

/** Drag handle shared by the move, rotate and scale tools. `scale` is the on-screen image width. */
function useGizmoDrag({ object, scale }: GizmoProps) {
  const tool = useStudio((s) => s.tool);
  const dispatch = useStudio((s) => s.dispatch);
  const start = useRef<{ x: number; y: number; from: Transform; key: string } | null>(null);
  return {
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      start.current = {
        x: event.clientX,
        y: event.clientY,
        from: structuredClone(object.transform),
        key: `gizmo-${object.id}-${Date.now()}`,
      };
    },
    onPointerMove(event: PointerEvent<HTMLButtonElement>) {
      const drag = start.current;
      if (!drag || tool === "select") return;
      const change = dragTransform(tool, drag.from, event.clientX - drag.x, event.clientY - drag.y, scale);
      void dispatch({ type: "SetTransform", object: object.id, ...change }, drag.key);
    },
    onPointerUp() {
      start.current = null;
    },
  };
}

function Gizmo(props: GizmoProps & { at: [number, number]; stageWidth: number; visibleRight: number }) {
  const tool = useStudio((s) => s.tool);
  const drag = useGizmoDrag(props);
  const [x, y] = props.at;
  const name = props.object.name;
  const size = props.object.size_mm;
  const tag = !size
    ? name
    : size.rectangular
      ? `${name} · ${Math.round(size.diameter)} × ${Math.round(size.height)}mm`
      : `${name} · Ø${Math.round(size.diameter)}mm`;
  const movable = canDrag(props.doc, props.object);
  const axes = movable ? tool : "select";
  const centre = (x / 100) * props.stageWidth;
  // Kept inside the pane in narrow windows; the label is 10px monospace.
  const left = Math.min(centre + 32, props.visibleRight - (tag.length * 6.2 + 34));
  // A label pushed back over the gizmo goes above the vertical arrow instead.
  const rise = left < centre + 14 ? 84 : 50;
  return (
    <>
      <svg className="knob-gizmo" style={{ left: `${x}%`, top: `${y}%` }} viewBox="0 0 160 160" fill="none">
        <circle cx="80" cy="80" r="30" style={{ stroke: "var(--accent)" }} strokeWidth="1" strokeDasharray="3 3" opacity="0.65" />
        <circle cx="80" cy="80" r="3" style={{ fill: "var(--accent)" }} opacity="0.95" />
        {axes === "move" && (
          <>
            <line x1="80" y1="80" x2="128" y2="91" stroke="#c97463" strokeWidth="1.4" strokeLinecap="round" />
            <polygon points="133,92.1 125.5,87.5 124.2,93.2" fill="#c97463" />
            <line x1="80" y1="80" x2="80" y2="27" stroke="#68ad84" strokeWidth="1.4" strokeLinecap="round" />
            <polygon points="80,21.5 76.9,29 83.1,29" fill="#68ad84" />
            <line x1="80" y1="80" x2="43" y2="99" stroke="#7198ce" strokeWidth="1.4" strokeLinecap="round" />
            <polygon points="38,101.6 46,100.6 43.2,95.4" fill="#7198ce" />
          </>
        )}
        {axes === "rotate" && (
          <g strokeWidth="1.4">
            <ellipse cx="80" cy="80" rx="44" ry="15" stroke="#68ad84" />
            <ellipse cx="80" cy="80" rx="15" ry="44" stroke="#c97463" />
            <circle cx="80" cy="80" r="48" stroke="#7198ce" />
          </g>
        )}
        {axes === "scale" && (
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
      {axes !== "select" && !props.object.locked && (
        <button
          className="gizmo-handle"
          style={{ left: `${x}%`, top: `${y}%` }}
          aria-label={`${tool} ${name}`}
          title={`Drag to ${tool} ${name}`}
          {...drag}
        />
      )}
      <div className="knob-tag" style={{ left, top: `calc(${y}% - ${rise}px)` }}>
        <span className="dot" />
        {tag}
      </div>
      {!movable && tool !== "select" && (
        <div className="knob-hint" role="note" style={{ left, top: `calc(${y}% - ${rise - 24}px)` }}>
          Can’t be dragged on the sample image
        </div>
      )}
    </>
  );
}

function Reticle({ at }: { at: [number, number] }) {
  return (
    <svg className="sel-reticle" style={{ left: `${at[0]}%`, top: `${at[1]}%` }} viewBox="0 0 80 80" fill="none">
      <circle cx="40" cy="40" r="27" style={{ stroke: "var(--accent)" }} strokeWidth="1.25" opacity="0.88" />
      <path d="M40 7v6M40 67v6M7 40h6M67 40h6" style={{ stroke: "var(--accent)" }} strokeWidth="1" opacity="0.65" />
      <circle cx="40" cy="40" r="2" style={{ fill: "var(--accent)" }} />
    </svg>
  );
}

// Matches `transform-origin` on `.vp-camera`, in percent of the stage.
const CAMERA_ORIGIN = [66, 52];

/** Where the selection marker sits, in percent of the stage. */
function markerPosition(
  doc: SceneDocument,
  object: SceneObject,
  framing: Framing,
  stage: Box,
  image: Box,
  zoom: number,
): [number, number] | null {
  if (!object.anchor) return null;
  // The studio mockup frames the dial a quarter point to the left of its stage anchor.
  const nudge = framing === "studio" && object.id === "dimmer_dial" ? [-0.25, 0.07] : [0, 0];
  const rest = referenceFor(doc).objects.find((o) => o.id === object.id);
  const [dx, dy] = object.light ? [0, 0] : screenOffset(delta(object, rest).position);
  const at = [
    object.anchor[0] + nudge[0] + dx * (image.width / stage.width),
    object.anchor[1] + nudge[1] + dy * (image.height / stage.height),
  ];
  return [0, 1].map((i) => CAMERA_ORIGIN[i] + (at[i] - CAMERA_ORIGIN[i]) * zoom) as [number, number];
}

/** Scenes with real geometry are drawn in 3D; sample projects keep their picture. */
export function Scene(props: { framing: Framing; children?: ReactNode }) {
  const doc = useSnapshot().document;
  return usesLiveViewport(doc) ? <LiveViewport {...props} /> : <SampleScene {...props} />;
}

function SampleScene({ framing, children }: { framing: Framing; children?: ReactNode }) {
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
  const marker = selected?.visible ? markerPosition(doc, selected, framing, stage, image, zoom) : null;
  const isLamp = reference.id === "architectural-desk-lamp";
  const floor = doc.objects.find((o) => o.kind === "floor");
  const approximate = previewNote(doc, isLamp);

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    // The preview may sit inside a scaled stage, so convert through the measured rectangle.
    const x = ((event.clientX - box.left) / box.width) * 100;
    const y = ((event.clientY - box.top) / box.height) * 100;
    if (!isLamp) return;
    const hit = LAMP_REGIONS.find(({ id, rect: [rx, ry, rw, rh] }) => {
      const object = doc.objects.find((o) => o.id === id);
      if (!object?.visible) return false;
      const [dx, dy] = screenOffset(delta(object, reference.objects.find((o) => o.id === id)).position);
      return x >= rx + dx && x <= rx + dx + rw && y >= ry + dy && y <= ry + dy + rh;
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
          <div className="vp-render" style={{ ...image, filter: filter || undefined }}>
            <img src={assetUrl(doc.render_asset!)} alt={`${doc.name} render`} draggable={false} />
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
        </div>
        {marker && selected && framing === "bot" && (
          <Gizmo doc={doc} object={selected} at={marker} scale={image.width * zoom} stageWidth={stage.width} visibleRight={size.w - stage.left} />
        )}
        {marker && framing === "studio" && <Reticle at={marker} />}
      </div>
      {approximate && (
        <div className={`vp-approx${framing === "inset" ? " compact" : ""}`} role="note">
          {approximate}
        </div>
      )}
      {children}
    </div>
  );
}
