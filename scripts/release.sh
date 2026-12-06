#!/usr/bin/env bash
set -euo pipefail

# Usage:
#   npm run release -- [patch|minor|major|<explicit-version>|none] [--no-publish] [--no-push]
#
# Examples:
#   npm run release -- patch                # bumps 0.1.0 -> 0.1.1, builds wasm, tests, commits, tags v0.1.1, pushes to origin (triggers release.yml)
#   npm run release -- 0.2.0 --no-publish   # sets version 0.2.0 across @motion-sdk/scene & @motion-sdk/core, builds, tests, commits, tags, pushes
#   npm run release -- none --no-push       # builds wasm and runs tests for the current version without committing or pushing

BUMP="${1:-patch}"
NO_PUBLISH=false
NO_PUSH=false

for arg in "$@"; do
  case "$arg" in
    --no-publish) NO_PUBLISH=true ;;
    --no-push) NO_PUSH=true ;;
  esac
done

NEW_VERSION=$(node -e '
const fs = require("fs");
const bump = process.argv[1];
const scenePkg = JSON.parse(fs.readFileSync("packages/scene/package.json", "utf8"));
const current = scenePkg.version;
let next = bump;
if (["patch", "minor", "major"].includes(bump)) {
  const [maj, min, pat] = current.split(".").map((n) => parseInt(n, 10));
  if (bump === "major") next = `${maj + 1}.0.0`;
  if (bump === "minor") next = `${maj}.${min + 1}.0`;
  if (bump === "patch") next = `${maj}.${min}.${pat + 1}`;
} else if (bump === "none" || bump.startsWith("--")) {
  next = current;
} else if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(bump)) {
  console.error(`Invalid version or bump type: ${bump}`);
  process.exit(1);
}

const files = [
  "packages/scene/package.json",
  "packages/core/package.json",
];

for (const file of files) {
  const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
  pkg.version = next;
  for (const depField of ["dependencies", "devDependencies", "optionalDependencies"]) {
    if (!pkg[depField]) continue;
    if (pkg[depField]["@motion-sdk/scene"]) {
      pkg[depField]["@motion-sdk/scene"] = `^${next}`;
    }
  }
  fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + "\n");
}

process.stdout.write(next);
' "$BUMP")

echo "→ Prepared release v${NEW_VERSION}"

RELEASE_PATHS=(
  package-lock.json
  packages/scene/package.json
  packages/core/package.json
)

# Keep package-lock.json in sync with the bumped workspace versions so npm
# continues to link @motion-sdk/* locally. Without this, `npm ci` / packed
# installs look for the new version on the registry (ETARGET) before publish.
if ! git diff --quiet -- packages/scene/package.json packages/core/package.json; then
  echo "→ Refreshing package-lock.json so @motion-sdk/* stay workspace-linked"
  npm install --package-lock-only --ignore-scripts --no-audit --no-fund
  node -e '
    const lock = JSON.parse(require("fs").readFileSync("package-lock.json", "utf8"));
    const names = ["@motion-sdk/scene", "@motion-sdk/core"];
    const missing = names.filter((name) => !lock.packages?.[`node_modules/${name}`]?.link);
    if (missing.length) {
      console.error("package-lock.json must workspace-link:", missing.join(", "));
      process.exit(1);
    }
    console.log("→ Workspace links:", names.join(", "));
  '
fi

echo "→ Building wasm bundles..."
scripts/build-wasm.sh

echo "→ Running typecheck and package tests..."
npm run typecheck
npm run test:scene
npm run test:validate -w @motion-sdk/core
npm run test:xr -w @motion-sdk/core
npm run test:controls -w @motion-sdk/core
npm run test:gaze -w @motion-sdk/core

if ! git diff --quiet -- "${RELEASE_PATHS[@]}"; then
  git add "${RELEASE_PATHS[@]}"
  git commit -m "chore(release): v${NEW_VERSION}"
fi

if ! git rev-parse "v${NEW_VERSION}" >/dev/null 2>&1; then
  git tag -a "v${NEW_VERSION}" -m "Release v${NEW_VERSION}"
fi

if [ "$NO_PUBLISH" = false ]; then
  set -a
  [ -f .env ] && source .env
  [ -f .env.local ] && source .env.local
  set +a
  TOKEN="${NPM_TOKEN:-${NPM_PUBLISH_TOKEN:-${NODE_AUTH_TOKEN:-}}}"
  if [ -n "$TOKEN" ]; then
    echo "→ Publishing v${NEW_VERSION} to npm using local token..."
    TMP_NPMRC=$(mktemp)
    trap 'rm -f "$TMP_NPMRC"' EXIT
    printf "//registry.npmjs.org/:_authToken=%s\n" "$TOKEN" > "$TMP_NPMRC"

    npm publish --workspace=packages/scene --access public --userconfig "$TMP_NPMRC" --cache /tmp/npm-cache || true
    for i in $(seq 1 24); do
      if [ "$(npm view "@motion-sdk/scene@${NEW_VERSION}" version --cache /tmp/npm-cache 2>/dev/null || true)" = "$NEW_VERSION" ]; then
        break
      fi
      sleep 3
    done
    npm publish --workspace=packages/core --access public --userconfig "$TMP_NPMRC" --cache /tmp/npm-cache || true
  else
    echo "→ No local NPM_TOKEN found; pushing tag v${NEW_VERSION} will trigger GitHub Actions release.yml (OIDC)"
  fi
fi

if [ "$NO_PUSH" = false ]; then
  echo "→ Pushing main and tag v${NEW_VERSION} to origin..."
  git push origin HEAD:main
  git push origin "v${NEW_VERSION}"
fi

echo "✓ Release v${NEW_VERSION} complete!"
