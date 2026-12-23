import { connectionKey, modelName, providerOf } from "../agent/routing";
import { useStudio } from "../store/studio";
import { isDesktop } from "../transport";

/** Who will answer the next prompt. A green dot is reserved for `connected`. */
export function useModelStatus() {
  const routing = useStudio((s) => s.routing);
  const keys = useStudio((s) => s.keys);
  const tested = useStudio((s) => s.connected);
  const { provider: id, model } = routing.roles.planner;
  const provider = providerOf(routing, id);
  // The browser preview never calls a model, whatever is configured.
  const usable = isDesktop && !!model && !!provider && (!provider.needs_key || !!keys[id]);
  const connected = usable && !!tested[connectionKey(routing, id)];
  const configured = modelName(model);
  return {
    connected,
    local: !usable,
    name: usable ? configured : "Local rules",
    title: connected
      ? `${configured} is connected`
      : usable
        ? `${configured} is not tested yet. Test the connection in Models.`
        : `No model is connected, so the built-in rules answer. Configured: ${configured}.`,
  };
}
