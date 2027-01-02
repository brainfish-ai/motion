// Drives every interaction in the browser preview and checks the result.
//   node scripts/e2e.mjs                  run the checks
//   node scripts/e2e.mjs --video <dir>    also record the run with a visible cursor and key labels
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ensureServer, launch, newPage, open, ROOT } from "./lib/app.mjs";
import { desktopCore } from "./lib/desktop.mjs";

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
    const cursor = layer("left:-40px;top:-40px;width:18px;height:18px;margin:-9px;border-radius:50%;border:2px solid #fff;background:rgba(43,127,255,.55);box-shadow:0 0 6px #000;transition:transform .12s");
    const label = layer("left:50%;bottom:90px;transform:translateX(-50%);padding:6px 14px;border-radius:8px;background:#edeef0;color:#0b0c0e;font:600 15px sans-serif;display:none");
    addEventListener("pointermove", (e) => Object.assign(cursor.style, { left: `${e.clientX}px`, top: `${e.clientY}px` }), true);
    addEventListener("pointerdown", () => (cursor.style.transform = "scale(.65)"), true);
    addEventListener("pointerup", () => (cursor.style.transform = "scale(1)"), true);
    const named = new Map([
      ["Enter", "↵ Enter"], ["Escape", "Esc"], ["Tab", "Tab"], ["Backspace", "⌫ Backspace"], ["Home", "Home"], ["End", "End"],
      ["ArrowLeft", "←"], ["ArrowRight", "→"], ["ArrowUp", "↑"], ["ArrowDown", "↓"],
    ]);
    let timer;
    addEventListener(
      "keydown",
      (e) => {
        if (e.target instanceof HTMLInputElement && e.target.type === "password") return;
        const typing = e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLInputElement;
        const special = e.metaKey || e.ctrlKey || named.has(e.key) || (e.key === " " && !typing);
        if (!special || ["Meta", "Control", "Shift"].includes(e.key)) return;
        const name = named.get(e.key) ?? (e.key === " " ? "Space" : e.key.toUpperCase());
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
  if (prompt.length > 100) await field.fill(prompt);
  else await field.pressSequentially(prompt, { delay: video ? 18 : 0 });
  await field.press("Enter");
  await wait();
};

/** Non-game templates and samples sit behind one toggle on the New game screen. */
const shelf = async () => {
  const toggle = button("Scenes and samples");
  if ((await attr(toggle, "aria-expanded")) !== "true") await click(toggle);
};
const newScene = async (template) => {
  await shelf();
  await click(button(template, { exact: true }));
};
/** True when nothing on the screen is wider than the window. */
const fits = () =>
  page.evaluate(() => {
    const main = document.querySelector(".launcher-main");
    return document.documentElement.scrollWidth <= innerWidth && main.scrollWidth <= main.clientWidth;
  });

async function launcher() {
  await open(page);
  check("the New game screen offers four starters", (await page.locator(".starter").count()) === 4);
  check("a first run has no recent games", await page.locator(".recent-empty").isVisible());
  check("scenes and samples start tucked away", (await button("Open Desk Lamp").count()) === 0);
  for (const [name, slug] of [
    ["Titanium Chronograph", "chrono-studio-v2"],
    ["Acoustic Speaker", "rams-speaker-01"],
    ["Concrete Pavilion", "pavilion-courtyard"],
    ["The Lantern Court", "storybook-kingdom"],
    ["Wayfarer: A Mechanical Evolution", "wayfarer-evolution"],
  ]) {
    // Large scenes hold the main thread well past the default timeout on their first draws under software GL.
    const heavy = slug === "storybook-kingdom" || slug === "wayfarer-evolution";
    page.setDefaultTimeout(heavy ? 60000 : 5000);
    await shelf();
    await click(button(`Open ${name}`));
    check(`opens ${name}`, (await text(".project-crumb .proj")) === slug);
    if (heavy) {
      const drawn = page.locator('[data-viewport="live"][data-settled="true"]');
      const settled = await drawn.waitFor({ timeout: 90000 }).then(() => true, () => false);
      check(`${name} draws in the live viewport`, settled);
    }
    await click(button("All projects"));
  }
  page.setDefaultTimeout(5000);
  check("sample scenes are not listed as recent games", await page.locator(".recent-empty").isVisible());
  await shelf();
  await click(button("Open Desk Lamp"));
  check("opens Desk Lamp", (await text(".project-crumb .proj")) === "architectural-desk-lamp");
}

/** A description picks a starter, names the game, opens it in Play and starts the conversation. */
async function newGame() {
  page.setDefaultTimeout(120000);
  await open(page);
  const prompt = page.getByLabel("Describe a game");
  const words = "A catapult duel in the snow";
  await prompt.fill(words);
  check("the description picks its starter", (await text(".ng-note")).includes("Tower Siege starter"));
  check("and marks it in the gallery", (await text(".starter.current .starter-name")).startsWith("Tower Siege"));
  await prompt.press("Enter");
  await page.locator(".project-crumb").waitFor();
  check("the new game is named from the description", (await text(".project-crumb .proj")) === "catapult-duel-snow");
  check("and opens in Play", (await attr(mode("Play"), "aria-pressed")) === "true");
  const said = page.locator(".msg-user", { hasText: words });
  check("the description starts the agent chat", await said.waitFor().then(() => true, () => false));
  await click(button("All projects"));
  check("the game is listed as recent", await button("Reopen Catapult Duel Snow").isVisible());
  await page.reload();
  await click(button("Reopen Catapult Duel Snow"));
  await page.locator(".project-crumb").waitFor();
  check("it reopens after a reload", (await text(".project-crumb .proj")) === "catapult-duel-snow" && (await said.count()) === 1);
  await click(button("All projects"));
  page.setDefaultTimeout(5000);
}

/** The seeded game: it runs in the viewport, takes a serve and plays itself. */
async function play() {
  // Without a GPU the game draws about a frame a second, and clicks wait on frames.
  page.setDefaultTimeout(120000);
  await open(page, "?project=street-tennis");
  check("a game opens in Play", (await attr(mode("Play"), "aria-pressed")) === "true");
  // The first frames of a software renderer take a while.
  const banner = page.locator(".mg-banner");
  const loaded = await banner.waitFor({ timeout: 120000 }).then(() => true, () => false);
  check("the game loads and shows its title", loaded && (await banner.textContent()).includes("Street Tennis"));
  await page.keyboard.press("j");
  const serve = page.locator(".mg-banner", { hasText: "Your serve" });
  check("input reaches the game", await serve.waitFor({ timeout: 60000 }).then(() => true, () => false));
  await click(page.getByRole("radio", { name: "Agent" }));
  check("the agent takes over", (await attr(page.getByRole("radio", { name: "Agent" }), "aria-checked")) === "true");
  const served = page.locator(".events li", { hasText: "hit" });
  check("the agent hits the ball", await served.first().waitFor({ timeout: 180000 }).then(() => true, () => false));
  await click(button("Pause", { exact: true }));
  check("pause holds the game", await button("Start", { exact: true }).isVisible());
  await click(mode("Edit"));
  check("the same project opens in Edit", (await page.getByRole("treeitem").count()) > 10);
  page.setDefaultTimeout(5000);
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
  await click(page.locator(".tr-btn.play"));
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
  check("⌘\\ toggles to Edit", (await attr(mode("Edit"), "aria-pressed")) === "true");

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

  await click(button("Final (raster) mode"));
  check("final mode switches off", (await text(".mode-state")).trim() === "Lit");
  await click(button("Final (raster) mode"));
  const shown = await page.locator("body").innerText();
  check("no mode claims path tracing or sample counts", !/path.?trac|\bspp\b/i.test(shown));

  for (const tab of ["Object", "Light", "Render", "Material"]) {
    await click(page.getByRole("tab", { name: tab }));
    check(`inspector ${tab} tab`, (await attr(page.getByRole("tab", { name: tab }), "aria-selected")) === "true");
  }
  await click(page.getByRole("radio", { name: "Solid" }));
  check("viewport shading", (await attr(page.getByRole("radio", { name: "Solid" }), "aria-checked")) === "true");
  await click(page.getByRole("radio", { name: "Final (raster)" }));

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

async function code() {
  await click(mode("Code"));
  check("the Code view pairs the script with the chat", (await page.locator(".code-pane").count()) === 1 && (await page.getByLabel("Message Motion Bot").count()) === 1);

  const editor = page.getByLabel("Edit lamp.scene.ts");
  await editor.evaluate((el) => {
    const at = el.value.indexOf("teeth: ") + 7;
    el.focus();
    el.setSelectionRange(at, at + 2);
  });
  await page.keyboard.type("60", { delay: 80 });
  await page.waitForTimeout(700);
  const typed = await editor.evaluate((el) => ({ text: el.value, caret: el.selectionStart }));
  check("the tooth-count comment follows a typed edit", typed.text.includes("60-tooth radial cut"));
  check("syncing the comment leaves the caret in place", typed.caret === typed.text.indexOf("teeth: ") + 9, String(typed.caret));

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

  const setRoughness = async (value) => {
    await editor.evaluate((el) => {
      const at = el.value.indexOf("roughness: ", el.value.indexOf("const brass")) + 11;
      el.focus();
      el.setSelectionRange(at, el.value.indexOf(",", at));
    });
    await page.keyboard.type(value, { delay: 60 });
    await page.waitForTimeout(700);
  };
  await setRoughness("-5");
  check("a rejected value is flagged", (await text(".sync-pill")).startsWith("Not applied"));
  check("the rejected line is marked", (await page.locator(".cl.error-line").count()) === 1);
  await setRoughness("0.24");
  check("a valid value clears the flag", (await text(".sync-pill")).startsWith("Syntax-checked"));

  const original = await editor.inputValue();
  const offending = original.split("\n").findIndex((l) => l.includes("roughness: 0.24")) + 1;
  await editor.fill("");
  await page.waitForTimeout(700);
  await editor.fill(original.replace("roughness: 0.24", "roughness: -5"));
  await page.waitForTimeout(700);
  check("a bad paste into an emptied file marks its own line", (await page.locator(".cl.error-line .ln").textContent()) === String(offending));
  const wrapped = await page.locator(".ed-statusbar span").evaluateAll((all) => all.filter((e) => e.getBoundingClientRect().height > 18).length);
  check("the status bar stays on one line", wrapped === 0, String(wrapped));
  for (const [width, height] of [[1280, 800], [1024, 700]]) {
    await page.setViewportSize({ width, height });
    await wait();
    const readable = await page.locator(".sync-text").evaluate((el) => {
      const range = document.createRange();
      range.setStart(el.firstChild, 0);
      range.setEnd(el.firstChild, el.textContent.indexOf(":") + 1);
      return range.getBoundingClientRect().right <= el.getBoundingClientRect().right;
    });
    check(`${width}×${height} keeps the error's line number readable`, readable);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await editor.fill(original);
  await page.waitForTimeout(700);

  await click(page.getByRole("tab", { name: "materials.ts" }));
  check("switches script tabs", await page.getByLabel("Edit materials.ts").isVisible());

}

async function models() {
  await click(mode("Film"));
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
  await click(dialog.getByRole("button", { name: "Close" }));
  const discard = page.getByRole("alertdialog");
  check("the X button asks before discarding edits", await discard.isVisible());
  const keep = discard.getByRole("button", { name: "Keep editing" });
  check("Keep editing is the primary action", (await attr(keep, "class")).includes("btn-primary"));
  await click(keep);
  await click(dialog.getByRole("button", { name: "Save Routing" }));
  check("save updates the composer pill", (await attr(page.locator(".model-pill"), "title")).includes("Fable 5.2"));
  check("preview labels its fallback", (await text(".model-pill")).includes("Local rules"));
  check("no green dot without a connection", (await page.locator(".model-pill .dot-success").count()) === 0);
  const stored = await page.evaluate(() => JSON.stringify(localStorage));
  check("stored routing holds no credentials", !/sk-|api[_-]?key"\s*:/i.test(stored));

  await click(mode("Edit"));
  check("the Edit bar labels the fallback", (await text(".bot-bar-right")).includes("Local rules"));
  await click(button("All projects"));
  check("save updates the launcher pill", (await text(".hc-pill")).includes("Fable 5.2"));
  await page.reload();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() => document.querySelector(".hc-pill")?.textContent?.includes("Fable 5.2"));
  check("routing persists across reloads", true);
}

const focused = (selector) => page.evaluate((s) => !!document.activeElement?.closest(s), selector);
const playing = () => button("Pause").count();

async function keyboard() {
  await open(page, "?project=architectural-desk-lamp&mode=film");
  await button("Rotate (R)").focus();
  await page.keyboard.press("Space");
  await wait();
  check("space presses a focused button", (await attr(button("Rotate (R)"), "aria-pressed")) === "true");
  check("space on a button does not start playback", (await playing()) === 0);
  await click(button("Move (G)"));

  const timeline = page.getByRole("slider", { name: "Timeline" });
  await timeline.focus();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  check("arrow keys step the timeline", (await attr(timeline, "aria-valuenow")) === "1");
  await page.keyboard.press("End");
  check("End jumps to the last frame", (await attr(timeline, "aria-valuenow")) === "144");

  await page.getByLabel("Message Motion Bot").focus();
  const ring = await page.locator(".composer-box").evaluate((el) => getComputedStyle(el).outlineWidth);
  check("composer shows a focus ring", ring === "2px", ring);

  const opener = page.locator(".titlebar").getByRole("button", { name: "Models" });
  await click(opener);
  const dialog = page.getByRole("dialog", { name: "Models & Providers" });
  let trapped = true;
  for (let i = 0; i < 45; i++) {
    await page.keyboard.press(i < 35 ? "Tab" : "Shift+Tab");
    trapped &&= await focused(".sheet");
  }
  check("Tab stays inside the Models sheet", trapped);
  check("the app behind a modal is inert", await page.locator(".app-content").evaluate((el) => el.inert));

  await click(dialog.locator(".role-card", { hasText: "Fast Coder" }));
  const fallback = dialog.locator(".popover-anchor button").last();
  await click(fallback);
  await page.keyboard.press("Escape");
  await wait();
  check("Escape closes the popover first", (await dialog.locator(".popover").count()) === 0 && (await dialog.isVisible()));

  await click(dialog.getByRole("radio", { name: "Code Patch" }));
  await page.keyboard.press("Escape");
  const confirm = page.getByRole("alertdialog");
  check("Escape asks before discarding edits", await confirm.isVisible());
  await page.keyboard.press("Escape");
  await wait();
  check("Escape again keeps editing", (await confirm.count()) === 0 && (await dialog.isVisible()));
  await page.mouse.click(40, 450);
  await wait();
  check("a backdrop click asks too", await confirm.isVisible());
  await click(confirm.getByRole("button", { name: "Discard changes" }));
  check("discard closes the sheet", (await dialog.count()) === 0);
  check("focus returns to the opener", await opener.evaluate((el) => el === document.activeElement));
}

async function viewport() {
  await open(page, "?project=architectural-desk-lamp&mode=film");
  await click(button("Move (G)"));
  const base = await page.locator(".vp-hit").boundingBox();
  await page.mouse.click(base.x + base.width * 0.6, base.y + base.height * 0.78);
  await wait();
  check("a part without a cut-out has no drag handle", (await page.locator(".gizmo-handle").count()) === 0 && (await text(".knob-tag")).startsWith("Travertine_Base"));
  check("its transform tools are disabled, with the reason", (await button("Move (G)").isDisabled()) && (await text(".knob-hint")).includes("sample image"));
  await page.mouse.click(base.x + base.width * 0.69, base.y + base.height * 0.38);
  await wait();
  const handle = page.locator(".gizmo-handle");
  const before = await handle.boundingBox();
  const from = { x: before.x + before.width / 2, y: before.y + before.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y - 30, { steps: 12 });
  await page.mouse.up();
  await wait();
  const after = await handle.boundingBox();
  const moved = [after.x - before.x, after.y - before.y];
  check("the object follows the pointer", Math.abs(moved[0] - 60) < 4 && Math.abs(moved[1] + 30) < 4, moved.join());
  check("the preview is labelled approximate", (await text(".vp-approx")).startsWith("Approximate preview"));
  await page.keyboard.press("Control+z");
  await wait();

  await open(page, "?project=architectural-desk-lamp&mode=edit");
  await click(button("Lock Dimmer_Dial_Knurled"));
  const roughness = page.getByRole("slider", { name: "Roughness" });
  check("a locked object's material is read only", (await attr(roughness, "aria-disabled")) === "true");
  await click(button("Unlock Dimmer_Dial_Knurled"));

  const lanes = await page.locator(".tl-lanes").boundingBox();
  const ends = await page.locator(".kf").evaluateAll((keys) =>
    keys
      .filter((k) => ["0", "144"].includes(k.dataset.frame))
      .map((k) => {
        const r = k.getBoundingClientRect();
        const lane = k.closest(".tl-lanes").getBoundingClientRect();
        return r.left >= lane.left - 0.5 && r.right <= lane.right + 0.5;
      }),
  );
  check("first and last keyframes are whole", ends.length > 1 && ends.every(Boolean), ends.join());
  const playhead = page.getByRole("slider", { name: "Playhead" });
  const last = await page.locator('.kf[data-frame="144"]').first().boundingBox();
  await page.mouse.move(last.x + last.width / 2 - 6, last.y + last.height / 2);
  await page.mouse.down();
  check("pressing a keyframe snaps to it", (await attr(playhead, "aria-valuenow")) === "144");
  await page.mouse.move(lanes.x + lanes.width / 2, last.y + last.height / 2, { steps: 12 });
  await page.mouse.up();
  await wait();
  check("dragging from a keyframe scrubs", Math.abs(Number(await attr(playhead, "aria-valuenow")) - 72) <= 1, await attr(playhead, "aria-valuenow"));

  await open(page, "?project=chrono-studio-v2&mode=film");
  await say(page.getByLabel("Message Motion Bot"), "titanium roughness 0.4");
  const card = await page.locator(".verify-split").evaluate((el) => {
    const rows = el.querySelectorAll(".vc-row");
    return {
      columns: getComputedStyle(el).gridTemplateColumns.split(" ").length,
      gap: el.querySelector(".vc-summary").getBoundingClientRect().top - rows[rows.length - 1].getBoundingClientRect().bottom,
    };
  });
  check("a card without a sheet is one column", card.columns === 1, String(card.columns));
  check("the result box is spaced from the last check", card.gap >= 8, String(card.gap));

  await open(page);
  await click(button("Model pair"));
  await click(button("Customize roles…"));
  check("the launcher menu closes behind Models", (await page.locator(".popover").count()) === 0);
  await page.keyboard.press("Escape");
  await wait();
  check("one Escape returns to the launcher", (await page.locator(".sheet").count()) === 0);
}

async function limits() {
  await open(page);
  const folder = await mkdtemp(join(tmpdir(), "motion-folder-"));
  const seed = `${ROOT}crates/studio-db/seeds/speaker/`;
  const file = JSON.parse(await readFile(`${seed}project.json`, "utf8"));
  await mkdir(join(folder, "scene"));
  await writeFile(join(folder, "project.motion.json"), JSON.stringify({ name: "From disk", scripts: file.script_files }));
  await writeFile(join(folder, "scene/scene.json"), JSON.stringify({ ...file.document, id: "speaker-from-disk" }));
  for (const name of file.script_files) await writeFile(join(folder, "scene", name), await readFile(seed + name));
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), click(button("Open folder"))]);
  await chooser.setFiles(folder);
  await page.locator(".project-crumb").waitFor();
  check("Open folder loads a project", (await text(".project-crumb .proj")) === "speaker-from-disk");
  await rm(folder, { recursive: true, force: true });

  await click(button("All projects"));
  await page.getByLabel("Describe a game").fill(`Walnut ${"a".repeat(450)}`);
  await newScene("Product Cyclorama");
  const slug = await text(".project-crumb .proj");
  check("a very long name makes a short slug", slug.length <= 48, String(slug.length));
  await say(page.getByLabel("Message Motion Bot"), "b".repeat(450));
  const overflow = await page.evaluate(() =>
    [".msg-user", ".chat-rail", ".titlebar"].filter((s) => {
      const el = document.querySelector(s);
      return !el || el.scrollWidth > el.clientWidth + 1 || el.getBoundingClientRect().right > innerWidth + 1;
    }),
  );
  check("long text wraps instead of overflowing", overflow.length === 0, overflow.join());
}

