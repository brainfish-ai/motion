// Social preview images (1200x630) for pages without their own. They are made
// by scripts/og-site.mjs into public/og/. Next replaces a parent's `openGraph`
// and `twitter` objects when a page sets its own, so pages that set either
// spread these in to keep the image.
export const OG_SIZE = { width: 1200, height: 630 } as const
export const DEFAULT_OG = { url: "/og/default.jpg", ...OG_SIZE, alt: "Motion SDK: a library of motion for agents. A live 3D scene rendered by the engine." }

type Image = { url: string; width: number; height: number; alt: string }

/** `openGraph` for a page: the default site image unless one is given. */
export function openGraphFor(fields: { url?: string; title?: string; description?: string; type?: "website" | "article"; images?: Image[] }) {
  return { siteName: "Motion SDK", type: "website" as const, images: [DEFAULT_OG], ...fields }
}

/** `twitter` for a page: a large image card with the site's handle. */
export function twitterFor(fields: { title?: string; description?: string; images?: Image[] }) {
  return { card: "summary_large_image" as const, site: "@usemotionsdk", ...fields, images: (fields.images ?? [DEFAULT_OG]).map((i) => i.url) }
}
