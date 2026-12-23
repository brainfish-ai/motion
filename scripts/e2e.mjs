// Drives every interaction in the browser preview and checks the result.
//   node scripts/e2e.mjs                  run the checks
//   node scripts/e2e.mjs --video <dir>    also record the run with a visible cursor and key labels
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { ensureServer, launch, newPage, open, ROOT } from "./lib/app.mjs";

const videoAt = process.argv.indexOf("--video");
const video = videoAt > 0 ? resolve(process.argv[videoAt + 1] ?? `${ROOT}artifacts/video`) : null;
const pause = video ? 650 : 60;

/** Cursor and shortcut labels drawn into the page so a recording shows what was done. */
function overlay() {
  addEventListener("DOMContentLoaded", () => {
    const layer = (css) => {
      const el = document.createElement("div");
      el.style.cssText = `position:fixed;z-index:2147483647;pointer-events:none;${css}`;
      document.body.append(el);
      return el;
    };
    const cursor = layer("left:-40px;top:-40px;width:18px;height:18px;margin:-9px;border-radius:50%;border:2px solid #fff;background:rgba(201,168,106,.55);box-shadow:0 0 6px #000;transition:transform .12s");
    const label = layer("left:50%;bottom:90px;transform:translateX(-50%);padding:6px 14px;border-radius:8px;background:#f0d9a8;color:#111;font:600 15px sans-serif;display:none");
    addEventListener("pointermove", (e) => Object.assign(cursor.style, { left: `${e.clientX}px`, top: `${e.clientY}px` }), true);
    addEventListener("pointerdown", () => (cursor.style.transform = "scale(.65)"), true);
    addEventListener("pointerup", () => (cursor.style.transform = "scale(1)"), true);
    let timer;
    addEventListener(
      "keydown",
      (e) => {
        if (e.target instanceof HTMLInputElement && e.target.type === "password") return;
        const special = e.metaKey || e.ctrlKey || ["Enter", "Escape"].includes(e.key) || (e.key === " " && e.target === document.body);
        if (!special || ["Meta", "Control", "Shift"].includes(e.key)) return;
        const name = { "\\": "\\", " ": "Space", Enter: "↵ Enter", Escape: "Esc" }[e.key] ?? e.key.toUpperCase();
        label.textContent = `${e.metaKey ? "⌘ " : e.ctrlKey ? "Ctrl " : ""}${e.shiftKey ? "⇧ " : ""}${name}`;
        label.style.display = "block";
        clearTimeout(timer);
        timer = setTimeout(() => (label.style.display = "none"), 1100);
      },
      true,
    );
  });
}

const results = [];
function check(name, passed, detail = "") {
  results.push({ name, passed: !!passed });
  console.log(`${passed ? "ok  " : "FAIL"} ${name}${passed || !detail ? "" : ` (${detail})`}`);
}

const stop = await ensureServer();
const browser = await launch();
if (video) await mkdir(video, { recursive: true });
const { context, page, errors } = await newPage(browser, {
  acceptDownloads: true,
  ...(video ? { recordVideo: { dir: video, size: { width: 1440, height: 900 } } } : {}),
});
if (video) await context.addInitScript(overlay);
page.setDefaultTimeout(5000);

const wait = () => page.waitForTimeout(pause);
const click = async (locator) => {
  if (video) {
    await locator.hover();
    await page.waitForTimeout(220);
  }
  await locator.click();
  await wait();
};
const button = (name, options = {}) => page.getByRole("button", { name, ...options });
const mode = (name) => page.locator(".mode-switch").getByRole("button", { name, exact: true });
const text = async (selector) => (await page.locator(selector).first().textContent()) ?? "";
const attr = (locator, name) => locator.getAttribute(name);
const turns = () => page.locator("[data-turn]").count();
const say = async (field, prompt) => {
  await click(field);
  await field.pressSequentially(prompt, { delay: video ? 18 : 0 });
  await field.press("Enter");
  await wait();
};

