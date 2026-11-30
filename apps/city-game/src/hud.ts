/** The HTML overlay: cash, wanted stars, speed, radio title card, toasts and prompts. */
import type { Game } from "./game";
import { Minimap } from "./minimap";
import { speed } from "./physics";

const $ = (id: string) => document.getElementById(id)!;

export class Hud {
  private radioUntil = 0;
  private toastUntil = 0;
  private last = { cash: "", speed: "", prompt: "", wanted: "", mission: "" };

  private minimap: Minimap;

  constructor(private readonly game: Game) {
    this.minimap = new Minimap(document.getElementById("minimap") as HTMLCanvasElement, game);
  }

  /** `now` is game time in seconds. */
  update(now: number): void {
    const g = this.game;
    for (const e of g.events.splice(0)) {
      if (e.type === "toast" && e.text) this.toast(e.text, now, 2.6);
      if (e.type === "mission" && e.text) this.toast(e.text, now, 2.2, "#3dff8b");
      if (e.type === "busted") this.toast(`BUSTED${e.strength ? `  -$${e.strength}` : ""}`, now, 3, "#4aa3ff");
      if (e.type === "wasted") this.toast(`WASTED${e.strength ? `  -$${e.strength}` : ""}`, now, 3, "#ff3355");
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
    const m = g.missions.text().split("\n");
    this.set("mission", "mission", m[0] ? `${m[0]}<br>${m[1]}<span class="timer">${m[2]}</span>` : "");
    const t = g.missions.target;
    const arrow = $("arrow");
    if (t) {
      const dx = t[0] - g.hero.x;
      const dz = t[1] - g.hero.z;
      arrow.style.display = Math.hypot(dx, dz) > 18 ? "block" : "none";
      arrow.style.transform = `translateX(-50%) rotate(${Math.atan2(dx, -dz)}rad)`;
    } else arrow.style.display = "none";
    if (g.tick % 2 === 0) this.minimap.draw();
    const stars = g.police.stars;
    let w = "";
    for (let i = 0; i < 5; i++) w += `<span class="${i < stars ? "on" : "off"}">★</span>`;
    this.set("wanted", "wanted", stars ? w : "");
    $("wanted").classList.toggle("flash", stars > 0 && g.police.seen);
    this.set("cash", "cash", `$${g.cash.toLocaleString("en-US")}`);
    const h = g.hero;
    const kmh = h.state === "driving" && !g.down ? `${Math.round(speed(h) * 3.6)}<small>KM/H</small>` : "";
    this.set("speed", "speedo", kmh);
    const booth = !g.missions.job && h.state === "foot" && g.city.booths.some(([x, z], i) => g.tick >= g.missions.ringsAt[i] && Math.hypot(x - h.x, z - h.z) < 9);
    const prompt = booth ? "The phone is ringing: walk in to answer" : h.state === "foot" && g.nearestCar() ? "<kbd>E</kbd> get in" : "";
    this.set("prompt", "prompt", prompt);
  }

  toast(text: string, now: number, seconds = 2, color = "#ffd21f"): void {
    $("toast").textContent = text;
    $("toast").style.color = color;
    $("toast").classList.add("show");
    this.toastUntil = now + seconds;
  }

  private set(key: keyof Hud["last"], id: string, html: string) {
    if (this.last[key] === html) return;
    this.last[key] = html;
    $(id).innerHTML = html;
  }
}
