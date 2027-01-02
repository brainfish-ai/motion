/**
 * The browser side of a game: keyboard, gamepad and touch into input
 * snapshots, a HUD drawn from data, and synthesized sound effects.
 */
import type { GameEvent } from "./game.ts";
import type { Anchor, HudItem, HudModel } from "./hud.ts";
import type { ActionMap, InputSnapshot } from "./input.ts";

export interface InputCollector {
  /** Everything since the last call; presses shorter than a frame are kept. */
  snapshot(): InputSnapshot;
  /** For on-screen controls. */
  press(action: string): void;
  release(action: string): void;
  stick(x: number, y: number): void;
  /** Drop every held key, such as on pause or blur. */
  clear(): void;
  dispose(): void;
}

const editable = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export interface CollectorOptions {
  /** Keys are ignored while this returns false. */
  active?: () => boolean;
}

export function createInput(actions: ActionMap, options: CollectorOptions = {}): InputCollector {
  const keys = new Set<string>();
  const virtual = new Set<string>();
  const pressed = new Set<string>();
  const released = new Set<string>();
  let padHeld = new Set<string>();
  let stick = [0, 0] as [number, number];

  const bound = new Set<string>();
  for (const b of Object.values(actions.buttons)) b.keys?.forEach((k) => bound.add(k));
  for (const a of Object.values(actions.axes)) [...(a.negative ?? []), ...(a.positive ?? [])].forEach((k) => bound.add(k));

  const buttonsFor = (code: string) =>
    Object.entries(actions.buttons)
      .filter(([, b]) => b.keys?.includes(code))
      .map(([name]) => name);

  const onDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || editable(e.target) || options.active?.() === false) return;
    if (!bound.has(e.code)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    keys.add(e.code);
    for (const a of buttonsFor(e.code)) pressed.add(a);
  };
  const onUp = (e: KeyboardEvent) => {
    if (!keys.delete(e.code)) return;
    for (const a of buttonsFor(e.code)) released.add(a);
  };
  const clear = () => {
    keys.clear();
    virtual.clear();
    stick = [0, 0];
  };
  window.addEventListener("keydown", onDown, true);
  window.addEventListener("keyup", onUp, true);
  window.addEventListener("blur", clear);

  return {
    press(action) {
      virtual.add(action);
      pressed.add(action);
    },
    release(action) {
      if (virtual.delete(action)) released.add(action);
    },
    stick(x, y) {
      stick = [x, y];
    },
    clear,
    snapshot() {
      const pad = navigator.getGamepads?.().find((p) => p?.connected) ?? null;
      const nowPad = new Set<string>();
      for (const [name, b] of Object.entries(actions.buttons)) {
        if (pad && b.pad?.some((i) => pad.buttons[i]?.pressed)) nowPad.add(name);
      }
      for (const a of nowPad) if (!padHeld.has(a)) pressed.add(a);
      for (const a of padHeld) if (!nowPad.has(a)) released.add(a);
      padHeld = nowPad;

      const held = new Set<string>([...virtual, ...nowPad]);
      for (const code of keys) for (const a of buttonsFor(code)) held.add(a);

      const axes: Record<string, number> = {};
      for (const [name, a] of Object.entries(actions.axes)) {
        let v = 0;
        if (a.negative?.some((k) => keys.has(k))) v -= 1;
        if (a.positive?.some((k) => keys.has(k))) v += 1;
        if (pad) {
          if (a.padAxis !== undefined) {
            const raw = pad.axes[a.padAxis] ?? 0;
            if (Math.abs(raw) > 0.18) v += raw;
          }
          if (a.padNegative?.some((i) => pad.buttons[i]?.pressed)) v -= 1;
          if (a.padPositive?.some((i) => pad.buttons[i]?.pressed)) v += 1;
        }
        if (a.touch === "stick-x") v += stick[0];
        if (a.touch === "stick-y") v += stick[1];
        axes[name] = Math.max(-1, Math.min(1, v));
      }
      const out = { held: [...held], pressed: [...pressed], released: [...released], axes };
      pressed.clear();
      released.clear();
      return out;
    },
    dispose() {
      window.removeEventListener("keydown", onDown, true);
      window.removeEventListener("keyup", onUp, true);
      window.removeEventListener("blur", clear);
    },
  };
}