/** True when the control is fully inside the window and nothing covers it. */
const reachable = (locator) =>
  locator.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && el.contains(hit);
  });

async function narrow() {
  await page.setViewportSize({ width: 1024, height: 700 });
  await open(page, "?project=architectural-desk-lamp&mode=film");
  for (const [label, locator] of [
    ["Export", button("Export")],
    ["MCP :7420", page.locator(".status-pill")],
    ["send", page.locator(".send-btn")],
    ["suggestion chip", page.locator(".chip").first()],
  ]) {
    check(`1024×700 keeps ${label} reachable`, await reachable(locator));
  }
  await click(page.locator(".titlebar").getByRole("button", { name: "Models" }));
  const dialog = page.getByRole("dialog", { name: "Models & Providers" });
  for (const name of ["Save Routing", "Test Connection"]) {
    check(`1024×700 keeps ${name} reachable`, await reachable(dialog.getByRole("button", { name })));
  }
  await page.keyboard.press("Escape");
  await wait();
  const covered = await page.evaluate(() => {
    const tag = document.querySelector(".knob-tag").getBoundingClientRect();
    const arrow = document.querySelector('.knob-gizmo polygon[fill="#68ad84"]').getBoundingClientRect();
    return tag.left < arrow.right + 4 && tag.right > arrow.left - 4 && tag.top < arrow.bottom + 24 && tag.bottom > arrow.top;
  });
  check("1024×700 keeps the knob label off the move arrow", !covered);
  await open(page);
  check("1024×700 fits the New game screen", (await fits()) && (await reachable(button("Create", { exact: true }))));
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  check("390×844 fits the New game screen", (await fits()) && (await reachable(button("Create", { exact: true }))));
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, "?project=architectural-desk-lamp&mode=film");
  check("1280×800 shows the whole project name", await page.locator(".project-crumb .proj").evaluate((e) => e.scrollWidth <= e.clientWidth));
  await page.setViewportSize({ width: 1024, height: 700 });
  await open(page, "?project=architectural-desk-lamp&mode=film");
  await click(mode("Edit"));
  check("1024×700 keeps inspector fields reachable", await reachable(page.getByLabel("Scale Z")));
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function createAndExport() {
  const prompt = page.getByLabel("Describe a game");
  await prompt.fill("Titanium watch hero");
  await wait();
  await newScene("Turntable Rig");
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

/** True when the toast shares no pixels with any viewport readout on screen. */
const toastClear = () =>
  page.evaluate(() => {
    const toast = document.querySelector(".toast")?.getBoundingClientRect();
    if (!toast) return false;
    return [...document.querySelectorAll(".vp-readout, .vp-live-badge, .vp-right-stats, .vp-cam-bottom")].every((el) => {
      const r = el.getBoundingClientRect();
      return toast.right <= r.left || toast.left >= r.right || toast.bottom <= r.top || toast.top >= r.bottom;
    });
  });

async function modifiers() {
  await open(page, "?project=rams-speaker-01&mode=edit");
  await click(page.getByRole("treeitem", { name: /Perforated_Body/ }));
  await click(button("+ Add"));
  await click(page.locator(".menu-item", { hasText: "Mirror" }));
  const block = page.locator(".mod-block", { hasText: "Mirror" });
  const axis = page.getByRole("radiogroup", { name: "Axis" });
  const header = () => block.locator(".m-meta").textContent();
  const checked = (name) => attr(axis.getByRole("radio", { name }), "aria-checked");
  check(
    "Mirror picks its axis with X / Y / Z buttons",
    (await axis.getByRole("radio").count()) === 3 && (await checked("X")) === "true" && (await header()) === "axis X" && (await block.getByRole("slider").count()) === 0,
  );
  await click(axis.getByRole("radio", { name: "Z" }));
  check("picking an axis updates the header", (await header()) === "axis Z" && (await checked("Z")) === "true");
  await page.keyboard.press("ArrowLeft");
  await wait();
  check("arrow keys move the axis", (await header()) === "axis Y");
  await page.keyboard.press("ArrowRight");
  await wait();

  await click(mode("Code"));
  const script = page.getByLabel("Edit speaker.scene.ts");
  check("the Mirror is written to the script", (await script.inputValue()).includes('{ type: "mirror", axis: "z" }'));

  await click(mode("Edit"));
  await click(block.locator(".mod-item"));
  await click(block.getByRole("button", { name: "Remove" }));
  await click(mode("Code"));
  check("removing it clears the script", !(await script.inputValue()).includes('"mirror"'));
}

async function guards() {
  await open(page, "?project=architectural-desk-lamp&mode=edit");
  await click(page.getByRole("treeitem", { name: /Travertine_Base/ }));
  const disabled = [];
  for (const name of ["Position X", "Position Y", "Position Z", "Rotation X", "Scale Z"]) {
    disabled.push(await page.getByLabel(name).isDisabled());
  }
  check("a part baked into the sample has no numeric transform", disabled.every(Boolean), disabled.join());
  check("the inspector says why", (await text(".insp-note")).includes("Can’t be dragged on the sample image"));
  await click(page.getByRole("treeitem", { name: /Dimmer_Dial_Knurled/ }));
  check("the knob keeps numeric transforms", (await page.getByLabel("Position X").isEnabled()) && (await page.getByLabel("Scale Z").isEnabled()));

  await click(mode("Film"));
  await say(page.getByLabel("Message Motion Bot"), "move the travertine base left");
  const reply = await page.locator("[data-turn]").last().textContent();
  check("the bot refuses to move a baked-in part", reply.includes("Nothing was changed") && reply.includes("sample image"), reply);

  await click(mode("Edit"));
  await click(page.getByRole("treeitem", { name: /Travertine_Base/ }));
  await page.keyboard.press("ArrowDown");
  await wait();
  const stem = page.getByRole("treeitem", { name: /Stem_Tube/ });
  check(
    "ArrowDown in the outliner selects the next row",
    (await attr(stem, "aria-selected")) === "true" && (await text(".sel-obj-name")) === "Stem_Tube" && (await stem.evaluate((el) => el === document.activeElement)),
  );
  await page.keyboard.press("ArrowUp");
  await wait();
  check("ArrowUp selects the row above", (await text(".sel-obj-name")) === "Travertine_Base");

  const refuse = async () => {
    await click(mode("Code"));
    const editor = page.getByLabel("Edit lamp.scene.ts");
    await editor.fill((await editor.inputValue()).replace("roughness: 0.24", "roughness: 0.3"));
    await page.locator(".toast.error").waitFor();
    await click(mode("Edit"));
  };
  await click(button("Lock Dimmer_Dial_Knurled"));
  await refuse();
  check("a locked edit raises a refusal toast", (await text(".toast.error")).includes("locked"));
  await click(button("Unlock Dimmer_Dial_Knurled"));
  check("unlocking dismisses it", (await page.locator(".toast").count()) === 0);
  await click(button("Lock Dimmer_Dial_Knurled"));
  await refuse();
  await click(page.getByRole("treeitem", { name: /Stem_Tube/ }));
  check("selecting something else dismisses it", (await page.locator(".toast").count()) === 0);

  for (const [width, height] of [[1440, 900], [1280, 800], [1024, 700]]) {
    await page.setViewportSize({ width, height });
    for (const view of ["Film", "Edit"]) {
      await open(page, `?project=architectural-desk-lamp&mode=${view.toLowerCase()}`);
      await click(button("Export"));
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("dialog", { name: /^Export/ }).locator(".export-row").first().click(),
      ]);
      await download.delete();
      await page.locator(".toast").waitFor();
      check(`${width}×${height} ${view} toast clears the viewport readouts`, await toastClear());
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  await open(page, "?project=architectural-desk-lamp&mode=film");
  await click(page.locator(".titlebar").getByRole("button", { name: "Models" }));
  const dialog = page.getByRole("dialog", { name: "Models & Providers" });
  await click(dialog.getByRole("radio", { name: "Code Patch" }));
  await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
  const confirm = page.getByRole("alertdialog");
  check("footer Cancel asks before discarding edits", await confirm.isVisible());
  await click(confirm.getByRole("button", { name: "Keep editing" }));
  check("Keep editing returns to the sheet", (await confirm.count()) === 0 && (await dialog.isVisible()));
  await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
  await click(confirm.getByRole("button", { name: "Discard changes" }));
  check("Discard after Cancel closes the sheet", (await dialog.count()) === 0);
  await click(page.locator(".titlebar").getByRole("button", { name: "Models" }));
  await click(dialog.getByRole("button", { name: "Cancel", exact: true }));
  check("Cancel with no edits closes at once", (await dialog.count()) === 0);
}

const settled = () => page.waitForSelector('[data-viewport="live"][data-settled="true"]', { timeout: 120000 });

/** How much the pixels of an element vary, and a fingerprint of them. */
async function pixels(locator) {
  const png = (await locator.screenshot()).toString("base64");
  return page.evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const canvas = new OffscreenCanvas(48, 27);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(image, 0, 0, 48, 27);
    const rgba = ctx.getImageData(0, 0, 48, 27).data;
    const lum = [];
    for (let i = 0; i < rgba.length; i += 4) lum.push(0.3 * rgba[i] + 0.6 * rgba[i + 1] + 0.1 * rgba[i + 2]);
    const mean = lum.reduce((a, b) => a + b) / lum.length;
    return { spread: Math.sqrt(lum.reduce((a, b) => a + (b - mean) ** 2, 0) / lum.length), lum };
  }, png);
}
const differs = (a, b) => a.lum.reduce((sum, v, i) => sum + Math.abs(v - b.lum[i]), 0) / a.lum.length;

