import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { defaultRouting, logoOf } from "../../agent/routing";
import { MARKS, ProviderLogo } from "./ProviderLogo";

const { providers } = defaultRouting();

describe("provider logos", () => {
  it("draws a bundled mark for every shipped provider", () => {
    for (const provider of providers) {
      expect(MARKS[logoOf(provider)!], provider.id).toContain("currentColor");
      expect(renderToStaticMarkup(<ProviderLogo provider={provider} />)).not.toContain("<title>");
    }
    expect(new Set(providers.map(logoOf)).size).toBe(providers.length);
  });

  it("keeps the logo for a routing saved without one", () => {
    const { logo, ...saved } = providers.find((p) => p.id === "openrouter")!;
    expect(logoOf(saved)).toBe(logo);
  });

  it("draws a monogram for a custom endpoint", () => {
    const custom = { ...providers[0]!, id: "studio-box", short: "studio box", logo: undefined };
    const html = renderToStaticMarkup(<ProviderLogo provider={custom} />);
    expect(html).toContain('data-logo="monogram"');
    expect(html).toContain(">S</span>");
  });
});
