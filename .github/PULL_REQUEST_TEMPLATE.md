## What and why

<!-- What does this change, and why? Link the issue: "Fixes #123". -->

## Type

- [ ] Bug fix
- [ ] Feature (discussed in an issue first)
- [ ] Docs
- [ ] Refactor, CI or chore

## Tested on

- [ ] Native (headless render or `cargo test`)
- [ ] WebGPU
- [ ] WebGL2
- [ ] Not applicable (docs or tooling only)

<!-- Screenshots or a short clip for anything visual. -->

## Checklist

- [ ] `cargo fmt --all`, `cargo clippy --workspace --all-targets -- -D warnings` and `cargo test --workspace` pass (if Rust changed)
- [ ] Spec types changed? I regenerated `schema/` and `packages/scene/src/generated.ts` and committed both
- [ ] TypeScript SDK checks pass: `npm run gen:types -- --check`, `npx tsc -p packages/scene`, `npm run test:scene`
- [ ] `npm run size` is under every cap in `size-limit.json`, and **I did not raise a cap**
- [ ] Docs updated, and `npm run check -w @motion-sdk/docs` passes (if behaviour or the public API changed)
- [ ] My commits are signed off (`git commit -s`), per the [DCO](../CONTRIBUTING.md#licence-and-sign-off-dco-no-cla)
- [ ] Any new asset (model, texture, image, font, audio) has its source and licence in a `LICENSE.md`, is original or licensed for commercial use, and anything AI-generated is labelled
