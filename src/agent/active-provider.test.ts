import { describe, expect, it } from "vitest";
import { assetChain } from "./assets";
import {
  PRESETS,
  ROLES,
  applyPreset,
  chain,
  defaultRouting,
  fastLabel,
  providerOf,
  restore,
  roleConfig,
  turnEstimate,
  validate,
} from "./routing";

const active = (id: string) => ({ ...defaultRouting(), active_provider: id });

describe("active provider", () => {
  it.each([
    ["vercel_gateway", ["anthropic/claude-opus-5.6", "anthropic/claude-sonnet-5.6"]],
    ["openrouter", ["anthropic/claude-opus-5.6", "anthropic/claude-sonnet-5.6"]],
    ["anthropic", ["claude-opus-5-6", "claude-sonnet-5-6"]],
  ])("routes every role through %s", (id, planner) => {
    const routing = active(id);
    expect(validate(routing)).toBeNull();
    for (const role of ROLES) {
      expect(chain(routing, role).every((t) => t.provider === id)).toBe(true);
      if (role !== "asset_gen" && role !== "svg_gen") expect(roleConfig(routing, role).tool_mode).toBe("native_json");
    }
    expect(chain(routing, "planner").map((t) => t.model)).toEqual(planner);
    expect(assetChain(routing, {}).every((t) => t.provider === id)).toBe(true);
  });

  it("leaves each role its own route when unset", () => {
    const routing = defaultRouting();
    expect(routing.active_provider).toBeNull();
    for (const role of ROLES) {
      const { provider, model, fallback } = routing.roles[role];
      expect(chain(routing, role)).toEqual([{ provider, model }, ...fallback]);
    }
  });

  it("labels and prices the routed models", () => {
    expect(fastLabel(active("openrouter"))).toBe("Sonnet 5.6 OpenRouter");
    expect(turnEstimate(active("ollama"))).toBe(0);
    expect(turnEstimate(active("vercel_gateway"), {})).toBe(0);
    expect(turnEstimate(active("vercel_gateway"), { vercel_gateway: true })).toBeGreaterThan(0);
  });

  it("adds the model map to a version 7 routing and keeps choices", () => {
    const old = defaultRouting();
    old.version = 7;
    for (const key of ["active_provider", "models_without_vision", "render_preview"]) Reflect.deleteProperty(old, key);
    for (const provider of old.providers) {
      delete provider.role_models;
      delete provider.tool_result_images;
      delete provider.show_thinking;
    }
    old.roles.planner.model = "claude-sonnet-5-6";
    const next = restore(old);
    const shipped = defaultRouting();
    expect(next.version).toBe(shipped.version);
    expect(next.active_provider).toBeNull();
    expect(next.roles.planner.model).toBe("claude-sonnet-5-6");
    expect(next.render_preview).toEqual(shipped.render_preview);
    expect(next.models_without_vision).toEqual(shipped.models_without_vision);
    for (const provider of shipped.providers) {
      expect(providerOf(next, provider.id)!.role_models).toEqual(provider.role_models);
    }
  });

  it("drops a name that no longer exists instead of the whole routing", () => {
    const saved = active("removed");
    saved.roles.planner.model = "claude-sonnet-5-6";
    expect(validate(saved)).toContain("removed");
    const next = restore(saved);
    expect(next.active_provider).toBeNull();
    expect(next.roles.planner.model).toBe("claude-sonnet-5-6");
  });

  it("is turned off by a preset, which names a model per role", () => {
    const next = applyPreset(active("openrouter"), PRESETS[0]);
    expect(next.active_provider).toBeNull();
    expect(chain(next, "planner")[0].provider).toBe("anthropic");
  });
});
