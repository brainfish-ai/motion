# Releasing and deploying

Production (motionsdk.dev and the `/mcp` server) is deployed only from a published GitHub release.

## Who and how
- Only repository admins and maintainers can create `v*` tags or releases (ruleset `protect-release-tags`). Tags can't be moved or deleted once created.
- Publish a release from the Releases page (new tag `vX.Y.Z` on a commit that is already on `main`). That runs:
  - **Deploy Website (Vercel)**: builds the site without secrets, then deploys to production from the `production` environment. It refuses a commit that isn't on `main`.
  - **Release Packages to npm**: publishes `@motion-sdk/scene` and `@motion-sdk/core` (tag push).
- To redeploy an existing release, run the **Deploy Website (Vercel)** workflow manually and choose the `v*` tag under "Use workflow from". Branches are rejected.
- Pull requests only build the site. They never deploy and never see the Vercel secrets.

## Settings this relies on
- Environment `production`: deployment tags `v*` only, no branches; `VERCEL_TOKEN`, `VERCEL_ORG_ID` and `VERCEL_PROJECT_ID` are secrets of this environment (not repository secrets).
- Ruleset `protect-release-tags` on `refs/tags/v*`: creation, update and deletion restricted; admins and maintainers can bypass.
- Add required reviewers to `production` when the plan allows it.

The version-bump option of the npm release workflow pushes to `main` and a tag with the workflow token, which these rules block on purpose. Bump the version in a pull request, merge it, then publish the release.