/** Types into a number field the way a person does: focus, then replace the value. */
async function enter(field, value) {
  await field.focus();
  await wait();
  await field.fill(value);
  await field.press("Enter");
  await wait();
}

async function threeD() {
  await open(page, "?project=empty-studio&mode=edit");
  await settled();
  const view = page.locator('[data-viewport="live"]');
  check("an empty project opens a live 3D viewport", (await view.locator("canvas").count()) === 1);
  const stage = await pixels(view);
  check("the stage is drawn, not blank", stage.spread > 3, String(stage.spread));
  check("the viewport says it is live 3D", (await text(".vp-right-stats")).includes("Live 3D"));

  await click(button("Add object"));
  await click(button("Bottle (lathe)"));
  await settled();
  check("adds a lathed bottle", await page.getByRole("treeitem", { name: /Bottle_1/ }).isVisible());
  check("the new object is selected", (await text(".sel-obj-name")) === "Bottle_1");
  const added = await pixels(view);
  check("the bottle is drawn", differs(stage, added) > 1, String(differs(stage, added)));

  await click(page.getByRole("tab", { name: "Material" }));
  check("the bottle has its own material", (await page.getByLabel("Assigned material").inputValue()) === "bottle_mat_1");
  await page.getByLabel("Albedo map").selectOption("assets/pavilion.jpg");
  await page.waitForSelector('[data-viewport="live"][data-textures="1"]', { timeout: 30000 });
  await settled();
  const textured = await pixels(view);
  check("a bound texture changes the picture", differs(added, textured) > 1, String(differs(added, textured)));

  const addKey = async (channel) => {
    await click(button("Key", { exact: true }));
    await click(page.locator(".popover .menu-item", { hasText: channel }));
  };
  await addKey("Rotation");
  check("keys three rotation channels", (await page.locator(".tl-track-lbl").count()) === 3);
  const capShows = await page.locator(".tl-playhead-cap").evaluate((cap) => {
    cap.style.pointerEvents = "auto";
    const box = cap.getBoundingClientRect();
    const hit = document.elementFromPoint(box.x + 2, box.y + 3);
    cap.style.pointerEvents = "";
    return hit === cap;
  });
  check("the playhead cap shows on the ruler", capShows);
  const playhead = page.getByRole("slider", { name: "Playhead" });
  const lanes = await playhead.boundingBox();
  await page.mouse.click(lanes.x + lanes.width / 2, lanes.y + 10);
  await wait();
  await click(page.getByRole("tab", { name: "Object" }));
  const spin = page.getByLabel("Rotation Y");
  await enter(spin, "120");
  const rotY = page.locator('[data-track="bottle_1:rot.y"]');
  check("editing an animated value keys it at the playhead", (await rotY.count()) === 2);
  await enter(page.getByLabel("Position X"), "0.25");
  await settled();
  await click(rotY.first());
  await wait();
  const start = await spin.inputValue();
  await click(rotY.last());
  await wait();
  const end = await spin.inputValue();
  check("the timeline animates the value", start === "0.0°" && end === "120.0°", `${start} → ${end}`);
  await click(button("Delete key"));
  check("deletes the selected key", (await rotY.count()) === 1);
  await page.keyboard.press("Control+z");
  await wait();
  check("undo brings the key back", (await rotY.count()) === 2);

  await click(button("Add object"));
  await click(button("Ice cube"));
  await settled();
  await click(page.getByRole("tab", { name: "Object" }));
  check("adds a faceted ice cube", Number(await page.getByLabel("Irregularity").inputValue()) > 0 && Number(await page.getByLabel("Bevel").inputValue()) > 0);
  await click(page.getByRole("tab", { name: "Material" }));
  check("see-through materials offer coat roughness", await page.getByRole("slider", { name: "Coat rough" }).isVisible());
  check("and say what sets their clarity", (await text(".insp-note")).includes("not refraction"));

  await click(button("Add object"));
  await click(button("Area light"));
  check("adds a light", await page.getByRole("treeitem", { name: /Area_Light_1/ }).isVisible());

  await enter(page.getByLabel("Duration in seconds"), "0.25");
  check("sets the duration", (await text(".tl-meta")).includes("/ 6"), await text(".tl-meta"));

  await click(button("Export"));
  const dialog = page.getByRole("dialog", { name: /^Export/ });
  check("offers frame and video export", (await dialog.getByRole("button", { name: "Export Frame" }).isVisible()) && (await dialog.getByRole("button", { name: "Export Video" }).isEnabled()));
  await click(dialog.getByRole("radio", { name: "MP4 · H.264" }));
  check("MP4 is honestly unavailable in the preview", (await dialog.getByRole("button", { name: "Export Video" }).isDisabled()) && (await dialog.textContent()).includes("ffmpeg"));
  await click(dialog.getByRole("radio", { name: "WebM" }));
  const [still] = await Promise.all([
    page.waitForEvent("download", { timeout: 120000 }),
    dialog.getByRole("button", { name: "Export Frame" }).click(),
  ]);
  const png = await readFile(await still.path());
  check("exports a 1280×720 PNG frame", still.suggestedFilename().endsWith(".png") && png.readUInt32BE(16) === 1280 && png.readUInt32BE(20) === 720);
  await wait();
  await click(button("Export"));
  const [video] = await Promise.all([
    page.waitForEvent("download", { timeout: 180000 }),
    page.getByRole("dialog", { name: /^Export/ }).getByRole("button", { name: "Export Video" }).click(),
  ]);
  const webm = await readFile(await video.path());
  check("exports a WebM video", video.suggestedFilename() === "empty-studio.webm" && webm.length > 2000 && webm.readUInt32BE(0) === 0x1a45dfa3, String(webm.length));
  await page.locator(".toast").waitFor();

  await click(mode("Film"));
  await settled();
  check("the Film view draws the same 3D scene", (await view.locator("canvas").count()) === 1);
  await say(page.getByLabel("Message Motion Bot"), "exposure 0.3");
  await say(page.getByLabel("Message Motion Bot"), "AO 0.6");
  check("the thread keeps both turns on the 3D scene", (await turns()) === 2);
}

