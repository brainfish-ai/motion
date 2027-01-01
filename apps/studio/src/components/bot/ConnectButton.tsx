import { activeProvider, hasKey } from "../../agent/routing";
import { useStudio } from "../../store/studio";
import { Icon } from "../Icon";

/** Shown with a reply no model could give: opens Models where the fix is. */
export function ConnectButton() {
  const routing = useStudio((s) => s.routing);
  const keys = useStudio((s) => s.keys);
  const set = useStudio((s) => s.set);
  const active = activeProvider(routing);
  const missing = active && !hasKey(routing, keys, active.id) ? active : undefined;
  return (
    <button
      type="button"
      className="btn btn-subtle connect-btn"
      onClick={() =>
        set({ modal: "models", modelsSection: missing ? `provider:${missing.id}` : "roles", popover: null })
      }
    >
      <Icon name="key" />
      {missing ? `Connect ${missing.label}` : "Open Models"}
    </button>
  );
}
