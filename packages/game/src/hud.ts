/**
 * The HUD is data: a game returns it, the host draws it
 * (`@motion-sdk/game/dom`), and tests and agents can read it.
 */

export type Anchor = "top-left" | "top" | "top-right" | "center" | "bottom-left" | "bottom" | "bottom-right";
export type Tone = "neutral" | "good" | "warn" | "bad" | "accent";

export interface ScoreRow {
  name: string;
  /** A CSS colour chip next to the name. */
  color: string;
  serving?: boolean;
  cells: string[];
}

export type HudItem =
  | { kind: "score"; id: string; anchor: Anchor; columns: string[]; rows: ScoreRow[]; note?: string }
  | { kind: "banner"; id: string; anchor: Anchor; text: string; sub?: string; tone?: Tone }
  /** `value` 0 to 1; `zones` are `[from, to, tone]` bands on the track. */
  | { kind: "meter"; id: string; anchor: Anchor; label: string; value: number; zones?: [number, number, Tone][]; tone?: Tone }
  | { kind: "text"; id: string; anchor: Anchor; text: string; tone?: Tone }
  | { kind: "keys"; id: string; anchor: Anchor; keys: [string, string][] }
  /** Pressing it presses `action` for one step. */
  | { kind: "button"; id: string; anchor: Anchor; label: string; action: string };

export type HudModel = HudItem[];