/** Renders a four-colour label through the real engine and reads where the colours land. */
async function labelOrientation() {
  await open(page, "?harness=render");
  await page.waitForFunction(() => window.motionHarness);
  const { document: doc } = JSON.parse(await readFile(`${ROOT}crates/studio-db/seeds/empty/project.json`, "utf8"));
  doc.materials.push({
    id: "label", name: "Label", kind: "physical", base_color: "#ffffff", metallic: 0, roughness: 0.9, anisotropy: 0,
    textures: { decal: "assets/quadrants.png" }, decal_rect: [0.35, 0, 0.65, 1],
  });
  doc.objects.push({
    id: "band", name: "Band", kind: "mesh", parent: "scene_root", visible: true, locked: false, material: "label",
    geometry: { type: "lathe", points: [[0.3, -0.12], [0.3, 0.12]], segments: 96 },
    transform: { position: [0, 0.4, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  });
  const camera = doc.objects.find((o) => o.id === "camera_hero");
  camera.transform.position = [0, 0.4, 2];
  camera.camera = { ...camera.camera, focal_mm: 80, aperture: 16, target: [0, 0.4, 0] };
  doc.active_camera = camera.id;
  doc.render.shading = "lit";
  const colours = await page.evaluate(async (document_) => {
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = [2048, 512];
    const ctx = canvas.getContext("2d");
    ["#e00000", "#00c000", "#0000e0", "#e0c000"].forEach((colour, i) => {
      ctx.fillStyle = colour;
      ctx.fillRect((i % 2) * 1024, Math.floor(i / 2) * 256, 1024, 256);
    });
    const assets = { "assets/quadrants.png": canvas.toDataURL("image/png") };
    await window.motionHarness.open({ document: document_, assets, width: 320, height: 180 });
    const image = await createImageBitmap(await (await fetch(await window.motionHarness.frame(0))).blob());
    const out = new OffscreenCanvas(320, 180).getContext("2d");
    out.drawImage(image, 0, 0);
    window.motionHarness.close();
    // Top left, top right, bottom left, bottom right of the face toward the camera.
    return [[102, 68], [218, 68], [102, 112], [218, 112]].map(([x, y]) => [...out.getImageData(x, y, 1, 1).data.slice(0, 3)]);
  }, doc);
  const [red, green, blue, yellow] = colours;
  const upright =
    red[0] > red[1] * 1.3 && red[0] > red[2] * 1.3 &&
    green[1] > green[0] * 1.3 && green[1] > green[2] * 1.3 &&
    blue[2] > blue[0] * 1.3 && blue[2] > blue[1] * 1.3 &&
    yellow[0] > yellow[2] * 1.5 && yellow[1] > yellow[2] * 1.5;
  check("a label is drawn upright and unmirrored in its rect", upright, JSON.stringify(colours));
}

async function routingUpgrade() {
  await open(page);
  await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem("motion-studio.routing") ?? "null");
    if (saved) localStorage.removeItem("motion-studio.routing");
    localStorage.setItem(
      "motion-studio.routing",
      JSON.stringify({
        version: 3,
        roles: {
          planner: {
            provider: "anthropic", model: "claude-opus-5-6", tool_mode: "native_json",
            fallback: [{ provider: "anthropic", model: "claude-sonnet-5-6" }],
            temperature: 0.4, max_tokens: 8192, context_window: 1000000, turn_budget_usd: 0.5,
            verify_retry: true, max_retries: 3, effort: "high",
          },
        },
      }),
    );
  });
  await open(page, "?project=architectural-desk-lamp&mode=film");
  await click(page.locator(".titlebar").getByRole("button", { name: "Models" }));
  const dialog = page.getByRole("dialog", { name: "Models & Providers" });
  await click(dialog.locator(".role-card", { hasText: "Planner" }));
  await click(dialog.getByRole("button", { name: "Fallback Chain" }));
  const rows = await dialog.locator(".chain-row").allTextContents();
  check("a version 3 routing gains gateway fallbacks", rows.length === 3, rows.join(" | "));
  check(
    "the planner falls back to Vercel and OpenRouter",
    rows.some((r) => r.includes("Vercel · anthropic/claude-opus-5.6")) && rows.some((r) => r.includes("OpenRouter · anthropic/claude-opus-5.6")),
    rows.join(" | "),
  );
  await page.keyboard.press("Escape");
  await page.evaluate(() => localStorage.removeItem("motion-studio.routing"));
}

