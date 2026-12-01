/**
 * Plays a scene's WAV `audio` clips in step with the player clock.
 * Generated sounds (`silence`, `tone(...)`, `clicks`) are export-only.
 */
interface Clip {
  el: HTMLAudioElement;
  start: number;
  end: number;
  offset: number;
  pending: boolean;
}

interface SceneAudio {
  audio?: { src: string; start?: number; offset?: number; duration?: number; volume?: number; in_beats?: boolean }[];
  timeline?: { duration?: number; loop?: boolean };
}

export class AudioSync {
  private clips: Clip[] = [];
  private length = 0;
  private loop = true;

  constructor(json: string, base: string) {
    let doc: SceneAudio;
    try {
      doc = JSON.parse(json) as SceneAudio;
    } catch {
      return;
    }
    this.length = doc.timeline?.duration ?? 0;
    this.loop = doc.timeline?.loop ?? true;
    for (const c of doc.audio ?? []) {
      if (c.in_beats || !/\.wav$/i.test(c.src)) continue;
      const el = new Audio(new URL(c.src, base).href);
      el.preload = "auto";
      el.volume = Math.min(1, Math.max(0, c.volume ?? 1));
      const start = c.start ?? 0;
      this.clips.push({ el, start, end: c.duration === undefined ? Infinity : start + c.duration, offset: c.offset ?? 0, pending: false });
    }
  }

  /** Follow the player: play the clips under `time`, pause the rest. */
  sync(time: number, playing: boolean): void {
    if (!this.clips.length) return;
    const t = this.length > 0 ? (this.loop ? time % this.length : Math.min(time, this.length)) : time;
    for (const c of this.clips) {
      const want = c.offset + t - c.start;
      const on = playing && t >= c.start && t < c.end && want < (c.el.duration || Infinity);
      if (!on) {
        if (!c.el.paused) c.el.pause();
        continue;
      }
      if (Math.abs(c.el.currentTime - want) > 0.15) c.el.currentTime = want;
      // Browsers refuse sound before a user gesture; retry on later frames.
      if (c.el.paused && !c.pending) {
        c.pending = true;
        c.el
          .play()
          .catch(() => {})
          .finally(() => (c.pending = false));
      }
    }
  }

  stop(): void {
    for (const c of this.clips) c.el.pause();
    this.clips = [];
  }
}
