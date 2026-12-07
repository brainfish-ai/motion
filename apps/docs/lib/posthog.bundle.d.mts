// Types for lib/posthog.bundle.mjs, generated from lib/posthog-entry.mjs.
import type { PostHog } from "posthog-js/dist/module.slim.no-external"
import type { AnalyticsExtensions } from "posthog-js/dist/extension-bundles"

export declare const posthog: PostHog
export declare const autocapture: typeof AnalyticsExtensions.autocapture
export declare const historyAutocapture: typeof AnalyticsExtensions.historyAutocapture