async function activeProvider() {
  await open(page, "?project=architectural-desk-lamp&mode=film");
  await click(page.locator(".titlebar").getByRole("button", { name: "Models" }));
  const dialog = page.getByRole("dialog", { name: "Models & Providers" });
  const marks = (where) =>
    where.locator(".provider-logo").evaluateAll((all) =>
      all.map((el) => ({ logo: el.dataset.logo, width: el.querySelector("svg")?.getBoundingClientRect().width ?? 0 })),
    );
  const drawn = (all) => all.length === 8 && new Set(all.map((m) => m.logo)).size === 8 && all.every((m) => m.width === 14);
  const listed = await marks(dialog.locator(".nav-group.providers"));
  check("every listed provider shows its own logo", drawn(listed), JSON.stringify(listed));

  const picker = dialog.getByRole("button", { name: "Active provider", exact: true });
  check("Active provider starts per role", (await picker.getAttribute("data-value")) === "");
  await picker.press("ArrowDown");
  const options = dialog.getByRole("listbox", { name: "Active provider" });
  const offeredMarks = await marks(options);
  check("every provider option shows its logo", drawn(offeredMarks), JSON.stringify(offeredMarks));
  await page.keyboard.press("Escape");
  check("Escape closes the picker, not the dialog", (await options.count()) === 0 && (await dialog.count()) === 1);
  await picker.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await wait();
  check("the picker works from the keyboard", (await picker.getAttribute("data-value")) === "ollama");
  await click(picker);
  await click(options.locator('[data-value="vercel_gateway"]'));
  check("the picker button shows the chosen logo", (await picker.locator('.provider-logo[data-logo="vercel"]').count()) === 1);
  const cards = await dialog.locator(".role-card .rc-model").allTextContents();
  check("every role is routed through the active provider", cards.length === 4 && cards.every((c) => c.startsWith("Vercel")), cards.join(" | "));
  await click(dialog.locator(".role-card", { hasText: "Fast Coder" }));
  const endpoint = dialog.getByRole("button", { name: "Provider Endpoint" });
  check("the role's endpoint is locked to it", await endpoint.isDisabled());
  check("role cards and the endpoint show the logo", (await dialog.locator('.role-card .provider-logo[data-logo="vercel"]').count()) === 4 && (await endpoint.locator('[data-logo="vercel"]').count()) === 1);
  await click(dialog.getByRole("button", { name: "Fallback Chain" }));
  const offered = await dialog.locator(".chain-add option").allTextContents();
  check("fallbacks offered stay on the active provider", offered.length > 1 && offered.slice(1).every((o) => o.startsWith("Vercel")), offered.join(" | "));
  await page.keyboard.press("Escape");
  await click(dialog.getByRole("button", { name: "Save Routing" }));
  check("the launcher and pill name the routed model", (await attr(page.locator(".model-pill"), "title")).includes("Opus 5.6"));
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("motion-studio.routing")));
  check("the active provider is saved, roles kept", saved.active_provider === "vercel_gateway" && saved.roles.planner.provider === "anthropic");
  await page.evaluate(() => localStorage.removeItem("motion-studio.routing"));
}

