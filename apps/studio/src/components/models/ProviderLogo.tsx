// Brand marks identify each provider and remain the trademarks of their owners.
import anthropic from "@lobehub/icons-static-svg/icons/anthropic.svg?raw";
import gemini from "@lobehub/icons-static-svg/icons/gemini.svg?raw";
import ollama from "@lobehub/icons-static-svg/icons/ollama.svg?raw";
import openai from "@lobehub/icons-static-svg/icons/openai.svg?raw";
import openrouter from "@lobehub/icons-static-svg/icons/openrouter.svg?raw";
import vercel from "@lobehub/icons-static-svg/icons/vercel.svg?raw";
import xai from "@lobehub/icons-static-svg/icons/xai.svg?raw";
// The package still ships this company's previous mark. This one is the path from
// https://featherless.ai/favicon.svg without its background tile.
import featherless from "./logos/featherless.svg?raw";
import { logoOf, type ProviderConfig } from "../../agent/routing";

// A title inside the SVG would show as a tooltip and join the text of its button.
export const MARKS: Record<string, string> = Object.fromEntries(
  Object.entries({ anthropic, featherless, gemini, ollama, openai, openrouter, vercel, xai }).map(([name, svg]) => [
    name,
    svg.replace(/<title>.*?<\/title>/, ""),
  ]),
);

export function ProviderLogo({ provider }: { provider: ProviderConfig }) {
  const name = logoOf(provider) ?? "";
  if (!Object.hasOwn(MARKS, name))
    return (
      <span className="provider-logo monogram" data-logo="monogram" aria-hidden="true">
        {(provider.short || provider.label).trim().charAt(0).toUpperCase()}
      </span>
    );
  return (
    <span className="provider-logo" data-logo={name} aria-hidden="true" dangerouslySetInnerHTML={{ __html: MARKS[name] }} />
  );
}
