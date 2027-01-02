import { useCallback, useState } from "react";
import { PRESETS, applyPreset, chain, fastLabel, modelName } from "../../agent/routing";
import { useStudio } from "../../store/studio";
import { isDesktop } from "../../transport";
import { useModelStatus } from "../model-status";
import { Icon } from "../Icon";
import { Popover } from "../Popover";

export function ModelPair() {
  const routing = useStudio((s) => s.routing);
  const save = useStudio((s) => s.saveRouting);
  const set = useStudio((s) => s.set);
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const model = useModelStatus();
  return (
    <Popover
      open={open}
      onClose={close}
      align="left"
      trigger={
        <button className="hc-pill" aria-label="Model pair" aria-expanded={open} title={model.title} onClick={() => setOpen(!open)}>
          <span className={model.connected ? "dot-success" : "dot-muted"} style={{ width: 5, height: 5 }} />
          <span>
            {isDesktop && model.local ? (
              <>
                <strong>{model.name}</strong> · {model.hint}
              </>
            ) : (
              <>
                <strong>{modelName(model.target?.model ?? chain(routing, "planner")[0]?.model ?? "")}</strong> + {fastLabel(routing)}
              </>
            )}
          </span>
          <Icon name="chevronDown" style={{ color: "var(--ink-3)" }} />
        </button>
      }
    >
      <div className="popover-title">Model pair</div>
      {PRESETS.map((preset) => (
        <button
          key={preset.id}
          className="menu-item"
          onClick={() => {
            close();
            void save(applyPreset(routing, preset));
          }}
        >
          <span>
            {preset.label}
            <span className="meta">
              {"  "}
              {modelName(preset.roles.planner!.model!)}
            </span>
          </span>
          {routing.active_preset === preset.id && <Icon name="check" />}
        </button>
      ))}
      <button
        className="menu-item"
        onClick={(event) => {
          // The menu unmounts, so leave focus on its trigger for the sheet to return to.
          event.currentTarget.closest(".popover-anchor")?.querySelector("button")?.focus();
          close();
          set({ modal: "models", modelsSection: "roles" });
        }}
      >
        Customize roles…
      </button>
    </Popover>
  );
}