// Flat stepped surfaces: no borders, outlines or hairlines anywhere.
const STYLE = `
.mg-hud{position:absolute;inset:0;pointer-events:none;overflow:hidden;font:500 13px/1.35 Inter,ui-sans-serif,system-ui,sans-serif;color:#f5f5f5;user-select:none;-webkit-user-select:none;container-type:size}
.mg-slot{position:absolute;display:flex;flex-direction:column;gap:8px;max-width:calc(100% - 24px)}
.mg-top-left{top:12px;left:12px;align-items:flex-start}
.mg-top{top:12px;left:50%;width:max-content;transform:translateX(-50%);align-items:center}
.mg-top-right{top:12px;right:12px;align-items:flex-end}
.mg-center{top:28%;left:50%;width:max-content;transform:translate(-50%,-50%);align-items:center}
.mg-bottom-left{bottom:12px;left:12px;align-items:flex-start}
.mg-bottom{bottom:16px;left:50%;width:max-content;transform:translateX(-50%);align-items:center}
.mg-bottom-right{bottom:12px;right:12px;align-items:flex-end}
.mg-score{background:rgba(22,22,24,.86);border-radius:10px;padding:6px 6px;font-variant-numeric:tabular-nums}
.mg-score table{border-collapse:separate;border-spacing:2px}
.mg-score th{font-size:10px;font-weight:600;letter-spacing:.08em;color:#a3a3a3;padding:0 6px;text-align:center}
.mg-score th:first-child{text-align:left}
.mg-score td{padding:4px 8px;border-radius:5px;text-align:center;min-width:16px;background:#2a2a2d}
.mg-score td.mg-name{text-align:left;font-weight:650;min-width:96px;background:transparent;padding-left:4px}
.mg-score td:last-child{background:#3a3a3f;font-weight:700;min-width:26px}
.mg-chip{display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:8px}
.mg-serve{display:inline-block;width:7px;height:7px;border-radius:50%;background:#d8f34a;margin-left:8px}
.mg-note{font-size:11px;color:#a3a3a3;padding:4px 6px 0}
.mg-match{display:flex;flex-direction:column;gap:2px;width:204px;padding:4px;background:rgba(18,18,20,.74)}
.mg-match>div{display:grid;grid-template-columns:24px minmax(0,1fr) 16px 10px 32px;align-items:center;gap:7px;height:26px;border-radius:6px;background:rgba(255,255,255,.05);overflow:hidden}
.mg-match i{display:block}
.mg-face{position:relative;width:24px;height:26px;overflow:hidden}
.mg-face::before,.mg-face::after{content:"";position:absolute;left:50%;transform:translateX(-50%);background:rgba(18,18,20,.72)}
.mg-face::before{top:5px;width:9px;height:9px;border-radius:50%}
.mg-face::after{top:16px;width:18px;height:14px;border-radius:9px 9px 0 0}
.mg-match span{font-weight:600;font-size:12.5px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden}
.mg-match em{font-style:normal;text-align:center;color:#b8b8bc}
.mg-tri.mg-on{width:0;height:0;border-top:5px solid transparent;border-bottom:5px solid transparent;border-left:8px solid #f2cc55}
.mg-match b{align-self:stretch;display:grid;place-items:center;font-size:14px;font-weight:700;background:rgba(255,255,255,.09)}
.mg-banner{text-align:center;text-shadow:0 2px 18px rgba(0,0,0,.55);animation:mg-pop .22s ease-out}
.mg-banner b{display:block;font-size:clamp(18px,min(3.6cqw,6cqh),40px);font-weight:800;letter-spacing:-.02em;line-height:1.05}
.mg-banner span{display:inline-block;margin-top:6px;padding:4px 10px;border-radius:6px;background:rgba(22,22,24,.78);font-size:13px;text-shadow:none}
.mg-good{color:#9fe870}.mg-warn{color:#ffd166}.mg-bad{color:#ff8a7a}.mg-accent{color:#8ab8ff}
.mg-meter{width:min(280px,60cqw);background:rgba(22,22,24,.82);border-radius:10px;padding:8px 10px}
.mg-meter label{display:block;font-size:11px;color:#c7c7c7;margin-bottom:5px}
.mg-track{position:relative;height:8px;border-radius:4px;background:#333338;overflow:hidden}
.mg-zone{position:absolute;top:0;bottom:0;opacity:.55}
.mg-zone.mg-good{background:#9fe870}.mg-zone.mg-warn{background:#ffd166}.mg-zone.mg-bad{background:#ff8a7a}.mg-zone.mg-accent{background:#8ab8ff}
.mg-mark{position:absolute;top:-1px;bottom:-1px;width:4px;margin-left:-2px;border-radius:2px;background:#fff}
.mg-text{padding:6px 10px;border-radius:8px;background:rgba(22,22,24,.78)}
.mg-keys{display:flex;flex-wrap:wrap;gap:4px;max-width:min(520px,80cqw)}
.mg-keys div{display:flex;align-items:center;gap:6px;padding:4px 8px 4px 4px;border-radius:7px;background:rgba(22,22,24,.74);font-size:12px;color:#d4d4d4}
.mg-keys kbd{font:600 11px ui-monospace,SFMono-Regular,Menlo,monospace;background:#3a3a3f;border-radius:4px;padding:2px 6px;color:#fff}
.mg-button{pointer-events:auto;font:650 13px Inter,system-ui,sans-serif;color:#fff;background:#1a6fe8;border:0;border-radius:8px;padding:9px 18px;cursor:pointer;text-align:center}
.mg-button:hover{background:#2b7fff}
.mg-button:focus-visible{outline:2px solid #fff;outline-offset:2px}
.mg-touch{position:absolute;inset:0;pointer-events:none;touch-action:none}
.mg-stick{position:absolute;left:18px;bottom:18px;width:128px;height:128px;border-radius:50%;background:rgba(22,22,24,.46);pointer-events:auto;touch-action:none}
.mg-knob{position:absolute;left:36px;top:36px;width:56px;height:56px;border-radius:50%;background:rgba(245,245,245,.5)}
.mg-pads{position:absolute;right:14px;bottom:14px;display:grid;grid-template-columns:repeat(2,64px);gap:8px}
.mg-pads button{pointer-events:auto;touch-action:none;width:64px;height:64px;border-radius:50%;border:0;background:rgba(22,22,24,.66);color:#fff;font:700 12px/1.15 Inter,system-ui,sans-serif;display:grid;place-items:center;padding:4px;text-align:center}
.mg-pads button:active{background:#1a6fe8}
@container (max-width:560px){.mg-score td.mg-name{min-width:60px}.mg-keys{display:none}.mg-meter{width:50cqw}}
/* Too narrow for a title between the corner cards: drop the centred stack under them. */
@container (max-width:680px){.mg-top{top:26%}.mg-center{top:46%}}
/* Key hints own the bottom edge; centred and right-hand items sit above them until there is room beside them. */
@container (min-width:561px) and (max-width:1200px){.mg-hud:has(.mg-keys) :is(.mg-bottom,.mg-bottom-right){bottom:48px}}
@keyframes mg-pop{from{transform:scale(.9);opacity:0}to{transform:scale(1);opacity:1}}
@media (prefers-reduced-motion:reduce){.mg-banner{animation:none}}
`;

