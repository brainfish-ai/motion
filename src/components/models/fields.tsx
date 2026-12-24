import { useEffect, useState, type ReactNode } from "react";
import { connectionKey, type ConnectionReport, type Routing } from "../../agent/routing";
import { useStudio } from "../../store/studio";
import { isDesktop, transport } from "../../transport";
import { Icon } from "../Icon";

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

/** A number edited in place inside a settings card. Invalid input snaps back. */
export function CardNumber({
  label,
  value,
  min,
  max,
  format,
  brass,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  format(value: number): string;
  brass?: boolean;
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
      style={{ width: `${Math.max(3, shown.length) + 0.5}ch`, color: brass ? "var(--brass-bright)" : undefined }}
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
        className={!report ? "dot-muted" : !report.ok ? "dot-rust" : isDesktop ? "dot-sage" : "dot-muted"}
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
