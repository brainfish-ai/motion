import {
  activeProvider,
  chain,
  connectionKey,
  hasKey,
  modelName,
  providerOf,
  targetLabel,
  usableTarget,
  type Routing,
} from "../agent/routing";
import { useStudio } from "../store/studio";
import { isDesktop } from "../transport";

/**
 * Who will answer the next prompt: the first model of the planner's route that can be
 * called. A green dot is reserved for one that has actually answered or passed a test.
 */
export function modelStatus(
  routing: Routing,
  keys: Record<string, boolean>,
  tested: Record<string, boolean>,
  desktop: boolean,
) {
  // The browser preview never calls a model, whatever is configured.
  const target = desktop ? usableTarget(routing, keys, "planner") : undefined;
  if (!target) {
    const active = activeProvider(routing);
    const missing = desktop && active && !hasKey(routing, keys, active.id) ? active : undefined;
    const configured = modelName(chain(routing, "planner")[0]?.model ?? "");
    return {
      connected: false,
      local: true,
      name: "Local rules",
      hint: missing ? `Connect ${missing.short}` : "Set up a model",
      title: missing
        ? `No API key is stored for ${missing.label}, so the built-in rules answer. Configured: ${configured}.`
        : `No model is connected, so the built-in rules answer. Configured: ${configured}.`,
      target: undefined,
    };
  }
  const connected = !!tested[connectionKey(routing, target.provider)];
  const name = modelName(target.model);
  const via = providerOf(routing, target.provider)?.label ?? target.provider;
  const fast = usableTarget(routing, keys, "fast_coder");
  return {
    connected,
    local: false,
    name,
    hint: `Fast: ${fast ? targetLabel(routing, fast) : "not connected"}`,
    title: connected
      ? `${name} is connected through ${via}`
      : `${name} through ${via} is not tested yet. Test the connection in Models.`,
    target,
  };
}

export function useModelStatus() {
  const routing = useStudio((s) => s.routing);
  const keys = useStudio((s) => s.keys);
  const tested = useStudio((s) => s.connected);
  return modelStatus(routing, keys, tested, isDesktop);
}
