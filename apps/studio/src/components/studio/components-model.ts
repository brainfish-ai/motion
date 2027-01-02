import type { Components, SceneObject } from "../../engine/types";
import type { IconName } from "../Icon";

export type ComponentKind = keyof Components;

export const COMPONENT_META: Record<ComponentKind, { label: string; icon: IconName }> = {
  level: { label: "Level", icon: "layers" },
  rigid_body: { label: "Rigid body", icon: "cube" },
  collider: { label: "Collider", icon: "shape" },
  controller: { label: "Controller", icon: "zap" },
  script: { label: "Script", icon: "fileCode" },
};

/** The components an object may carry; only a group can be a level. */
export function componentKinds(object: SceneObject): ComponentKind[] {
  const kinds: ComponentKind[] = ["rigid_body", "collider", "controller", "script"];
  return object.kind === "group" || object.components?.level ? ["level", ...kinds] : kinds;
}

/** The whole component set with one replaced or removed, as `SetComponents` takes it. */
export function withComponent<K extends ComponentKind>(
  components: Components,
  kind: K,
  value: Components[K] | undefined,
): Components | null {
  const next: Components = { ...components, [kind]: value };
  if (value === undefined) delete next[kind];
  return Object.keys(next).length ? next : null;
}
