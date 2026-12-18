# Bharatanatyam and Kalaripayattu triptych assets

| File | Source | Licence |
|---|---|---|
| `bharatanatyam-dancer.glb` | `examples/assets/characters/mannequin-f.glb` (Quaternius, Universal Animation Library 2, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)) with costume materials assigned per triangle by `scripts/dress-dancers.mjs`: warm skin, hair, crimson Kanjeevaram silk with zari gold borders, oddiyanam belt, bangles, salangai anklets, alta-painted fingertips and soles | CC0 1.0 (mesh, skeleton) · MIT OR Apache-2.0 (costume) |
| `kalaripayattu-dancer.glb` | `examples/assets/characters/mannequin.glb` (Quaternius, Universal Animation Library 1, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)) with costume materials assigned per triangle by `scripts/dress-dancers.mjs`: oiled warm skin, hair, white kachai with ochre bands, red thread | CC0 1.0 (mesh, skeleton) · MIT OR Apache-2.0 (costume) |
| `bharatanatyam.bvh`, `kalaripayattu.bvh` | Copies of `examples/assets/mocap/`: pose-locked 19-bone BVH clips (193 frames @ 24 fps, 8.0 s) extracted from human dance video | MIT OR Apache-2.0 |

Vertices, skin weights and skeletons are byte-identical to the Quaternius
originals; only the index buffers are regrouped by costume part and the
materials replaced. No scanned, traced, generated-image or third-party
costume data is included. Rebuild and check with
`node scripts/dress-dancers.mjs [--check]`.