async function launcher() {
  await open(page);
  check("launcher lists four recent projects", (await page.locator(".proj-card").count()) === 4);
  for (const [name, slug] of [
    ["Titanium Chronograph", "chrono-studio-v2"],
    ["Acoustic Speaker", "rams-speaker-01"],
    ["Concrete Pavilion", "pavilion-courtyard"],
  ]) {
    await click(button(`Open ${name}`));
    check(`opens ${name}`, (await text(".project-crumb .proj")) === slug);
    await click(button("All projects"));
  }
  await click(button("Open Desk Lamp"));
  check("opens Desk Lamp", (await text(".project-crumb .proj")) === "architectural-desk-lamp");
}

async function bot() {
  const composer = page.getByLabel("Message Motion Bot");
  const before = await turns();
  await say(composer, "Set brass roughness to 0.5 and knurl pitch 1.2 mm");
  check("bot prompt adds a turn", (await turns()) === before + 1);
  const diff = await page.locator(".diff-card").last().textContent();
  check("diff card shows the new values", diff.includes("0.5") && diff.includes("1.2"), diff);

  await click(page.locator(".trace-row").last());
  check("tool trace expands", await page.locator(".trace-ops").isVisible());

  await click(page.locator(".diff-card").last().getByRole("button", { name: "Revert" }));
  check("revert marks the turn", (await page.locator(".diff-card").last().textContent()).includes("reverted"));

  await say(composer, "move the softbox left");
  await click(page.locator(".diff-card").last().getByRole("button", { name: "Branch" }));
  check("branch switches the project crumb", (await text(".project-crumb .branch")).endsWith("-alt"));
  await click(page.locator(".project-crumb .branch"));
  await click(page.locator(".menu-item", { hasText: /^dusk-brass-finish$/ }));
  check("switches back to the first branch", (await text(".project-crumb .branch")) === "dusk-brass-finish");

  await click(button("Rotate (R)"));
  check("tool switch", (await attr(button("Rotate (R)"), "aria-pressed")) === "true");
  await click(button("Move (G)"));

  const shading = page.locator(".vp-toolbar .accent-pill");
  await click(shading);
  check("shading cycles", (await shading.textContent()).trim() === "Solid");
  await click(shading);
  await click(shading);

  const frame = () => attr(page.getByRole("slider", { name: "Timeline" }), "aria-valuenow");
  const start = await frame();
  await click(button("Play", { exact: true }));
  await page.waitForTimeout(500);
  await click(button("Pause"));
  check("playback advances", (await frame()) !== start);
  const track = await page.getByRole("slider", { name: "Timeline" }).boundingBox();
  await page.mouse.click(track.x + track.width * 0.25, track.y + track.height / 2);
  check("scrubbing sets the frame", Math.abs(Number(await frame()) - 36) <= 1, await frame());

  await click(button("4-View", { exact: false }).first());
  check("4-view dialog opens", await page.getByRole("dialog", { name: "4-View verification" }).isVisible());
  await page.keyboard.press("Escape");
  await wait();

  await click(button("History"));
  await page.keyboard.press("Escape");
  await click(button("New thread"));
  check("new thread is empty", (await turns()) === 0);
}

