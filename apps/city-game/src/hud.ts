/** The HTML overlay: cash, wanted stars, speed, radio title card, toasts and prompts. */
import type { Game } from "./game";
import { speed } from "./physics";

const $ = (id: string) => document.getElementById(id)!;

export class Hud {
  private radioUntil = 0;
  private toastUntil = 0;
  private last = { cash: "", speed: "", prompt: "", wanted: "" };

  constructor(private readonly game: Game) {}

  /** `now` is game time in seconds. */
  update(now: number): void {
    const g = this.game;
    for (const e of g.events.splice(0)) {
      if (e.type === "radio" && e.text) {
        const [freq, name] = e.text.split(" · ");
        $("radio").querySelector(".freq")!.textContent = freq;
        $("radio").querySelector(".name")!.textContent = name ?? "";
        $("radio").classList.add("show");
        this.radioUntil = now + 3.2;
      }
    }
    if (this.radioUntil && now > this.radioUntil) {
      $("radio").classList.remove("show");
      this.radioUntil = 0;
    }
    if (this.toastUntil && now > this.toastUntil) {
      $("toast").classList.remove("show");
      this.toastUntil = 0;
    }
    const h = g.hero;
    const kmh = h.state === "driving" ? `${Math.round(speed(h) * 3.6)}<small>KM/H</small>` : "";
    this.set("speed", "speedo", kmh);
    const prompt = h.state === "foot" && g.nearestCar() ? "<kbd>E</kbd> get in" : "";
    this.set("prompt", "prompt", prompt);
  }

  toast(text: string, now: number, seconds = 2): void {
    $("toast").textContent = text;
    $("toast").classList.add("show");
    this.toastUntil = now + seconds;
  }

  private set(key: keyof Hud["last"], id: string, html: string) {
    if (this.last[key] === html) return;
    this.last[key] = html;
    $(id).innerHTML = html;
  }
}
