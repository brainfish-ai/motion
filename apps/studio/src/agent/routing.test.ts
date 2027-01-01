import { describe, expect, it } from "vitest";
import {
  applyPreset,
  chain,
  defaultRouting,
  fastLabel,
  modelName,
  PRESETS,
  price,
  providerOf,
  restore,
  turnEstimate,
  validate,
} from "./routing";

describe("routing", () => {
  it("has valid defaults with both Gemini vision models", () => {
    const routing = defaultRouting();
    expect(validate(routing)).toBeNull();
    expect(providerOf(routing, "google")!.models).toEqual(
      expect.arrayContaining(["gemini-3.8-flash", "gemini-helium"]),
    );
    expect(modelName(routing.roles.planner.model)).toBe("Opus 5.6");
    expect(fastLabel(routing)).toBe("0.5B Local");
    expect(turnEstimate(routing).toFixed(2)).toBe("0.04");
  });

  it("treats local models as free and unknown ones as expensive", () => {
    const routing = defaultRouting();
    expect(price(routing, { provider: "ollama", model: "anything" })).toEqual([0, 0]);
    expect(price(routing, { provider: "xai", model: "unlisted" })).toEqual([4, 20]);
  });

  it("rejects plain-text remote endpoints and credentials in URLs", () => {
    const routing = defaultRouting();
    routing.providers[1].base_url = "http://example.com/v1";
    expect(validate(routing)).toContain("must use https");
    routing.providers[1].base_url = "https://user:pass@example.com/v1";
    expect(validate(routing)).toContain("credentials");
  });

  it("restores saved roles and falls back on malformed input", () => {
    const saved = applyPreset(defaultRouting(), PRESETS[1]);
    expect(restore(saved).roles.planner.model).toBe("qwen3.8:27b");
    expect(restore({ providers: "nope" }).roles.planner.model).toBe("claude-opus-5-6");
    expect(restore(null).active_preset).toBe("balanced_hybrid");
  });

  const versionThree = () => {
    const old = defaultRouting();
    old.version = 3;
    old.models_without_temperature = [];
    providerOf(old, "vercel_gateway")!.models = ["google/gemini-nano-banana-3"];
    old.roles.planner.fallback = [{ provider: "anthropic", model: "claude-sonnet-5-6" }];
    old.roles.vision_reviewer.fallback = [];
    old.roles.planner.max_tokens = 8192;
    old.roles.planner.turn_budget_usd = 0.5;
    old.budgets.turn_cap_usd = 0.5;
    delete old.roles.planner.max_tokens_floor;
    return old;
  };

  it("adds gateway chat to a version 3 routing whose fallbacks were untouched", () => {
    const next = restore(versionThree());
    expect(next.version).toBe(defaultRouting().version);
    expect(next.budgets).toEqual(defaultRouting().budgets);
    expect(next.roles.planner.fallback).toEqual(defaultRouting().roles.planner.fallback);
    expect(chain(next, "planner").map((r) => r.provider)).toEqual(
      expect.arrayContaining(["vercel_gateway", "openrouter"]),
    );
    expect(providerOf(next, "vercel_gateway")!.models).toContain("anthropic/claude-opus-5.6");
    expect(next.models_without_temperature).toContain("anthropic/claude-opus-5.6");
  });

  it("keeps a cleared fallback and a local choice when migrating", () => {
    const old = versionThree();
    old.roles.planner.fallback = [];
    old.roles.vision_reviewer = { ...old.roles.vision_reviewer, provider: "ollama", model: "gemma4:12b" };
    const next = restore(old);
    expect(next.roles.planner.fallback).toEqual([]);
    expect(next.roles.vision_reviewer.fallback).toEqual([]);
  });

  it("raises a version 4 planner only while it has the shipped output cap", () => {
    const old = defaultRouting();
    old.version = 4;
    old.budgets.turn_cap_usd = 0.5;
    old.roles.planner.turn_budget_usd = 0.5;
    old.roles.planner.max_tokens = 8192;
    delete old.roles.planner.max_tokens_floor;
    delete (old as Partial<typeof old>).image_aspect_ratios;

    const raised = restore(JSON.parse(JSON.stringify(old)));
    expect(raised.roles.planner).toEqual(defaultRouting().roles.planner);
    expect(raised.roles.planner.max_tokens).toBe(32000);
    expect(raised.image_aspect_ratios).toEqual(defaultRouting().image_aspect_ratios);

    old.roles.planner.max_tokens = 4000;
    const chosen = restore(old);
    expect(chosen.roles.planner.max_tokens).toBe(4000);
    expect(chosen.roles.planner.max_tokens_floor).toBeUndefined();
  });

  it("raises a turn budget only while it is the shipped one", () => {
    const migrated = (planner: number, cap: number) => {
      const old = defaultRouting();
      old.version = 5;
      old.roles.planner.turn_budget_usd = planner;
      old.budgets.turn_cap_usd = cap;
      const next = restore(old);
      return [next.roles.planner.turn_budget_usd, next.budgets.turn_cap_usd];
    };
    expect(migrated(0.5, 0.5)).toEqual([1.5, 1.5]);
    expect(migrated(0.2, 0.5)).toEqual([0.2, 1.5]);
    expect(migrated(0.5, 0)).toEqual([1.5, 0]);
    expect(migrated(3, 2)).toEqual([3, 2]);
  });

  it("adds harness options to a version 6 routing without replacing choices", () => {
    const old = defaultRouting();
    old.version = 6;
    delete (old as Partial<typeof old>).harness;
    delete old.roles.planner.max_tokens_on_length;
    old.roles.fast_coder.max_tokens = 2000;
    delete old.roles.fast_coder.max_tokens_on_length;
    delete providerOf(old, "vercel_gateway")!.effort_style;
    providerOf(old, "openrouter")!.prompt_cache = "message";
    const next = restore(old);
    expect(next.version).toBe(defaultRouting().version);
    expect(next.harness).toEqual(defaultRouting().harness);
    expect(next.roles.planner.max_tokens_on_length).toBe(64000);
    expect(next.roles.fast_coder.max_tokens_on_length).toBeUndefined();
    expect(providerOf(next, "vercel_gateway")!.effort_style).toBe("reasoning_object");
    expect(providerOf(next, "openrouter")!.prompt_cache).toBe("message");
  });

  it("keeps harness values that were set and fills the rest", () => {
    const saved = { ...defaultRouting(), harness: { history_turns: 3, retry: { max_retries: 1 } } };
    const { harness } = restore(saved);
    expect(harness.history_turns).toBe(3);
    expect(harness.retry).toEqual({ ...defaultRouting().harness.retry, max_retries: 1 });
    expect(harness.loop_guard).toEqual(defaultRouting().harness.loop_guard);
  });

  it("rejects harness limits that cannot work", () => {
    const broken = (change: (r: ReturnType<typeof defaultRouting>) => void) => {
      const routing = defaultRouting();
      change(routing);
      return validate(routing);
    };
    expect(broken((r) => (r.harness.compaction_ratio = 1.5))).toContain("compaction_ratio");
    expect(broken((r) => (r.harness.token_ratio_range = [2, 3]))).toContain("token_ratio_range");
    expect(broken((r) => (r.harness.notes.path = "../notes.md"))).toContain("project folder");
    expect(broken((r) => (r.harness.loop_guard.window = 2))).toContain("loop guard");
    expect(broken((r) => (r.roles.planner.history_turns = 0))).toContain("history turns");
  });

  it("keeps shipped-only sections out of the saved routing", () => {
    expect(Object.keys(defaultRouting())).not.toEqual(expect.arrayContaining(["presets"]));
    expect(Object.keys(defaultRouting())).not.toContain("superseded_turn_cap_usd");
    expect(PRESETS.map((p) => p.id)).toEqual(["balanced_hybrid", "local_first", "frontier"]);
  });

  it("overlays partial asset limits and validates them", () => {
    const saved = { ...defaultRouting(), assets: { max_per_turn: 24, vectorize: { default_colors: 12 } } };
    const { assets } = restore(saved);
    expect(assets.max_per_turn).toBe(24);
    expect(assets.max_batch_size).toBe(defaultRouting().assets.max_batch_size);
    expect(assets.vectorize.default_colors).toBe(12);
    expect(assets.vectorize.max_colors_limit).toBe(defaultRouting().assets.vectorize.max_colors_limit);

    const bad = defaultRouting();
    bad.assets.max_per_turn = 0;
    expect(validate(bad)).toContain("assets.max_per_turn");

    const badVec = defaultRouting();
    badVec.assets.vectorize.default_curve_precision = 2.0;
    expect(validate(badVec)).toContain("default_curve_precision");

    const badSvg = defaultRouting();
    badSvg.assets.svg_gen.max_output_bytes = 100;
    expect(validate(badSvg)).toContain("assets.svg_gen.max_output_bytes");
  });

  it("ships svg_gen on vercel_gateway and migrates v8 configs", () => {
    const routing = defaultRouting();
    expect(routing.roles.svg_gen.provider).toBe("vercel_gateway");
    expect(routing.roles.svg_gen.model).toBe("quiverai/arrow-2.5");
    expect(routing.roles.svg_gen.fallback).toEqual([
      { provider: "vercel_gateway", model: "quiverai/arrow-2.5-telos" },
    ]);
    expect(routing.pricing["quiverai/arrow-2.5"]).toEqual([4, 20]);
    expect(routing.pricing["quiverai/arrow-2.5-telos"]).toEqual([6, 30]);
    expect(routing.model_labels["quiverai/arrow-2.5"]).toBe("Arrow 2.5");
    expect(routing.model_labels["quiverai/arrow-2.5-telos"]).toBe("Arrow 2.5 Telos");

    const old = structuredClone(routing);
    old.version = 8;
    delete (old.roles as Partial<typeof old.roles>).svg_gen;
    const vercel = old.providers.find((p) => p.id === "vercel_gateway")!;
    vercel.models = vercel.models.filter((m) => !m.startsWith("quiverai/"));
    delete vercel.role_models?.svg_gen;
    const migrated = restore(old);
    expect(migrated.version).toBe(routing.version);
    expect(migrated.roles.svg_gen.model).toBe("quiverai/arrow-2.5");
    expect(migrated.roles.svg_gen.fallback[0].model).toBe("quiverai/arrow-2.5-telos");
  });

  it("adds skill and review caps to v9 configs without replacing the user's choices", () => {
    const shipped = defaultRouting();
    expect(shipped.version).toBe(11);
    const old = structuredClone(shipped);
    old.version = 9;
    delete (old as Partial<typeof old>).skills;
    const preview = old.render_preview as Partial<typeof old.render_preview>;
    delete preview.max_review_chars;
    delete preview.review_frames;
    delete preview.max_sheet_frames;
    delete preview.inspect_min_frames;
    delete preview.inspect_min_spread;
    delete preview.min_text_percent;
    old.render_preview.max_per_turn = 1;
    old.assets.svg_gen.max_prompt_chars = 1234;
    old.roles.svg_gen.model = "my/own-svg-model";

    const migrated = restore(old);
    expect(migrated.version).toBe(11);
    expect(migrated.skills).toEqual(shipped.skills);
    expect(migrated.render_preview.review_frames).toBe(shipped.render_preview.review_frames);
    expect(migrated.render_preview.inspect_min_spread).toBe(shipped.render_preview.inspect_min_spread);
    expect(migrated.render_preview.max_per_turn).toBe(1);
    expect(migrated.assets.svg_gen.max_prompt_chars).toBe(1234);
    expect(migrated.roles.svg_gen.model).toBe("my/own-svg-model");

    const custom = { ...old, version: 10, skills: { max_loaded_per_turn: 2 } };
    expect(restore(custom).skills).toEqual({ ...shipped.skills, max_loaded_per_turn: 2 });
    expect(validate({ ...shipped, skills: { ...shipped.skills, max_skill_bytes: 0 } })).toMatch(/skills cap/);
  });

  const arrow = ["quiverai/arrow-2.5", "quiverai/arrow-2.5-telos"];
  const savedWithoutTemperature = (version: number, models: string[]) => ({
    ...defaultRouting(),
    version,
    models_without_temperature: models,
  });

  it.each([4, 5, 6, 7, 8, 9, 10])("adds the shipped temperature exclusions once to a version %i routing", (version) => {
    const own = ["my/custom", arrow[0], "claude-opus-5-6"];
    const shipped = defaultRouting().models_without_temperature;

    const migrated = restore(savedWithoutTemperature(version, own));

    expect(migrated.version).toBe(11);
    expect(migrated.models_without_temperature).toEqual([...own, ...shipped.filter((m) => !own.includes(m))]);
    expect(migrated.models_without_temperature).toEqual(expect.arrayContaining(arrow));
  });

  it("keeps an edited temperature list on a version 11 routing", () => {
    const restored = restore(savedWithoutTemperature(11, ["my/custom", arrow[0]]));
    expect(restored.version).toBe(11);
    expect(restored.models_without_temperature).toEqual(["my/custom", arrow[0]]);
  });
});