async function studio() {
  await page.keyboard.press("Control+\\");
  await wait();
  check("⌘\\ toggles to Studio", (await attr(mode("Studio"), "aria-pressed")) === "true");

  await click(page.getByRole("treeitem", { name: /Travertine_Base/ }));
  check("outliner selection drives the inspector", (await text(".sel-obj-name")) === "Travertine_Base");
  await click(button("Hide Travertine_Base"));
  check("visibility toggle", await button("Show Travertine_Base").isVisible());
  await click(button("Show Travertine_Base"));
  await click(button("Lock Travertine_Base"));
  check("lock disables transform fields", await page.getByLabel("Position X").isDisabled());
  await click(button("Unlock Travertine_Base"));

  await page.getByLabel("Filter scene").fill("softbox");
  await wait();
  const names = await page.locator(".tree-row .t-name").allTextContents();
  check("outliner search filters", names.includes("Softbox_Key") && !names.includes("Stem_Tube"), names.join());
  await page.getByLabel("Filter scene").fill("");

  await click(page.getByRole("treeitem", { name: /Dimmer_Dial_Knurled/ }));
  const roughness = page.getByRole("slider", { name: "Roughness" });
  const box = await roughness.boundingBox();
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2, { steps: 12 });
  await page.mouse.up();
  await wait();
  const value = Number(await attr(roughness, "aria-valuenow"));
  check("roughness slider drags", Math.abs(value - 0.75) < 0.04, String(value));
  await page.keyboard.press("Control+z");
  await wait();
  check("one undo reverts the whole drag", Number(await attr(roughness, "aria-valuenow")) === 0.24, await attr(roughness, "aria-valuenow"));
  await page.keyboard.press("Control+Shift+z");
  await wait();

  const x = page.getByLabel("Position X");
  await x.fill("0.2");
  await x.press("Enter");
  await wait();
  check("numeric transform input", (await x.inputValue()) === "0.200");

  await click(button("+ Add"));
  await click(page.locator(".menu-item", { hasText: "Mirror" }));
  check("adds a modifier", (await page.locator(".mod-block", { hasText: "Mirror" }).count()) === 1);

  await click(page.locator(".pt-state"));
  check("path tracer toggles off", (await text(".pt-state")).trim() === "Off");
  await click(page.locator(".pt-state"));

  for (const tab of ["Object", "Light", "Render", "Material"]) {
    await click(page.getByRole("tab", { name: tab }));
    check(`inspector ${tab} tab`, (await attr(page.getByRole("tab", { name: tab }), "aria-selected")) === "true");
  }
  await click(page.getByRole("radio", { name: "Solid" }));
  check("viewport shading", (await attr(page.getByRole("radio", { name: "Solid" }), "aria-checked")) === "true");
  await click(page.getByRole("radio", { name: "Path Trace" }));

  const lanes = page.getByRole("slider", { name: "Playhead" });
  const area = await lanes.boundingBox();
  await page.mouse.click(area.x + area.width / 2, area.y + 10);
  await wait();
  check("dopesheet scrubs", Math.abs(Number(await attr(lanes, "aria-valuenow")) - 72) <= 1);
  await page.locator(".tl-title").click();
  await page.keyboard.press("Space");
  await page.waitForTimeout(400);
  await page.keyboard.press("Space");
  check("space plays and pauses", Number(await attr(lanes, "aria-valuenow")) !== 72);

  await page.keyboard.press("Control+j");
  await wait();
  const bar = page.getByLabel("Ask Motion Bot");
  check("⌘J focuses the prompt bar", await bar.evaluate((el) => el === document.activeElement));
  await say(bar, "AO 0.7");
  check("prompt bar applies a command", (await page.locator(".bar-reply").textContent()).includes("0.7"));
}

async function nodes() {
  await click(mode("Nodes"));
  check("graph has ten nodes and nine edges", (await page.locator(".node").count()) === 10 && (await page.locator(".edges-svg path").count()) === 9);

  await click(button("BrushedMetal node"));
  check("node click highlights its block", (await text(".cl.active-line .tx")).startsWith("const brass"));
  check("crumb names the synced node", (await text(".ed-crumb")).includes("BrushedMetal"));

  const editor = page.getByLabel("Edit lamp.scene.ts");
  await editor.evaluate((el) => {
    const at = el.value.indexOf("latheBevel({");
    el.focus();
    el.setSelectionRange(at, at);
  });
  await page.keyboard.press("ArrowRight");
  await wait();
  check("cursor in code selects the node", (await page.locator(".node.selected").getAttribute("data-node")) !== "brass");

  await editor.evaluate((el) => {
    const at = el.value.indexOf("teeth: ") + 7;
    el.focus();
    el.setSelectionRange(at, at + 2);
  });
  await page.keyboard.type("60", { delay: 80 });
  await page.waitForTimeout(700);
  check("code edit updates the node", (await page.locator('[data-node="knurl"]').textContent()).includes("60"));

  await editor.evaluate((el) => {
    const at = el.value.indexOf("teeth: ") + 7;
    el.setSelectionRange(at, at + 2);
  });
  await page.keyboard.type("((", { delay: 80 });
  await page.waitForTimeout(700);
  check("syntax errors are reported", (await text(".sync-pill")).startsWith("Line"));
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("48");
  await page.waitForTimeout(700);
  check("fixing the error clears it", (await text(".sync-pill")).startsWith("Syntax-checked"));

  await click(page.getByRole("tab", { name: "materials.ts" }));
  check("switches script tabs", await page.getByLabel("Edit materials.ts").isVisible());

  await click(mode("Code"));
  check("code-only view", (await page.locator(".graph-pane").count()) === 0);
  await click(mode("Nodes"));
  await page.locator(".pane-subbar").hover();
  await click(button("Graph only"));
  check("graph-only view", (await page.locator(".code-pane").count()) === 0);
  await click(button("Show code"));
}

