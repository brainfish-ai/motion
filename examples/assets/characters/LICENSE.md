# Example characters

| File | Source | Author | Licence |
|---|---|---|---|
| `mannequin.glb` | Universal Animation Library (Standard), `UAL1_Standard.glb` | [Quaternius](https://quaternius.com) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `mannequin-f.glb` | Universal Animation Library 2 (Standard), `Female Mannequin/Mannequin_F.glb` | [Quaternius](https://quaternius.com) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `kenney-mini.glb`, `Textures/colormap.png` | Mini Characters 2.0, `character-female-b.glb` | [Kenney](https://kenney.nl) | [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |

Changed from the originals: animations and the second UV set removed, skin
weights stored as normalized bytes and joint indices as bytes, indices as
16-bit (`scripts/build-animation-library.mjs strip`). Meshes, skeletons,
materials and textures are otherwise unchanged. The characters move with the
shared humanoid library (`library:` clips), retargeted to each skeleton.

Rebuild with `scripts/fetch-animation-sources.sh`.
