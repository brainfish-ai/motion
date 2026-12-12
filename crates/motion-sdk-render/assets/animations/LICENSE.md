# Humanoid animation library

`humanoid-library.glb` holds the clips behind `"clip": "library:<name>"`.

- **Source:** Universal Animation Library and Universal Animation Library 2
  (Standard, free editions) by [Quaternius](https://quaternius.com),
  `UAL1_Standard_RM.glb` and `UAL2_Standard_RM.glb`.
- **Licence:** [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/),
  public domain dedication. Credit is not required; we give it anyway.
- **Changed from the original:** the mesh is removed and only the skeleton is
  kept; 37 clips are renamed to snake_case library names; scale channels,
  constant channels and keys within ~0.1° or 0.5 mm of their neighbours are
  dropped, and rotations are stored as normalized 16-bit integers. `wave` is
  not in the source: it is authored by `scripts/build-animation-library.mjs`
  over `idle` and is MIT OR Apache-2.0 like the rest of the repo.

Rebuild with `scripts/fetch-animation-sources.sh`, which downloads the
originals, checks their SHA-256 hashes and runs the builder.
