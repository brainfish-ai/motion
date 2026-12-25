import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { connectionKey, type ConnectionReport, type Routing } from "../../agent/routing";
import { useStudio } from "../../store/studio";
import { isDesktop, transport } from "../../transport";
import { Icon } from "../Icon";
import { Popover } from "../Popover";

/** A styled field with a native select laid over it, so keyboard and screen readers keep working. */
export function Select({
  label,
  value,
  options,
  onChange,
  display,
  sans,
  disabled,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange(value: string): void;
  display: ReactNode;
  sans?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className={`f-input select${sans ? " sans" : ""}`}>
      <span className="f-value">{display}</span>
      <Icon name="chevronDown" style={{ color: "var(--ink-3)" }} />
      <select aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/** A provider picker. A native select cannot draw a logo in its options, so this is a listbox. */
export function ProviderSelect({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  options: { value: string; label: ReactNode; shown?: ReactNode }[];
  onChange(value: string): void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const shownId = useId();
  const chosen = options.find((o) => o.value === value);

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  const move = (event: KeyboardEvent) => {
    if (event.key === "Tab") return close();
    const items = [...list.current!.querySelectorAll<HTMLElement>('[role="option"]')];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    items[Math.max(0, Math.min(items.length - 1, to))]?.focus();
  };

  return (
    <div className="provider-select">
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        align="left"
        trigger={
          <button
            ref={trigger}
            type="button"
            className="f-input sans"
            aria-label={label}
            aria-describedby={shownId}
            aria-haspopup="listbox"
            data-value={value}
            disabled={disabled}
            onClick={() => setOpen(!open)}
            onKeyDown={(event) => {
              if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
              event.preventDefault();
              setOpen(true);
            }}
          >
            <span className="f-value" id={shownId}>
              {chosen?.shown ?? chosen?.label}
            </span>
            <Icon name="chevronDown" style={{ color: "var(--ink-3)" }} />
          </button>
        }
      >
        <div className="provider-list" role="listbox" aria-label={label} ref={list} onKeyDown={move}>
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="option"
              className="provider-option"
              aria-selected={o.value === value}
              data-value={o.value}
              onClick={() => {
                if (o.value !== value) onChange(o.value);
                close();
              }}
            >
              {o.label}
            </button>
          ))}
        </div>
      </Popover>
    </div>
  );
}

/** A number edited in place inside a settings card. Invalid input snaps back. */
export function CardNumber({
  label,
  value,
  min,
  max,
  format,
  accent,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  format(value: number): string;
  accent?: boolean;
  onChange(value: number): void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    const parsed = Number(draft?.replace(/[$,\s]/g, ""));
    if (draft?.trim() && Number.isFinite(parsed)) onChange(Math.min(max, Math.max(min, parsed)));
    setDraft(null);
  };
  const shown = draft ?? format(value);
  return (
    <input
      className="bare-input card-number num"
      style={{ width: `${Math.max(3, shown.length) + 0.5}ch`, color: accent ? "var(--accent-text)" : undefined }}
      aria-label={label}
      inputMode="decimal"
      value={shown}
      onFocus={() => setDraft(String(value))}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

/** Test Connection for one provider. The preview never touches the network and says so. */
export function useConnectionTest(routing: Routing, provider: string) {
  const [state, setState] = useState<{ testing: boolean; report: ConnectionReport | null }>({
    testing: false,
    report: null,
  });
  const endpoint = routing.providers.find((p) => p.id === provider)?.base_url;
  useEffect(() => setState({ testing: false, report: null }), [provider, endpoint]);

  const run = async () => {
    setState({ testing: true, report: null });
    try {
      const report = await transport.testConnection(routing, provider);
      setState({ testing: false, report });
      if (isDesktop) {
        const { connected, set } = useStudio.getState();
        set({ connected: { ...connected, [connectionKey(routing, provider)]: report.ok } });
      }
    } catch (error) {
      setState({ testing: false, report: { ok: false, message: String(error), latency_ms: 0 } });
    }
  };

  const { testing, report } = state;
  const label = testing
    ? "Testing…"
    : !report
      ? "Test Connection"
      : !report.ok
        ? isDesktop
          ? "Test failed"
          : "Not tested · no key"
        : isDesktop
          ? `Connected · ${report.latency_ms} ms`
          : "Simulated check passed";

  const button = (
    <button className={`test-btn${report && !report.ok ? " failed" : ""}`} onClick={run} disabled={testing || !provider}>
      <span
        className={!report ? "dot-muted" : !report.ok ? "dot-danger" : isDesktop ? "dot-success" : "dot-muted"}
        style={{ width: 5, height: 5 }}
      />
      {label}
    </button>
  );
  const note = report ? (
    <div className="test-note" role="status">
      {report.message}
    </div>
  ) : null;
  return { button, note };
}