/** The desktop transport against a scripted core: streaming, errors and no-model replies. */
async function desktopTurns() {
  const desk = await newPage(browser);
  const core = await desktopCore(desk.page);
  const d = desk.page;
  d.setDefaultTimeout(8000);
  const composer = () => d.getByLabel("Message Motion Bot");
  const working = () => d.getByText("Working on it…").count();
  const say = async (prompt) => {
    await composer().fill(prompt);
    await composer().press("Enter");
  };
  try {
    core.keys = { ...core.keys, vercel_gateway: false };
    core.routing = { ...core.routing, active_provider: "vercel_gateway" };
    await open(d, "?project=empty-studio&mode=film");
    await d.locator(".model-pill").waitFor();
    const pill = () => d.locator(".model-pill").textContent();
    check("no key: no green dot and no model name", (await d.locator(".model-pill .dot-success").count()) === 0 && (await pill()).includes("Local rules"), await pill());
    check("no key: no cost estimate", (await d.locator(".budget-tag").count()) === 0);
    check("no key: the pill says which provider to connect", (await pill()).includes("Connect Vercel"), await pill());

    await say("can you help");
    await d.locator("[data-turn]").waitFor();
    const reply = await d.locator("[data-turn]").textContent();
    check("a no-model reply says no model is connected", reply.includes("No model connected") && !reply.includes("0 ops applied"), reply);
    check("no stuck Working on it after a no-model reply", (await working()) === 0);
    check("the missing provider is named once", reply.split("Connect Vercel AI Gateway: it is").length === 2, reply);
    await d.getByRole("button", { name: "Connect Vercel AI Gateway" }).click();
    const sheet = d.getByRole("dialog", { name: "Models & Providers" });
    check("Connect provider opens its Models section", (await sheet.locator(".s-main .sec-title").first().textContent()) === "Vercel AI Gateway");
    await d.keyboard.press("Escape");

    await say("boom");
    await d.locator(".toast.error").waitFor();
    await d.waitForTimeout(100);
    check("no stuck Working on it after a rejected turn", (await working()) === 0);
    check("the composer is ready again", (await d.getByRole("button", { name: "Send" }).count()) === 1);

    core.keys = { ...core.keys, vercel_gateway: true };
    core.routing = { ...core.routing, active_provider: null };
    await open(d, "?project=empty-studio&mode=film");
    await d.getByRole("button", { name: "Models" }).first().click();
    await sheet.getByRole("button", { name: "Active provider", exact: true }).click();
    await sheet.getByRole("option", { name: /Vercel AI Gateway/ }).click();
    await sheet.getByRole("button", { name: "Save Routing" }).click();
    await d.locator(".budget-tag").waitFor();
    check("a stored key is not green until it answers", (await d.locator(".model-pill .dot-success").count()) === 0 && (await pill()).includes("Opus 5.6"), await pill());

    await say("add a can");
    const block = d.locator(".live-turn .thinking");
    await block.waitFor();
    await d.waitForFunction(() => document.querySelector(".thinking-body")?.textContent.includes("lit from the left"));
    check("reasoning streams into an open panel", (await block.locator(".thinking-head").getAttribute("aria-expanded")) === "true");
    check("the running turn shows its prompt and progress", (await working()) === 1 && (await d.locator(".msg-user").last().textContent()) === "add a can");

    const thread = await d.locator(".thread-title").textContent();
    await d.locator(".rail-actions").getByRole("button", { name: "New thread" }).click();
    check("another thread does not show the running turn", (await working()) === 0 && (await d.locator(".thinking").count()) === 0);
    await d.locator(".thread-select").click();
    await d.locator(".popover").getByRole("button", { name: thread, exact: true }).click();

    core.gates.shift().open();
    await d.locator(".live-turn .preview-strip img").waitFor();
    const live = await d.locator(".live-turn").textContent();
    check("reply text streams and tool steps show", live.includes("checking it.") && live.includes("Editing the scene") && live.includes("Rendering a preview"), live);
    check("a stale turn's update is ignored", !live.includes("STALE"), live);
    check("finished reasoning folds to how long it took", /Thought for \d+s/.test(await d.locator(".live-turn .thinking-head").textContent()));
    check("a preview thumbnail shows while running", (await d.locator(".live-turn .preview-strip img").count()) === 1);

    core.gates.shift().open();
    await d.locator("[data-turn]").last().locator(".thinking").waitFor();
    const turn = d.locator("[data-turn]").last();
    check("no Working on it once the turn lands", (await working()) === 0 && (await d.locator(".live-turn").count()) === 0);
    check("the turn keeps a collapsed Thought for Xs", (await turn.locator(".thinking-head").textContent()) === "Thought for 3s" && (await turn.locator(".thinking-body").count()) === 0);
    await turn.locator(".thinking-head").click();
    check("the reasoning can be reopened", (await turn.locator(".thinking-body").textContent()).includes("lit from the left"));
    check("the preview thumbnail stays in the trace", (await turn.locator(".preview-strip img").count()) === 1);
    check("an answered provider turns the dot green", (await d.locator(".model-pill .dot-success").count()) === 1);
    check("no desktop console errors", desk.errors.length === 0, desk.errors.join(" | "));
  } finally {
    await core.close();
    await desk.context.close();
  }
}

