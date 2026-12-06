/**
 * The knowledge the server answers from, generated from the repository by
 * `scripts/build.mjs` into `dist/content.json`: every docs page as Markdown
 * (the same text as motionsdk.dev's `/docs/<page>.md`), the agent skills,
 * the typed examples (source and built JSON), the scene JSON Schema, and the
 * `@motion-sdk/scene` sources the typechecker resolves imports against.
 */

export interface DocPage {
  /** `features/camera`; `index` for the docs home. */
  path: string;
  /** `/docs/features/camera` on motionsdk.dev. */
  url: string;
  section: string;
  title: string;
  description: string;
  markdown: string;
}

export interface Skill {
  /** `motion-sdk-camera`. */
  name: string;
  /** `skills/motion-sdk-camera` (repo path of the folder). */
  path: string;
  description: string;
  markdown: string;
}

export interface Example {
  /** `hello-orb` (examples/ts/hello-orb.ts). */
  id: string;
  title: string;
  category: string;
  description: string;
  source: string;
  /** The built scene as JSON text, or null when it is too large to inline or failed to build. */
  json: string | null;
  /** Size of the built JSON in bytes (0 when it failed to build). */
  jsonBytes: number;
}

export interface Content {
  /** Package version the content was generated with. */
  version: string;
  /** Commit the content was generated from, when known. */
  commit: string | null;
  site: string;
  docs: DocPage[];
  skills: Skill[];
  examples: Example[];
  /** schema/scene.schema.json. */
  schema: { $defs: Record<string, unknown> } & Record<string, unknown>;
  /** Virtual files (`/vendor/scene/src/index.ts` -> text) for the typechecker and scene builds. */
  vendor: Record<string, string>;
  /** Import specifier -> virtual file (`@motion-sdk/scene/film` -> `/vendor/scene/src/film.ts`). */
  modules: Record<string, string>;
  /** TypeScript's standard library declarations (`lib.es2022.d.ts` -> text). */
  tsLib: Record<string, string>;
}

/** Site origin for links in answers. */
export const SITE = "https://motionsdk.dev";
