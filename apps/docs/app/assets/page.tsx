import type { Metadata } from "next"
import { AssetBrowser, type AssetCategory, type AssetEntry } from "@/components/asset-browser"
import index from "@/data/asset-index.json"
import { openGraphFor, twitterFor } from "@/lib/og"

const description = `Search all ${index.count} assets in the Motion SDK library: props, buildings, plants, characters, skies, effects and photoreal materials. Copy an id and place it in a scene at real-world scale.`

export const metadata: Metadata = {
  title: "Asset Library",
  description,
  alternates: { canonical: "/assets" },
  openGraph: openGraphFor({ url: "/assets", title: "Asset Library · Motion SDK", description }),
  twitter: twitterFor({ title: "Asset Library · Motion SDK", description }),
}

export default function AssetsPage() {
  const categories = index.categories as AssetCategory[]
  return <main id="main-content" className="home assets-page">
    <section className="assets-hero" aria-labelledby="assets-title">
      <p className="prompts-kicker">Asset library <span aria-hidden="true">/</span> {index.count} assets <span aria-hidden="true">/</span> {categories.length} categories</p>
      <h1 id="assets-title">Find an asset. Place it by id.</h1>
      <p className="assets-intro">
        Every model, character, sky, effect and material a scene can use by name, at real-world size and standing on the ground.
        Open one for its exact id and a snippet to paste. The same search runs in the CLI as <code>motion-sdk assets search</code>;
        the <a href="/docs/features/assets">asset library guide</a> covers placement, tints and licences.
      </p>
    </section>
    <AssetBrowser assets={index.assets as AssetEntry[]} categories={categories} />
  </main>
}