function ensureStyle(doc: Document): void {
  if (doc.getElementById("motion-game-style")) return;
  const style = doc.createElement("style");
  style.id = "motion-game-style";
  style.textContent = STYLE;
  doc.head.append(style);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

function draw(item: HudItem, press: (action: string) => void): HTMLElement {
  switch (item.kind) {
    case "score": {
      const box = el("div", "mg-score");
      // Unlabelled columns make a match board: games, server marker, points.
      if (item.columns.every((c) => !c)) {
        box.classList.add("mg-match");
        for (const row of item.rows) {
          const line = el("div");
          const face = el("i", "mg-face");
          face.style.background = row.color;
          const server = el("i", row.serving ? "mg-tri mg-on" : "mg-tri");
          if (row.serving) server.title = "Serving";
          line.append(face, el("span", "", row.name), ...row.cells.slice(0, -1).map((c) => el("em", "", c)), server, el("b", "", row.cells.at(-1)));
          box.append(line);
        }
        return box;
      }
      const table = el("table");
      const head = el("tr");
      for (const c of ["", ...item.columns]) head.append(el("th", "", c));
      table.append(head);
      for (const row of item.rows) {
        const tr = el("tr");
        const name = el("td", "mg-name");
        const chip = el("i", "mg-chip");
        chip.style.background = row.color;
        name.append(chip, row.name);
        if (row.serving) name.append(el("i", "mg-serve"));
        tr.append(name);
        for (const c of row.cells) tr.append(el("td", "", c));
        table.append(tr);
      }
      box.append(table);
      if (item.note) box.append(el("div", "mg-note", item.note));
      return box;
    }
    case "banner": {
      const box = el("div", "mg-banner");
      box.append(el("b", `mg-${item.tone ?? "neutral"}`, item.text));
      if (item.sub) box.append(el("span", "", item.sub));
      return box;
    }
    case "meter": {
      const box = el("div", "mg-meter");
      box.append(el("label", `mg-${item.tone ?? "neutral"}`, item.label));
      const track = el("div", "mg-track");
      for (const [from, to, tone] of item.zones ?? []) {
        const z = el("i", `mg-zone mg-${tone}`);
        z.style.left = `${from * 100}%`;
        z.style.width = `${(to - from) * 100}%`;
        track.append(z);
      }
      track.append(el("i", "mg-mark"));
      box.append(track);
      return box;
    }
    case "text":
      return el("div", `mg-text mg-${item.tone ?? "neutral"}`, item.text);
    case "keys": {
      const box = el("div", "mg-keys");
      for (const [key, label] of item.keys) {
        const row = el("div");
        row.append(el("kbd", "", key), label);
        box.append(row);
      }
      return box;
    }
    case "button": {
      const b = el("button", "mg-button", item.label);
      b.type = "button";
      b.addEventListener("click", () => {
        press(item.action);
        b.blur();
      });
      return b;
    }
  }
}

export interface Hud {
  render(model: HudModel): void;
  dispose(): void;
}

export function createHud(root: HTMLElement, press: (action: string) => void): Hud {
  ensureStyle(root.ownerDocument);
  const layer = el("div", "mg-hud");
  root.append(layer);
  const slots = new Map<Anchor, HTMLElement>();
  const items = new Map<string, { node: HTMLElement; key: string }>();
  const slot = (anchor: Anchor) => {
    let s = slots.get(anchor);
    if (!s) {
      s = el("div", `mg-slot mg-${anchor}`);
      slots.set(anchor, s);
      layer.append(s);
    }
    return s;
  };
  return {
    render(model) {
      const live = new Set<string>();
      for (const item of model) {
        live.add(item.id);
        // A meter's value changes every frame: move the marker, don't rebuild.
        const key = JSON.stringify(item.kind === "meter" ? { ...item, value: 0 } : item);
        let have = items.get(item.id);
        if (!have || have.key !== key) {
          const node = draw(item, press);
          node.dataset.hud = item.id;
          if (have) have.node.replaceWith(node);
          else slot(item.anchor).append(node);
          have = { node, key };
          items.set(item.id, have);
        }
        if (item.kind === "meter") {
          const mark = have.node.querySelector<HTMLElement>(".mg-mark");
          if (mark) mark.style.left = `${Math.max(0, Math.min(1, item.value)) * 100}%`;
        }
      }
      for (const [id, have] of items) {
        if (!live.has(id)) {
          have.node.remove();
          items.delete(id);
        }
      }
    },
    dispose() {
      layer.remove();
    },
  };
}

/** A thumb stick and one round button per action, for touch screens. */
export function createTouchControls(root: HTMLElement, actions: ActionMap, input: InputCollector): () => void {
  ensureStyle(root.ownerDocument);
  const layer = el("div", "mg-touch");
  const stick = el("div", "mg-stick");
  const knob = el("div", "mg-knob");
  stick.append(knob);
  let pointer: number | null = null;
  const move = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    const r = stick.getBoundingClientRect();
    let x = (e.clientX - r.left - r.width / 2) / (r.width / 2);
    let y = (e.clientY - r.top - r.height / 2) / (r.height / 2);
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    knob.style.transform = `translate(${x * 36}px, ${y * 36}px)`;
    input.stick(Math.abs(x) > 0.15 ? x : 0, Math.abs(y) > 0.15 ? y : 0);
  };
  const end = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    pointer = null;
    knob.style.transform = "";
    input.stick(0, 0);
  };
  stick.addEventListener("pointerdown", (e) => {
    pointer = e.pointerId;
    stick.setPointerCapture(e.pointerId);
    move(e);
  });
  stick.addEventListener("pointermove", move);
  stick.addEventListener("pointerup", end);
  stick.addEventListener("pointercancel", end);

  const pads = el("div", "mg-pads");
  for (const [name, b] of Object.entries(actions.buttons).slice(0, 4)) {
    const button = el("button", "", b.label);
    button.type = "button";
    button.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      input.press(name);
    });
    for (const type of ["pointerup", "pointercancel", "pointerleave"]) {
      button.addEventListener(type, () => input.release(name));
    }
    pads.append(button);
  }
  layer.append(stick, pads);
  root.append(layer);
  return () => layer.remove();
}

