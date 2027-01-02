import type { PointerEvent } from "react";
import type { View } from "../../viewport3d/camera";
import { AXIS_NAMES, layout, type Gizmo, type Handle } from "./gizmo";

const path = (points: [number, number][]) => points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");

function describe(handle: Exclude<Handle, { kind: "free" }>, tool: string, name: string) {
  const axis = AXIS_NAMES[handle.axis];
  if (handle.kind === "ring") return `Rotate ${name} about ${axis}`;
  if (handle.kind === "plane") return `Move ${name} in the ${AXIS_NAMES.filter((a) => a !== axis).join("")} plane`;
  return `${tool === "scale" ? "Scale" : "Move"} ${name} along ${axis}`;
}

export function GizmoOverlay({
  gizmo,
  view,
  name,
  active,
  onGrab,
}: {
  gizmo: Gizmo;
  view: View;
  name: string;
  active: string | null;
  onGrab: (handle: Handle, id: string, event: PointerEvent) => void;
}) {
  return (
    <svg className="gizmo" width={view.width} height={view.height}>
      {layout(gizmo, view).map((shape, i) => {
        if (shape.handle.kind === "free") return null;
        const id = `${shape.handle.kind}-${AXIS_NAMES[shape.handle.axis].toLowerCase()}`;
        const closed = shape.handle.kind === "plane" ? "Z" : "";
        return (
          <g
            key={`${id}-${i}`}
            className={`gz gz-${AXIS_NAMES[shape.handle.axis].toLowerCase()} gz-${shape.handle.kind}${active === id ? " active" : ""}`}
            data-handle={id}
            role="button"
            aria-label={describe(shape.handle, gizmo.tool, name)}
            onPointerDown={(event) => onGrab(shape.handle, id, event)}
          >
            <title>{describe(shape.handle, gizmo.tool, name)}</title>
            {shape.back?.map((run, n) => <path key={n} className="gz-back" d={path(run)} />)}
            <path className="gz-hit" d={path(shape.line) + closed} />
            <path className="gz-line" d={path(shape.line) + closed} />
            {shape.head && <path className="gz-head" d={`${path(shape.head)}Z`} />}
          </g>
        );
      })}
    </svg>
  );
}
