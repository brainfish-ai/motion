import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** A key that groups every change made during one drag into a single undo step. */
let gesture = 0;
const nextGesture = (name: string) => `${name}-${++gesture}`;

interface SliderProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  neutral?: boolean;
  format?: (v: number) => string;
  disabled?: boolean;
  title?: string;
  onChange(value: number, coalesce: string): void;
}

export function Slider({
  label,
  value,
  min = 0,
  max = 1,
  step = 0.01,
  neutral,
  format = (v) => v.toFixed(2),
  disabled,
  title,
  onChange,
}: SliderProps) {
  const key = useRef("");
  const percent = `${clamp((value - min) / (max - min), 0, 1) * 100}%`;
  const snap = (v: number) => Number(clamp(Math.round(v / step) * step, min, max).toFixed(4));

  const seek = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    onChange(snap(min + ((event.clientX - box.left) / box.width) * (max - min)), key.current);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const direction = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
    if (!direction || disabled) return;
    event.preventDefault();
    onChange(snap(value + direction * step * (event.shiftKey ? 10 : 1)), `${label}-keys`);
  };

  return (
    <div className={`slider-row${disabled ? " disabled" : ""}`} title={title}>
      <span className="sl-lbl">{label}</span>
      <div
        className="sl-track"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-disabled={disabled}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          if (disabled) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          key.current = nextGesture(label);
          seek(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) seek(event);
        }}
      >
        <div className={`sl-fill${neutral ? " neutral" : ""}`} style={{ width: percent }} />
        <div className="sl-thumb" style={{ left: percent }} />
      </div>
      <span className="sl-val">{format(value)}</span>
    </div>
  );
}

interface NumberProps {
  value: number;
  label: string;
  axis?: "x" | "y" | "z";
  decimals: number;
  suffix?: string;
  step?: number;
  disabled?: boolean;
  min?: number;
  max?: number;
  title?: string;
  onCommit(value: number): void;
}

/** Click to type, or use the arrow keys to nudge. */
export function NumberBox(props: NumberProps) {
  const { value, label, axis, decimals, suffix = "", step = 0.01, disabled, onCommit } = props;
  const { min = -Infinity, max = Infinity, title } = props;
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const commit = () => {
    if (draft !== null && !cancelled.current) {
      const parsed = Number(draft);
      if (draft.trim() !== "" && Number.isFinite(parsed) && parsed !== value) onCommit(parsed);
    }
    cancelled.current = false;
    setDraft(null);
  };
  return (
    <label className="num-box" title={title}>
      {axis && <span className={`ax ${axis}`}>{axis.toUpperCase()}</span>}
      <input
        className="bare-input"
        inputMode="decimal"
        aria-label={label}
        disabled={disabled}
        value={draft ?? `${value.toFixed(decimals)}${suffix}`}
        onFocus={(e) => {
          setDraft(value.toFixed(decimals));
          const input = e.currentTarget;
          requestAnimationFrame(() => input.select());
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") {
            // The field reverts; the layer behind it stays open.
            e.stopPropagation();
            cancelled.current = true;
            e.currentTarget.blur();
          } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const next = clamp(Number((value + (e.key === "ArrowUp" ? step : -step)).toFixed(4)), min, max);
            onCommit(next);
            setDraft(next.toFixed(decimals));
          }
        }}
      />
    </label>
  );
}

interface SegmentedProps {
  label: string;
  options: string[];
  value: number;
  disabled?: boolean;
  onChange(value: number): void;
}

export function Segmented({ label, options, value, disabled, onChange }: SegmentedProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (!step || disabled) return;
    event.preventDefault();
    const next = (value + step + options.length) % options.length;
    onChange(next);
    (event.currentTarget.children[next] as HTMLElement).focus();
  };
  return (
    <div className={`seg-row${disabled ? " disabled" : ""}`}>
      <span className="sl-lbl">{label}</span>
      <div className="seg-pills" role="radiogroup" aria-label={label} onKeyDown={onKeyDown}>
        {options.map((option, i) => (
          <button
            key={option}
            role="radio"
            aria-checked={i === value}
            tabIndex={i === Math.max(value, 0) ? 0 : -1}
            disabled={disabled}
            className={`seg-btn${i === value ? " active" : ""}`}
            onClick={() => i !== value && onChange(i)}
          >
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Toggle({
  on,
  label,
  disabled,
  onChange,
}: {
  on: boolean;
  label: string;
  disabled?: boolean;
  onChange(on: boolean): void;
}) {
  return (
    <button
      className={`toggle-sw${on ? "" : " off"}`}
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
    />
  );
}