/** Film export: the dialog against the preview, then the desktop transport against a scripted core. */
async function filmExport() {
  await open(page, "?project=empty-studio&mode=edit");
  await click(button("Export"));
  const preview = page.getByRole("dialog", { name: /^Export/ });
  check("Fast is the default render mode", (await attr(preview.getByRole("radio", { name: "Fast (WebGL)" }), "aria-checked")) === "true" && (await preview.locator(".film-panel").count()) === 0);
  await click(preview.getByRole("radio", { name: "Film (Path-Traced)" }));
  check("the preview says Film needs the desktop app", (await preview.textContent()).includes("needs the desktop app"));
  check("and disables both Film exports", (await preview.getByRole("button", { name: "Export Frame" }).isDisabled()) && (await preview.getByRole("button", { name: "Export Video" }).isDisabled()));
  await page.keyboard.press("Escape");

  const desk = await newPage(browser);
  const core = await desktopCore(desk.page);
  const d = desk.page;
  d.setDefaultTimeout(8000);
  try {
    await open(d, "?project=empty-studio&mode=edit");
    await d.getByRole("button", { name: "Export" }).click();
    const dialog = d.getByRole("dialog", { name: /^Export/ });
    const radio = (name) => dialog.getByRole("radio", { name, exact: true });
    const checked = async (name) => (await attr(radio(name), "aria-checked")) === "true";
    await radio("Film (Path-Traced)").click();
    const samples = dialog.getByLabel("Samples", { exact: true });
    check("Film starts on the Production preset", (await checked("Production")) && (await samples.inputValue()) === "128");
    await radio("Preview").click();
    check("a preset sets samples and bounces", (await samples.inputValue()) === "32" && (await dialog.getByLabel("Bounces", { exact: true }).inputValue()) === "4");
    await samples.fill("24");
    await samples.press("Enter");
    check("custom samples leave no preset selected", (await dialog.locator(".film-panel").getByRole("radio", { name: /^(Preview|Production|Film)$/, checked: true }).count()) === 0);
    check("fog density waits for volumetrics", (await dialog.getByRole("slider", { name: "Fog density" }).count()) === 0);
    await dialog.getByRole("switch", { name: "Volumetrics" }).click();
    check("volumetrics reveals fog density", await dialog.getByRole("slider", { name: "Fog density" }).isVisible());
    await radio("CPU").click();
    await radio("A-Trous").click();
    await radio("ACES").click();

    await dialog.getByRole("button", { name: "Export Frame" }).click();
    await d.locator(".toast").filter({ hasText: "traced on CPU" }).waitFor();
    const [still] = core.films;
    const sent = JSON.parse(still.scene);
    check("a Film still sends the chosen settings", still.width === 1280 && still.settings.samples === 24 && still.settings.bounces === 4 && still.settings.device === "cpu" && still.settings.denoiser === "atrous" && still.settings.toneMapping === "aces" && still.settings.fogDensity === 0.03, JSON.stringify(still.settings));
    check("the traced scene leaves post to the tracer", !sent.post && Object.keys(sent.nodes).length > 0 && Number.isFinite(still.settings.exposure));

    await d.getByRole("button", { name: "Export" }).click();
    await radio("Film (Path-Traced)").click();
    core.holdFilm = true;
    await dialog.getByRole("button", { name: "Export Video" }).click();
    const status = dialog.locator(".export-progress");
    await status.filter({ hasText: "sample 64 of 128" }).waitFor();
    check("video progress names the frame and sample", /Frame 1 of \d+, sample 64 of 128/.test(await status.textContent()), await status.textContent());
    await d.locator(".scrim").click({ position: { x: 8, y: 8 } });
    check("a click outside keeps a running Film export", await dialog.isVisible());
    await status.getByRole("button", { name: "Cancel" }).click();
    await d.locator(".toast").filter({ hasText: "Export cancelled" }).waitFor();
    check("Cancel stops the render at once", core.cancelled.includes(core.films.at(-1).job) && !core.calls.includes("export_video"));
    check("and leaves the dialog ready again", await dialog.getByRole("button", { name: "Export Video" }).isEnabled());
    core.gates.shift()?.open();

    await dialog.getByRole("button", { name: "Export Video" }).click();
    await status.waitFor();
    const job = core.films.at(-1).job;
    await dialog.getByRole("button", { name: "Close" }).click();
    await d.waitForTimeout(200);
    check("closing the dialog cancels the render", core.cancelled.includes(job) && !core.calls.includes("export_video"));
    core.gates.shift()?.open();
    check("no desktop console errors", desk.errors.length === 0, desk.errors.join(" | "));
  } finally {
    await core.close();
    await desk.context.close();
  }
}

try {
  for (const step of [launcher, bot, studio, code, models, createAndExport, keyboard, viewport, limits, narrow, modifiers, guards, threeD, labelOrientation, routingUpgrade, newGame, play]) {
    try {
      await step();
    } catch (error) {
      check(`${step.name} completed`, false, error.message.split("\n").slice(0, 4).join(" | "));
    }
  }
  for (const step of [activeProvider, desktopTurns, filmExport]) {
    await step().catch((error) => check(`${step.name} completed`, false, error.message.split("\n").slice(0, 4).join(" | ")));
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
