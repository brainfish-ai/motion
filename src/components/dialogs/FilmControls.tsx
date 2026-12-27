// Path tracer settings, shown in the export dialog when Film is the render mode.

import type { FilmSettings } from "../../transport/types";
import { FILM_PRESETS } from "../../viewport3d/film";
import { NumberBox, Segmented, Slider, Toggle } from "../controls";

const DENOISERS = [
  { value: "auto", label: "Auto (OIDN → A-Trous)" },
  { value: "atrous", label: "A-Trous" },
  { value: "off", label: "Off" },
] as const;

const DEVICES = [
  { value: "auto", label: "Auto" },
  { value: "gpu", label: "GPU" },
  { value: "cpu", label: "CPU" },
] as const;

const TONE_MAPS = [
  { value: "agx", label: "AgX" },
  { value: "aces", label: "ACES" },
  { value: "neutral", label: "Neutral" },
] as const;

const DEFAULT_FOG = 0.03;

interface Props {
  settings: FilmSettings;
  disabled: boolean;
  onChange(patch: Partial<FilmSettings>): void;
}

export function FilmControls({ settings, disabled, onChange }: Props) {
  const preset = FILM_PRESETS.findIndex((p) => p.samples === settings.samples && p.bounces === settings.bounces);

  const choice = <K extends "denoiser" | "device" | "toneMapping">(
    label: string,
    key: K,
    options: readonly { value: FilmSettings[K]; label: string }[],
  ) => (
    <Segmented
      label={label}
      options={options.map((o) => o.label)}
      value={options.findIndex((o) => o.value === settings[key])}
      disabled={disabled}
      onChange={(i) => onChange({ [key]: options[i].value })}
    />
  );

  const count = (label: string, key: "samples" | "bounces", max: number, step: number) => (
    <>
      <span className="sl-lbl">{label}</span>
      <NumberBox
        label={label}
        value={settings[key]}
        decimals={0}
        step={step}
        min={1}
        max={max}
        disabled={disabled}
        onCommit={(v) => onChange({ [key]: Math.min(max, Math.max(1, Math.round(v))) })}
      />
    </>
  );

  return (
    <div className="film-panel" role="group" aria-label="Film settings">
      <div className="film-group">
        <span className="film-head">Quality</span>
        <Segmented
          label="Preset"
          options={FILM_PRESETS.map((p) => p.label)}
          value={preset}
          disabled={disabled}
          onChange={(i) => onChange({ samples: FILM_PRESETS[i].samples, bounces: FILM_PRESETS[i].bounces })}
        />
        <div className="film-counts">
          {count("Samples", "samples", 4096, 16)}
          {count("Bounces", "bounces", 32, 1)}
        </div>
        {choice("Denoiser", "denoiser", DENOISERS)}
        {choice("Device", "device", DEVICES)}
      </div>
      <div className="film-group">
        <span className="film-head">Camera and atmosphere</span>
        <Slider
          label="Aperture"
          title="Lens radius. 0 keeps everything sharp."
          value={settings.aperture}
          max={0.1}
          step={0.002}
          format={(v) => (v === 0 ? "Off" : v.toFixed(3))}
          disabled={disabled}
          onChange={(aperture) => onChange({ aperture })}
        />
        <Slider
          label="Focus"
          title="Distance to the plane of focus. Auto focuses on the camera target."
          value={settings.focusDistance ?? 0}
          max={20}
          step={0.1}
          format={(v) => (v === 0 ? "Auto" : v.toFixed(1))}
          disabled={disabled}
          onChange={(v) => onChange({ focusDistance: v === 0 ? null : v })}
        />
        <Slider
          label="Exposure"
          title="Stops added to the scene's own exposure."
          value={settings.exposure}
          min={-3}
          max={3}
          step={0.1}
          format={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}`}
          disabled={disabled}
          onChange={(exposure) => onChange({ exposure })}
        />
        {choice("Tone map", "toneMapping", TONE_MAPS)}
        <div className="film-toggle">
          <span className="sl-lbl">Volumetrics</span>
          <Toggle
            label="Volumetrics"
            on={settings.fogDensity !== null}
            disabled={disabled}
            onChange={(on) => onChange({ fogDensity: on ? DEFAULT_FOG : null })}
          />
        </div>
        {settings.fogDensity !== null && (
          <Slider
            label="Fog density"
            value={settings.fogDensity}
            min={0.005}
            max={0.2}
            step={0.005}
            format={(v) => v.toFixed(3)}
            disabled={disabled}
            onChange={(fogDensity) => onChange({ fogDensity })}
          />
        )}
      </div>
    </div>
  );
}
