/**
 * Synthesised sound with WebAudio, no samples: an engine whose pitch follows
 * speed, a two-tone siren that swells as police close in, noise bursts for
 * crashes and explosions, a horn, and chimes for checkpoints. Starts on the
 * first key press or click (browsers block audio before a gesture); M mutes.
 */
import type { GameEvent, Game } from "./game";
import { forwardSpeed } from "./physics";

export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engine!: OscillatorNode;
  private engine2!: OscillatorNode;
  private engineGain!: GainNode;
  private engineFilter!: BiquadFilterNode;
  private siren!: OscillatorNode;
  private sirenGain!: GainNode;
  private hornGain!: GainNode;
  private noise!: AudioBuffer;
  private muted = false;

  constructor() {
    const start = () => this.start();
    window.addEventListener("keydown", start, { once: true });
    window.addEventListener("pointerdown", start, { once: true });
    window.addEventListener("keydown", (e) => {
      if (e.code !== "KeyM" || !this.ctx) return;
      this.muted = !this.muted;
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.5, this.ctx.currentTime, 0.05);
    });
  }

  private start() {
    if (this.ctx || typeof AudioContext === "undefined") return;
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(ctx.destination);

    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = "lowpass";
    this.engineFilter.frequency.value = 400;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engine = ctx.createOscillator();
    this.engine.type = "sawtooth";
    this.engine2 = ctx.createOscillator();
    this.engine2.type = "square";
    this.engine.connect(this.engineFilter);
    this.engine2.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain).connect(this.master);

    this.siren = ctx.createOscillator();
    this.siren.type = "triangle";
    this.sirenGain = ctx.createGain();
    this.sirenGain.gain.value = 0;
    this.siren.connect(this.sirenGain).connect(this.master);

    const horn = ctx.createOscillator();
    const horn2 = ctx.createOscillator();
    horn.type = horn2.type = "square";
    horn.frequency.value = 392;
    horn2.frequency.value = 494;
    this.hornGain = ctx.createGain();
    this.hornGain.gain.value = 0;
    const hf = ctx.createBiquadFilter();
    hf.frequency.value = 1800;
    horn.connect(hf);
    horn2.connect(hf);
    hf.connect(this.hornGain).connect(this.master);

    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let s = 1;
    for (let i = 0; i < d.length; i++) {
      s = (s * 16807) % 2147483647;
      d[i] = (s / 2147483647) * 2 - 1;
    }
    for (const o of [this.engine, this.engine2, this.siren, horn, horn2]) o.start();
  }

  /** Call once per rendered frame, before the HUD consumes the events. */
  update(game: Game, events: readonly GameEvent[]): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const h = game.hero;
    const car = h.state === "driving" ? h.car : null;
    const v = car ? Math.abs(forwardSpeed(car)) : 0;
    // Engine: idle burble to a high whine, revving through gears.
    const gear = v % 9;
    const f = car ? 42 + v * 3.4 + gear * 5 + car.throttle * 10 : 40;
    this.engine.frequency.setTargetAtTime(f, t, 0.05);
    this.engine2.frequency.setTargetAtTime(f * 0.5, t, 0.05);
    this.engineFilter.frequency.setTargetAtTime(300 + v * 40, t, 0.08);
    this.engineGain.gain.setTargetAtTime(car && !car.wrecked ? 0.11 + Math.abs(car.throttle) * 0.06 : 0, t, 0.1);
    // Siren: loudness from the nearest chasing cop.
    let near = Infinity;
    if (game.police.stars > 0) for (const c of game.police.cops) near = Math.min(near, Math.hypot(c.x - h.x, c.z - h.z));
    const loud = near < 120 ? 0.07 * (1 - near / 120) : 0;
    this.sirenGain.gain.setTargetAtTime(loud, t, 0.2);
    this.siren.frequency.setValueAtTime(game.tick % 60 < 30 ? 960 : 720, t);
    this.hornGain.gain.setTargetAtTime(game.horn ? 0.08 : 0, t, 0.02);
    for (const e of events) {
      if (e.type === "crash") this.burst(Math.min(0.5, (e.strength ?? 6) / 30), 0.25, 900);
      if (e.type === "explode") {
        const d = Math.hypot((e.x ?? h.x) - h.x, (e.z ?? h.z) - h.z);
        this.burst(Math.max(0.1, 0.8 - d / 100), 1.4, 380);
      }
      if (e.type === "splat") this.burst(0.15, 0.12, 300);
      if (e.type === "checkpoint") this.chime([880, 1320], 0.08);
      if (e.type === "mission") this.chime([660, 880, 1100], 0.1);
      if (e.type === "toast" && e.text?.startsWith("JOB DONE")) this.chime([523, 659, 784, 1047], 0.12);
      if (e.type === "busted" || e.type === "wasted") this.chime([392, 330, 262], 0.25);
    }
  }

  private burst(gain: number, length: number, cutoff: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = cutoff;
    const g = ctx.createGain();
    const t = ctx.currentTime;
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + length);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 0.5, length);
  }

  private chime(notes: number[], step: number) {
    const ctx = this.ctx!;
    notes.forEach((n, i) => {
      const o = ctx.createOscillator();
      o.type = "triangle";
      o.frequency.value = n;
      const g = ctx.createGain();
      const t = ctx.currentTime + i * step;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + step * 2.5);
      o.connect(g).connect(this.master);
      o.start(t);
      o.stop(t + step * 3);
    });
  }
}
