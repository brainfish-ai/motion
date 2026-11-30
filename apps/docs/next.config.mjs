import { createMDX } from "fumadocs-mdx/next"
import path from "node:path"

const withMDX = createMDX()

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  // Static export: the site is plain files, so any static host serves it.
  output: "export",
  trailingSlash: false,
  images: { unoptimized: true },
  turbopack: { root: path.resolve(import.meta.dirname, "../..") },
}

export default withMDX(config)