export interface Sfx {
  /** Browsers only start audio after a gesture; call this from one. */
  unlock(): void;
  play(event: GameEvent): void;
  muted: boolean;
  dispose(): void;
}

/** Synthesized effects for `hit`, `bounce`, `net`, `point`, `fault` and `swish` events. No assets. */
export function createSfx(): Sfx {
  let ctx: AudioContext | undefined;
  let noise: AudioBuffer | undefined;
  const ensure = () => {
    if (ctx) return ctx;
    ctx = new AudioContext();
    noise = ctx.createBuffer(1, ctx.sampleRate / 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    let s = 1;
    for (let i = 0; i < d.length; i++) {
      s = (s * 16807) % 2147483647;
      d[i] = s / 1073741823.5 - 1;
    }
    return ctx;
  };

  const tone = (c: AudioContext, freq: number, to: number, dur: number, gain: number, type: OscillatorType, at = 0) => {
    const t = c.currentTime + at;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + dur);
  };
  const burst = (c: AudioContext, freq: number, q: number, dur: number, gain: number) => {
    const t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = noise!;
    const f = c.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = freq;
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f).connect(g).connect(c.destination);
    src.start(t);
    src.stop(t + dur);
  };

  return {
    muted: false,
    unlock() {
      void ensure().resume();
    },
    play(event) {
      if (this.muted || !ctx || ctx.state !== "running") return;
      const s = Math.max(0.15, Math.min(1, event.strength ?? 0.6));
      switch (event.type) {
        case "hit":
          burst(ctx, 1700 + 900 * s, 1.1, 0.06, 0.55 * s);
          tone(ctx, 420, 140, 0.09, 0.35 * s, "triangle");
          break;
        case "bounce":
          tone(ctx, 190, 70, 0.08, 0.3 * s, "sine");
          burst(ctx, 500, 0.8, 0.04, 0.2 * s);
          break;
        case "net":
          burst(ctx, 900, 0.6, 0.18, 0.3 * s);
          break;
        case "swish":
          burst(ctx, 2600, 2.5, 0.12, 0.12 * s);
          break;
        case "point":
          tone(ctx, 523, 523, 0.12, 0.14, "triangle");
          tone(ctx, 784, 784, 0.22, 0.14, "triangle", 0.1);
          break;
        case "fault":
          tone(ctx, 300, 220, 0.2, 0.16, "square");
          break;
      }
    },
    dispose() {
      void ctx?.close();
      ctx = undefined;
    },
  };
}
