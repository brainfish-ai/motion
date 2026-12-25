import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RoleRouting } from "../components/models/RoleRouting";
import { Studio } from "../engine/engine";
import { loadSeed } from "../engine/seeds";
import { PreviewTransport } from "../transport/preview";
import { assetChain, assetIntent, previewAssetTurn, roleChain } from "./assets";
import { chain, defaultRouting, modelName, providerOf, restore, validate, type Routing } from "./routing";

const cases: { prompt: string; kind: string | null; width?: number; height?: number }[] = JSON.parse(
  readFileSync(new URL("../../fixtures/asset-intents.json", import.meta.url), "utf8"),
);

/** A routing saved before asset generation existed. */
function legacy(): Routing {
  const saved = defaultRouting();
  const { version: _version, model_labels: _labels, ...rest } = saved;
  rest.providers = rest.providers
    .filter((p) => p.id !== "vercel_gateway")
    .map(({ image_api: _api, key_check_path: _path, ...p }) => ({
      ...p,
      models: p.models.filter((m) => !saved.roles.asset_gen.model.includes(m)),
    }));
  rest.roles.asset_gen = { ...rest.roles.asset_gen, provider: "", model: "", fallback: [], turn_budget_usd: 0.2 };
  return rest as Routing;
}

const render = (routing: Routing) =>
  renderToStaticMarkup(
    createElement(RoleRouting, {
      routing,
      active: "asset_gen",
      onActive: () => {},
      onChange: () => {},
      onOpenProvider: () => {},
    }),
  );

describe("asset generation routing", () => {
  it("ships a valid gateway chain with a display name", () => {
    const routing = defaultRouting();
    expect(validate(routing)).toBeNull();
    const [primary, fallback] = chain(routing, "asset_gen");
    expect([primary.provider, fallback.provider]).toEqual(["vercel_gateway", "openrouter"]);
    expect(primary.model).toBe(fallback.model);
    for (const target of [primary, fallback]) {
      const provider = providerOf(routing, target.provider)!;
      expect(provider.models).toContain(target.model);
      expect(provider.needs_key).toBe(true);
      expect(provider.image_api?.endpoint).toBe("chat_completions");
    }
    expect(modelName(primary.model, routing.model_labels)).toBe("Nano Banana 3");
  });

  it("migrates an older saved routing that left the role empty", () => {
    const restored = restore(legacy());
    const current = defaultRouting();
    expect(chain(restored, "asset_gen")).toEqual(chain(current, "asset_gen"));
    expect(restored.roles.asset_gen.turn_budget_usd).toBe(0.2);
    expect(providerOf(restored, "vercel_gateway")).toEqual(providerOf(current, "vercel_gateway"));
    expect(providerOf(restored, "openrouter")!.models).toContain(current.roles.asset_gen.model);
    expect(providerOf(restored, "openrouter")!.image_api).toEqual(providerOf(current, "openrouter")!.image_api);
    expect(restored.model_labels).toEqual(current.model_labels);
  });

  it("keeps an explicit choice while migrating", () => {
    const saved = legacy();
    saved.roles.asset_gen = { ...saved.roles.asset_gen, provider: "openrouter", model: "my/own-model" };
    expect(chain(restore(saved), "asset_gen")).toEqual([{ provider: "openrouter", model: "my/own-model" }]);
  });

  it("preserves a custom model, gateway edits and a cleared role on this release", () => {
    const edited = defaultRouting();
    providerOf(edited, "vercel_gateway")!.models.push("acme/imagine-9:batch");
    edited.roles.asset_gen.model = "acme/imagine-9:batch";
    const restored = restore(JSON.parse(JSON.stringify(edited)));
    expect(restored.roles.asset_gen.model).toBe("acme/imagine-9:batch");
    expect(providerOf(restored, "vercel_gateway")!.models).toContain("acme/imagine-9:batch");

    Object.assign(edited.roles.asset_gen, { provider: "", model: "", fallback: [] });
    expect(chain(restore(edited), "asset_gen")).toEqual([]);
  });

  it("adds temperature omission to a saved gateway without overriding choices", () => {
    const gateway = (routing: Routing) => providerOf(routing, "vercel_gateway")!;
    const saved = defaultRouting();
    saved.version = 2;
    delete gateway(saved).image_api!.omit_temperature;
    Object.assign(saved.roles.asset_gen, { provider: "", model: "", fallback: [] });

    const restored = restore(saved);
    expect(restored.version).toBe(defaultRouting().version);
    expect(gateway(restored).image_api!.omit_temperature).toBe(true);
    expect(providerOf(restored, "openrouter")!.image_api!.omit_temperature).toBeUndefined();
    expect(chain(restored, "asset_gen")).toEqual([]);

    gateway(saved).image_api!.omit_temperature = false;
    expect(gateway(restore(saved)).image_api!.omit_temperature).toBe(false);

    delete gateway(saved).image_api!.omit_temperature;
    gateway(saved).base_url = "https://proxy.example/v1";
    expect(gateway(restore(saved)).image_api!.omit_temperature).toBeUndefined();
  });

  it("rejects a key check path that could change the host", () => {
    const routing = defaultRouting();
    providerOf(routing, "openrouter")!.key_check_path = "@evil.example";
    expect(validate(routing)).toContain("must start with /");
  });
});

