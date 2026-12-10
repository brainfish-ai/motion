# PROVENANCE — Pip Nano Banana 3 asset pack

- Model: `google/gemini-nano-banana-3` (Nano Banana 3) via Vercel AI Gateway (`/v1/chat/completions`, modalities [image,text], image_config {aspect_ratio,image_size}). Client: `tools/nbgw.py` equivalent at /workspace/pyramid3d-nb/nbgw.py (credential read from file by the client; never stored here).
- Date: 2026-12-09 (Australia/Sydney, ~23:07-23:20 AEDT).
- Generations: 34 successful images (no failed retries needed). Upstream inference cost logged by the gateway: ~US$1.5 total (34 images) (~US$0.04-0.05 per image; gateway bills it as BYOK so gateway-credit cost shows 0).
- IMPORTANT resolution note: `image_size` 2K/4K is NOT honoured by the gateway for this model. Images come back ~1K native (1024x1024 for 1:1, 1344x756 for 16:9, 1408x704 / 1408x704-ish for wide). Image-edit style calls with a reference return at the reference's size (so references were upscaled to 1344x756 for v2). 21:9 was not honoured for the garden panorama (returned 16:9); a 21:9 crop is supplied. No AI upscaling was applied; nothing here is true 4K.
- All imagery original IP; no text/logos/watermarks observed in any kept image. Characters were art-directed from the user's own current Pip cards (refs/cards.png crops) as composition/colour references only.
- Seamless textures: model asked for seamless tiling. Processing (`tools/proc.py`): centre-crop to 1024², remove low-frequency lighting gradient (gaussian sigma 160 reflect, then sigma 110 wrap after tiling), overlap-feather periodic crop (40-160 px band depending on texture; path_stone and roof_dome were already seamless and kept raw) and resample to 1024; normals derived from albedo luminance (OpenGL +Y), roughness from local contrast, AO from cavity (functions from /workspace/pyramid3d-nb/process.py). Normal/roughness/AO are DERIVED, not model-generated: treat as starting points. 512 tier = Lanczos downscale. 2x2 tile previews in preview/.
- Cards (leaf canopy, flowers): generated as sprite sheets on flat magenta (#FF00FF), chroma-keyed with edge colour bleed to remove magenta fringe, cropped per cell (`tools/proc2.py`).
- Star glow sprite / sparkle frames generated on pure black; alpha = max(R,G,B), colour un-premultiplied (use additive or premultiplied-style blending). star_body.png = soft threshold of the star body (no halo).
- sky_dome_equirect_2k.jpg: model returned a 2:1 sky+meadow image (1408x704); resampled to 2048x1024, vertically shifted so the horizon sits on the equator (bottom rows reflect-padded -> mirrored meadow at the nadir), horizontal wrap feathered.

## Prompts (every generation)

### concept/hi_01_hero
- aspect 16:9, requested size 4K, refs: ['refs/pip_hi.jpg']
- outcome: rejected v1 (eyes read as black ovals/creepy, bald head); superseded by v2

> Art-direction key frame for a premium stylized 3D animated short, final-render quality: Pip: a toy-like little boy, round soft clay-doll head, big warm dark eyes with tiny catchlights, rosy cheeks, small friendly smile, teal chunky knit beanie with a pom-pom, orange chunky knit sweater, blue cotton trousers, little yellow rubber shoes. Original character design, not resembling any existing film or game character. He stands on a round soft cream clay pedestal, one hand raised in a friendly wave, facing camera, full body, composition like the reference image but dramatically more polished. Behind him a large soft circular backdrop disc in dusty sky-blue against a warm peach-to-cream studio gradient. Soft global illumination, gentle subsurface glow on skin, visible woolen fuzz and stitch detail on knit, creamy depth of field, tasteful rich palette, hand-crafted claymation-meets-feature-film feel. No text, no letters, no logos, no watermark, no UI. 

### concept/hi_02_threequarter
- aspect 16:9, requested size 4K, refs: ['refs/pip_hi.jpg']
- outcome: rejected v1 (returned 715x400 low-res, bald head); superseded by v2

> Art-direction key frame, premium stylized 3D animated feature quality: Pip: a toy-like little boy, round soft clay-doll head, big warm dark eyes with tiny catchlights, rosy cheeks, small friendly smile, teal chunky knit beanie with a pom-pom, orange chunky knit sweater, blue cotton trousers, little yellow rubber shoes. Original character design, not resembling any existing film or game character. Three-quarter view, waving, on a round clay pedestal, in a cosy dusk-rose and mint colourway studio with a soft circular backdrop disc, warm key light, cool rim light, soft shadows on the floor, macro-level detail: individual yarn plies in the knit, soft peach fuzz, glossy rubber shoes with clearcoat, tiny stitched seams on the trousers. Shallow depth of field. No text, no letters, no logos, no watermark, no UI. 

### concept/hi_03_closeup
- aspect 16:9, requested size 4K, refs: ['refs/pip_hi.jpg']
- outcome: rejected v1 (returned portrait 864x1152, not 16:9); superseded by v2

> Art-direction close-up, premium stylized 3D animated feature quality, chest-up portrait of Pip: a toy-like little boy, round soft clay-doll head, big warm dark eyes with tiny catchlights, rosy cheeks, small friendly smile, teal chunky knit beanie with a pom-pom, orange chunky knit sweater, blue cotton trousers, little yellow rubber shoes. Original character design, not resembling any existing film or game character. waving hello, looking warmly at camera, soft studio backdrop in peach and blue, beautiful soft rim light, delicate fuzz on the knit sweater and beanie, tactile materials, shallow depth of field. No text, no letters, no logos, no watermark, no UI. 

### concept/star_01_hero
- aspect 16:9, requested size 4K, refs: ['refs/pip_star.jpg']
- outcome: superseded by v2 (v1 came back 713x400 because the low-res reference fixed the output size; v2 used an upscaled reference -> 1344x756)

> Art-direction key frame for a premium stylized 3D animated storybook short at final-render quality: Pip the little fox: orange fur with cream chest, muzzle and tail tip, dark brown ear tips and paws, big expressive dark eyes, small blue canvas backpack with straps, soft fluffy fur. Original character design, not resembling any existing film or game character. Pip stands in a school garden on a golden afternoon, delighted, beside a small fallen glowing golden star resting in the grass that lights his fur from below with warm light. Same composition as the reference: a big rounded tree at left with chunky trunk, white picket fence, flower-dotted meadow, a cream stucco school building at right with a round clock above an arched wooden door and a blue dome roof, stone path. Painterly storybook sky with soft clouds, volumetric sunbeams, soft global illumination, rich tasteful palette, shallow depth of field, tactile materials (fur, stucco, painted wood, leaves). No text, no letters, no logos, no watermark, no UI. 

### concept/star_02_wide
- aspect 16:9, requested size 4K, refs: ['refs/pip_star.jpg']
- outcome: USED -> concept/pip_star_02_wide.jpg

> Art-direction establishing wide shot for a premium stylized 3D animated storybook short: a charming school garden at golden hour, a small cream stucco schoolhouse with a round clock and blue dome roof, picket fence, rounded storybook trees with layered leaf canopies, winding flagstone path, wildflowers and grass, bunting flags, painted sky with soft clouds and distant rolling hills; in the middle distance a tiny orange fox with a blue backpack looks at a small glowing golden star that has fallen in the grass, with a soft sparkling light trail in the sky above. Soft global illumination, warm rim light, layered atmospheric depth, premium animated-film quality. No text, no letters, no logos, no watermark, no UI. 

### concept/star_03_closeup
- aspect 16:9, requested size 4K, refs: ['refs/pip_star.jpg']
- outcome: USED -> concept/pip_star_03_closeup.jpg

> Art-direction close-up for a premium stylized 3D animated storybook short: Pip the little fox: orange fur with cream chest, muzzle and tail tip, dark brown ear tips and paws, big expressive dark eyes, small blue canvas backpack with straps, soft fluffy fur. Original character design, not resembling any existing film or game character. Pip kneels in the grass and gently cradles a small glowing golden star in both paws, wonder on his face, star light illuminating his fur and chin, tiny sparkles floating, blurred golden-hour garden with warm bokeh behind. Visible individual fur strands, soft subsurface glow in ears, shallow depth of field, final-render quality. No text, no letters, no logos, no watermark, no UI. 

### tex/raw_knit_orange
- aspect 1:1, requested size 1K, refs: none
- outcome: USED (processed into the pack)

> Chunky hand-knitted wool in warm saturated orange (like a cosy sweater), large stockinette V-shaped stitches, thick plied yarn with soft fuzzy halo, gentle fibre detail, slight natural colour variation. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

### tex/raw_knit_teal
- aspect 1:1, requested size 1K, refs: none
- outcome: USED (processed into the pack)

> Chunky ribbed knit beanie fabric in soft teal, vertical 2x2 rib knit, thick plied wool yarn with soft fuzzy halo, gentle colour variation. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

### tex/raw_denim_blue
- aspect 1:1, requested size 1K, refs: none
- outcome: USED (processed into the pack)

> Soft cotton twill / washed denim in medium cornflower-navy blue, fine diagonal twill weave, subtle fibre slubs, tiny stitched feel, gentle colour variation. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

### tex/raw_shoe_yellow
- aspect 1:1, requested size 1K, refs: none
- outcome: USED (processed into the pack)

> Glossy-satin rubber-leather in sunny mustard-yellow, fine pebbled grain, smooth soft surface, subtle micro-pores, gentle colour variation. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

### tex/raw_fur_orange
- aspect 1:1, requested size 1K, refs: none
- outcome: USED (processed into the pack)

> Soft short plush fox fur in warm orange with fine darker and lighter strands combed in one direction (downward), dense, velvety, individual hair strands visible. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

### tex/raw_fur_cream
- aspect 1:1, requested size 1K, refs: none
- outcome: USED (processed into the pack)

> Soft short plush fur in warm cream-white with fine ivory and pale-peach strands combed in one direction (downward), dense, velvety, individual hair strands visible. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

### tex/raw_canvas_backpack
- aspect 1:1, requested size 1K, refs: none
- outcome: USED (processed into the pack)

> Sturdy woven cotton canvas in dusty denim-blue, visible plain weave threads, subtle fibre slubs, gentle wear, soft matte. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

### tex/raw_grass_ground
- aspect 1:1, requested size 1K, refs: none
- outcome: USED (processed into the pack)

> Stylized storybook meadow grass seen from above, dense short blades in layered fresh yellow-green and deeper green, painterly, soft and lush, a few tiny clover leaves, golden-afternoon warmth, no flowers. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

### tex/raw_path_stone
- aspect 1:1, requested size 1K, refs: none
- outcome: USED (processed into the pack)

> Stylized flagstone path: irregular pale warm-grey rounded stones with thin moss-and-soil grout lines, soft chiseled edges, tiny moss specks, painterly, top-down tile that continues seamlessly. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

### tex/raw_wood_fence
- aspect 1:1, requested size 1K, refs: none
- outcome: USED (processed into the pack)

> Painted white wooden picket-fence boards, vertical planks with soft visible grain, slightly chipped creamy-white paint, hint of warm wood beneath at the edges, painterly. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

### tex/raw_stucco_cream
- aspect 1:1, requested size 1K, refs: none
- outcome: USED (processed into the pack)

> Warm cream hand-troweled stucco plaster wall, soft subtle trowel undulations, fine sandy grain, tiny hairline imperfections, gentle colour variation between ivory and pale butter. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

### tex/raw_roof_dome
- aspect 1:1, requested size 1K, refs: none
- outcome: USED (processed into the pack)

> Glazed ceramic roof tiles in soft sky-blue / periwinkle laid in overlapping scale pattern, glossy glaze with slightly uneven hand-made colour variation, thin lighter edges on each tile. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

### tex/raw_tree_bark
- aspect 1:1, requested size 1K, refs: none
- outcome: USED (processed into the pack)

> Stylized storybook tree bark in warm milk-chocolate brown with soft rounded vertical ridges and gentle grooves, a few subtle lighter lichen speckles, painterly. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

### tex/raw_pedestal_clay
- aspect 1:1, requested size 1K, refs: none
- outcome: USED (processed into the pack)

> Soft matte clay / smooth plastic in warm cream-white, very subtle fingerprint dimples and micro-surface variation, almost uniform, gentle colour variation. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

### tex/raw_leaf_canopy_sheet
- aspect 1:1, requested size 2K, refs: none
- outcome: USED (processed into the pack)

> A sprite sheet of exactly four separate stylized storybook foliage canopy clumps arranged in a 2x2 grid, each clump a lush rounded cluster of overlapping painterly leaves in layered fresh greens with warm yellow-green highlights on top and deeper blue-green shadow underneath, soft rounded leaf shapes, each clump fully inside its own cell with generous margins, on a perfectly flat solid pure magenta (#FF00FF) background, no shadows on the background, no text. 

### tex/raw_flower_sheet
- aspect 1:1, requested size 2K, refs: none
- outcome: USED (processed into the pack)

> A sprite sheet of exactly eight small stylized storybook wildflower clusters in a 4x2 grid (four columns, two rows): white daisies, yellow buttercups, periwinkle-blue bellflowers, soft orange poppies, red tulips, cream clover, lavender-purple asters, yellow dandelions; each a tiny cluster with stems and green leaves, painterly, soft rounded forms, each fully inside its own cell with generous margins, on a perfectly flat solid pure magenta (#FF00FF) background, no pink or magenta flowers, no shadows on the background, no text. 

### backdrops/raw_garden_pano
- aspect 21:9, requested size 4K, refs: none
- outcome: USED (processed into the pack)

> Wide painterly storybook sky and distant landscape panorama for a golden afternoon: soft layered cumulus clouds lit gold and peach, pale-blue to warm-cream gradient sky, gently rolling hills in soft layered blue-green atmospheric perspective, a few distant rounded trees and a tiny distant village silhouette, light sun haze near the horizon, premium animated-feature matte-painting quality, no foreground, no characters, no text, no watermark.

### backdrops/raw_sky_dome
- aspect 16:9, requested size 4K, refs: none
- outcome: USED (processed into the pack)

> Stylized painterly sky dome panorama as seen from a meadow at golden hour, full 360-degree wrap look: soft gradient from deep warm blue at the top through pale aqua to peach and gold near the horizon, soft stylized clouds, a low warm sun glow, a thin band of distant hazy hills along the horizon line; horizon at the vertical centre of the image, left and right edges continue seamlessly, no characters, no text.

### backdrops/raw_studio_peach_blue
- aspect 16:9, requested size 2K, refs: none
- outcome: USED (processed into the pack)

> Empty minimal soft studio backdrop for a character showcase: soft peach-to-cream gradient wall with a large soft circular dusty sky-blue disc in the centre, warm and gentle, subtle floor-wall curve, very soft diffuse lighting, gentle film-grain-free smooth gradients, premium animated-feature look, completely empty, no objects, no characters, no text.

### backdrops/raw_studio_mint_rose
- aspect 16:9, requested size 2K, refs: none
- outcome: USED (processed into the pack)

> Empty minimal soft studio backdrop for a character showcase: soft dusk-rose to cream gradient with a large soft circular pale-mint disc in the centre, subtle floor-wall curve, very soft diffuse lighting, gentle film-grain-free smooth gradients, premium animated-feature look, completely empty, no objects, no characters, no text.

### backdrops/raw_studio_butter_lilac
- aspect 16:9, requested size 2K, refs: none
- outcome: USED (processed into the pack)

> Empty minimal soft studio backdrop for a character showcase: soft butter-yellow to cream gradient with a large soft circular lilac disc in the centre, subtle floor-wall curve, very soft diffuse lighting, gentle film-grain-free smooth gradients, premium animated-feature look, completely empty, no objects, no characters, no text.

### star/raw_star_sprite
- aspect 1:1, requested size 2K, refs: none
- outcome: USED (processed into the pack)

> A single small cute rounded five-pointed golden star with soft puffy chubby points, glowing warmly from within like a lantern, luminous cream-yellow core fading to saturated golden-orange edges, a soft halo glow around it, a few tiny sparkles, centred, front view, perfectly centred on a pure black (#000000) background, no text.

### star/raw_sparkle_sheet
- aspect 16:9, requested size 2K, refs: none
- outcome: USED (processed into the pack)

> A flipbook animation sprite sheet of a magical sparkle burst, exactly eight frames in a 4 columns x 2 rows grid with equal cells, each frame a different phase of a glittering golden-white sparkle effect: frame 1 tiny twinkle, growing to a bright four-point star flare with small floating glitter particles, then dispersing and fading by frame 8; soft glowing golden light, each frame fully inside its own cell, pure black (#000000) background, no text, no grid lines.

### concept/hi_01_hero_v2
- aspect 16:9, requested size 4K, refs: ['refs/pip_hi_up.jpg']
- outcome: USED -> concept/pip_hi_01_hero.jpg

> Art-direction key frame for a premium stylized 3D animated short, final-render quality: Pip: a toy-like little boy with soft clay-doll proportions (head about one third of body height), friendly eyes with white sclera, warm brown irises, two bright catchlights each and soft upper lids, small soft eyebrows, rosy cheeks, a gentle open smile, small ears, a few soft brown hair tufts at the temples under the beanie, teal chunky knit beanie with a cream pom-pom, orange chunky knit sweater with visible stitches and ribbed hem, blue cotton trousers, little yellow rubber shoes. Original character design, not resembling any existing film or game character. He stands on a round soft cream clay pedestal, one hand raised in a friendly wave, facing camera, full body, composition like the reference image (centred, large circular dusty sky-blue backdrop disc behind him, warm peach background) but dramatically more polished. Soft global illumination, gentle subsurface glow on skin, visible woolen fuzz and stitch detail on knit, creamy depth of field, tasteful rich palette, hand-crafted claymation-meets-feature-film feel. No text, no letters, no logos, no watermark, no UI. 

### concept/hi_02_threequarter_v2
- aspect 16:9, requested size 4K, refs: ['refs/pip_hi_up.jpg']
- outcome: USED -> concept/pip_hi_02_threequarter.jpg

> Art-direction key frame, premium stylized 3D animated feature quality: Pip: a toy-like little boy with soft clay-doll proportions (head about one third of body height), friendly eyes with white sclera, warm brown irises, two bright catchlights each and soft upper lids, small soft eyebrows, rosy cheeks, a gentle open smile, small ears, a few soft brown hair tufts at the temples under the beanie, teal chunky knit beanie with a cream pom-pom, orange chunky knit sweater with visible stitches and ribbed hem, blue cotton trousers, little yellow rubber shoes. Original character design, not resembling any existing film or game character. Three-quarter view, waving, full body on a round clay pedestal, in a cosy dusk-rose and mint colourway studio with a soft circular backdrop disc, warm key light, cool rim light, soft contact shadows on the pedestal, macro-level detail: individual yarn plies in the knit, soft fuzz, glossy rubber shoes with clearcoat, stitched seams on the trousers. Landscape 16:9 frame with the character in the centre third. No text, no letters, no logos, no watermark, no UI. 

### concept/hi_03_closeup_v2
- aspect 16:9, requested size 4K, refs: ['refs/pip_hi_up.jpg']
- outcome: USED -> concept/pip_hi_03_closeup.jpg

> Art-direction close-up in landscape 16:9 frame, premium stylized 3D animated feature quality, chest-up portrait of Pip: a toy-like little boy with soft clay-doll proportions (head about one third of body height), friendly eyes with white sclera, warm brown irises, two bright catchlights each and soft upper lids, small soft eyebrows, rosy cheeks, a gentle open smile, small ears, a few soft brown hair tufts at the temples under the beanie, teal chunky knit beanie with a cream pom-pom, orange chunky knit sweater with visible stitches and ribbed hem, blue cotton trousers, little yellow rubber shoes. Original character design, not resembling any existing film or game character. waving hello with one hand, looking warmly at camera, character on the left third, soft studio backdrop in peach and dusty blue on the right, beautiful soft rim light, delicate fuzz on knit, tactile materials, shallow depth of field. No text, no letters, no logos, no watermark, no UI. 

### concept/star_01_hero_v2
- aspect 16:9, requested size 4K, refs: ['refs/pip_star_up.jpg']
- outcome: USED -> concept/pip_star_01_hero.jpg

> Art-direction key frame for a premium stylized 3D animated storybook short at final-render quality: Pip the little fox: orange fur with cream chest, muzzle and tail tip, dark brown ear tips and paws, big expressive dark eyes, small blue canvas backpack with straps, soft fluffy fur. Original character design, not resembling any existing film or game character. Pip stands in a school garden on a golden afternoon, delighted, beside a small fallen glowing golden star resting in the grass that lights his fur from below with warm light. Same composition as the reference: a big rounded tree at left with chunky trunk, white picket fence, flower-dotted meadow, a cream stucco school building at right with a round clock above an arched wooden door and a blue dome roof, stone path. Painterly storybook sky with soft clouds, volumetric sunbeams, soft global illumination, rich tasteful palette, shallow depth of field, tactile materials (fur, stucco, painted wood, leaves). No text, no letters, no logos, no watermark, no UI. 

### tex/raw_canvas_backpack_v2
- aspect 1:1, requested size 1K, refs: none
- outcome: USED as canvas_backpack (v1 was greyish with a checker artefact; kept in raw/ only)

> Sturdy woven cotton canvas in rich saturated denim-blue with a tiny visible herringbone-free plain weave, thick visible threads, a couple of subtle stitched seam-free fibre slubs, soft matte, noticeable gentle colour variation and a slightly lighter dusty tone on thread crossings. Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. 

## Notes
- Per-texture 2x2 tile previews were merged into `tile_check_2x2.jpg` (individual files kept in the working folder /workspace/pip-nb3/preview, excluded from the tarball for size). Raw model outputs are in /workspace/pip-nb3/raw (excluded from tarball).