async function models() {
  await click(mode("Bot"));
  await click(page.locator(".titlebar").getByRole("button", { name: "Models" }));
  const dialog = page.getByRole("dialog", { name: "Models & Providers" });
  check("models dialog opens", await dialog.isVisible());

  await click(dialog.locator(".role-card", { hasText: "Vision Reviewer" }));
  await dialog.getByLabel("Model ID").selectOption("gemini-helium");
  check("Gemini Helium is selectable", (await dialog.locator(".role-card.active").textContent()).includes("gemini-helium"));

  await click(dialog.locator(".role-card", { hasText: "Planner" }));
  await dialog.getByLabel("Model ID").selectOption("claude-fable-5-2");
  await click(dialog.getByRole("radio", { name: "Code Patch" }));
  await click(dialog.getByRole("button", { name: "Test Connection" }));
  await dialog.locator(".test-note").waitFor();
  check("connection test never claims a live check", (await dialog.locator(".test-note").textContent()).includes("nothing was sent"));
  await click(dialog.getByRole("switch", { name: "Verify and retry" }));

  for (const section of ["Presets & Budgets", "Anthropic", "Custom Endpoint", "Permissions & MCP", "Role Routing"]) {
    await click(dialog.locator(".nav-item", { hasText: section }));
    check(`models section ${section}`, (await dialog.locator(".s-main .sec-title").first().textContent()) === section);
  }
  await click(dialog.getByRole("button", { name: "Save Routing" }));
  check("save updates the composer pill", (await text(".model-pill")).includes("Fable 5.2"));
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  check("stored routing holds no credentials", !/sk-|api[_-]?key"\s*:/i.test(stored));

  await click(mode("Studio"));
  check("save updates the studio bar", (await text(".bot-bar-right")).includes("Fable 5.2"));
  await click(button("All projects"));
  check("save updates the launcher pill", (await text(".hc-pill")).includes("Fable 5.2"));
  await page.reload();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => document.querySelector(".hc-pill")?.textContent?.includes("Fable 5.2"));
  check("routing persists across reloads", true);
}

async function createAndExport() {
  await click(page.getByRole("radio", { name: "Turntable Rig" }));
  const prompt = page.getByLabel("Describe your project");
  await prompt.fill("Titanium watch hero");
  await wait();
  await click(button("Create Project"));
  check("creates a project from the prompt", (await text(".project-crumb .proj")) === "titanium-watch-hero");
  check("new project starts on main", (await text(".project-crumb .branch")) === "main");

  await click(button("Export"));
  const dialog = page.getByRole("dialog", { name: /^Export/ });
  const [download] = await Promise.all([page.waitForEvent("download"), dialog.locator(".export-row").first().click()]);
  check("exports a TypeScript bundle", download.suggestedFilename() === "titanium-watch-hero.scene-bundle.ts");
  await wait();

  await click(page.locator(".status-pill"));
  check("MCP popover is honest in the preview", (await text(".popover")).includes("not running"));
  await page.keyboard.press("Escape");
}

try {
  for (const step of [launcher, bot, studio, nodes, models, createAndExport]) {
    try {
      await step();
    } catch (error) {
      check(`${step.name} completed`, false, error.message.split("\n").slice(0, 4).join(" | "));
    }
  }
  check("no console errors", errors.length === 0, errors.join(" | "));
} finally {
  await context.close();
  if (video) console.log(`video: ${await page.video().path()}`);
  await browser.close();
  stop();
}

const failed = results.filter((r) => !r.passed).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