describe("image requests", () => {
  it.each(cases)("reads $prompt", ({ prompt, kind, width, height }) => {
    expect(assetIntent(prompt)).toEqual(kind === null ? null : { kind, width, height });
  });

  it("reports which chain entries have a key, and nothing about the key", () => {
    const routing = defaultRouting();
    expect(assetChain(routing, {}).map((e) => e.ready)).toEqual([false, false]);
    expect(assetChain(routing, { openrouter: true }).map((e) => e.ready)).toEqual([false, true]);
  });

  it("records an honest non-result in the preview instead of an image", () => {
    const studio = new Studio(loadSeed("architectural-desk-lamp")!);
    const before = studio.snapshot().hash;
    const prompt = "Generate a walnut albedo texture";
    const turn = studio.runTurn(previewAssetTurn(defaultRouting(), "t", prompt, assetIntent(prompt)!));
    expect(turn.assets).toHaveLength(1);
    expect(turn.assets![0]).toMatchObject({ status: "needs_key", path: null, cost_usd: null });
    expect(turn.status).toBe("applied");
    expect(studio.snapshot().hash).toBe(before);
    expect(turn.reply).toContain("No albedo image was generated");
  });

  it("routes preview image prompts to the asset step, not the local rules", async () => {
    const transport = new PreviewTransport();
    transport.getRouting = async () => defaultRouting();
    const snapshot = await transport.botTurn("t", "create a tileable linen texture");
    expect(snapshot.turns.at(-1)!.assets?.[0].kind).toBe("texture");
  });
});

describe("Asset Generation settings", () => {
  it("shows the chain, its key state and an editable model ID", () => {
    const markup = render(defaultRouting());
    expect(markup).toContain("Vercel AI Gateway");
    expect(markup).toContain("Fallback 1 · OpenRouter");
    expect(markup).toContain("Desktop app only");
    expect(markup).toContain('aria-label="Another Model ID"');
    expect(markup).not.toContain("Tool Calling Mode");
  });

  it("follows the configured model without code changes", () => {
    const routing = defaultRouting();
    routing.roles.asset_gen.model = "acme/imagine-9:batch";
    routing.roles.asset_gen.fallback = [];
    expect(render(routing)).toContain("imagine-9:batch");
  });

  it("renders the svg_gen chain and SVG empty copy separately from asset_gen", () => {
    const routing = defaultRouting();
    const svgEntries = roleChain(routing, "svg_gen", { vercel_gateway: true });
    expect(svgEntries.map((e) => e.model)).toContain("quiverai/arrow-2.5");
    expect(svgEntries.every((e) => !e.model.includes("nano-banana"))).toBe(true);

    const markup = renderToStaticMarkup(
      createElement(RoleRouting, {
        routing,
        active: "svg_gen",
        onActive: () => {},
        onChange: () => {},
        onOpenProvider: () => {},
      }),
    );
    const detail = markup.slice(markup.indexOf('class="detail-panel"'));
    expect(detail).toContain("Arrow 2.5");
    expect(detail).toContain("Arrow 2.5 Telos");
    expect(detail).not.toContain("Nano Banana 3");
    const select = detail.match(/<select aria-label="Model ID">([\s\S]*?)<\/select>/)?.[1] ?? "";
    expect(select).toContain('value="quiverai/arrow-2.5"');
    expect(select).toContain('value="quiverai/arrow-2.5-telos"');
    expect(select).not.toContain("claude-opus");
    expect(select).not.toContain("nano-banana");

    const empty = defaultRouting();
    empty.roles.svg_gen = { ...empty.roles.svg_gen, provider: "", model: "", fallback: [] };
    const emptyMarkup = renderToStaticMarkup(
      createElement(RoleRouting, {
        routing: empty,
        active: "svg_gen",
        onActive: () => {},
        onChange: () => {},
        onOpenProvider: () => {},
      }),
    );
    expect(emptyMarkup).toContain("generate SVGs");
    expect(emptyMarkup).not.toContain("generate images");
  });
});
