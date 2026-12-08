// Entry for the website analytics bundle. scripts/prepare.mjs bundles it with
// esbuild into lib/posthog.bundle.mjs (git-ignored): posthog-js ships these as
// prebuilt files that Turbopack can't tree-shake, and esbuild cuts the lazy
// chunk to about half. Only autocapture and route-change pageviews are kept;
// no session replay, surveys, flags or toolbar.
export { default as posthog } from "posthog-js/dist/module.slim.no-external"
import { AnalyticsExtensions } from "posthog-js/dist/extension-bundles"

export const autocapture = AnalyticsExtensions.autocapture
export const historyAutocapture = AnalyticsExtensions.historyAutocapture
