# name: (aspect, size, prompt, refs)
STYLE_TEX=("Stylized hand-crafted storybook / premium animated-feature material swatch, tactile and painterly but physically believable. "
 "Seamless tileable texture, orthographic straight-on top-down view filling the entire frame edge to edge, perfectly even soft diffuse lighting, "
 "no baked shadows, no strong highlights, no perspective, no vignette, no border, no objects, no text, no logos, no watermark. ")
HI_CHAR=("Pip: a toy-like little boy, round soft clay-doll head, big warm dark eyes with tiny catchlights, rosy cheeks, small friendly smile, teal chunky knit beanie with a pom-pom, "
 "orange chunky knit sweater, blue cotton trousers, little yellow rubber shoes. Original character design, not resembling any existing film or game character. ")
FOX_CHAR=("Pip the little fox: orange fur with cream chest, muzzle and tail tip, dark brown ear tips and paws, big expressive dark eyes, small blue canvas backpack with straps, soft fluffy fur. "
 "Original character design, not resembling any existing film or game character. ")
NOTXT="No text, no letters, no logos, no watermark, no UI. "
J={}
# ---------------- concepts ----------------
J['concept/hi_01_hero']=('16:9','4K',
 "Art-direction key frame for a premium stylized 3D animated short, final-render quality: "+HI_CHAR+
 "He stands on a round soft cream clay pedestal, one hand raised in a friendly wave, facing camera, full body, composition like the reference image but dramatically more polished. "
 "Behind him a large soft circular backdrop disc in dusty sky-blue against a warm peach-to-cream studio gradient. Soft global illumination, gentle subsurface glow on skin, visible woolen fuzz and stitch detail on knit, "
 "creamy depth of field, tasteful rich palette, hand-crafted claymation-meets-feature-film feel. "+NOTXT,['refs/pip_hi.jpg'])
J['concept/hi_02_threequarter']=('16:9','4K',
 "Art-direction key frame, premium stylized 3D animated feature quality: "+HI_CHAR+
 "Three-quarter view, waving, on a round clay pedestal, in a cosy dusk-rose and mint colourway studio with a soft circular backdrop disc, warm key light, cool rim light, soft shadows on the floor, "
 "macro-level detail: individual yarn plies in the knit, soft peach fuzz, glossy rubber shoes with clearcoat, tiny stitched seams on the trousers. Shallow depth of field. "+NOTXT,['refs/pip_hi.jpg'])
J['concept/hi_03_closeup']=('16:9','4K',
 "Art-direction close-up, premium stylized 3D animated feature quality, chest-up portrait of "+HI_CHAR+
 "waving hello, looking warmly at camera, soft studio backdrop in peach and blue, beautiful soft rim light, delicate fuzz on the knit sweater and beanie, tactile materials, shallow depth of field. "+NOTXT,['refs/pip_hi.jpg'])
J['concept/star_01_hero']=('16:9','4K',
 "Art-direction key frame for a premium stylized 3D animated storybook short at final-render quality: "+FOX_CHAR+
 "Pip stands in a school garden on a golden afternoon, delighted, beside a small fallen glowing golden star resting in the grass that lights his fur from below with warm light. "
 "Same composition as the reference: a big rounded tree at left with chunky trunk, white picket fence, flower-dotted meadow, a cream stucco school building at right with a round clock above an arched wooden door and a blue dome roof, stone path. "
 "Painterly storybook sky with soft clouds, volumetric sunbeams, soft global illumination, rich tasteful palette, shallow depth of field, tactile materials (fur, stucco, painted wood, leaves). "+NOTXT,['refs/pip_star.jpg'])
J['concept/star_02_wide']=('16:9','4K',
 "Art-direction establishing wide shot for a premium stylized 3D animated storybook short: a charming school garden at golden hour, a small cream stucco schoolhouse with a round clock and blue dome roof, picket fence, "
 "rounded storybook trees with layered leaf canopies, winding flagstone path, wildflowers and grass, bunting flags, painted sky with soft clouds and distant rolling hills; in the middle distance a tiny orange fox with a blue backpack looks at a small glowing golden star that has fallen in the grass, "
 "with a soft sparkling light trail in the sky above. Soft global illumination, warm rim light, layered atmospheric depth, premium animated-film quality. "+NOTXT,['refs/pip_star.jpg'])
J['concept/star_03_closeup']=('16:9','4K',
 "Art-direction close-up for a premium stylized 3D animated storybook short: "+FOX_CHAR+
 "Pip kneels in the grass and gently cradles a small glowing golden star in both paws, wonder on his face, star light illuminating his fur and chin, tiny sparkles floating, blurred golden-hour garden with warm bokeh behind. "
 "Visible individual fur strands, soft subsurface glow in ears, shallow depth of field, final-render quality. "+NOTXT,['refs/pip_star.jpg'])
# ---------------- textures (1:1, 1K) ----------------
T={
'knit_orange':"Chunky hand-knitted wool in warm saturated orange (like a cosy sweater), large stockinette V-shaped stitches, thick plied yarn with soft fuzzy halo, gentle fibre detail, slight natural colour variation.",
'knit_teal':"Chunky ribbed knit beanie fabric in soft teal, vertical 2x2 rib knit, thick plied wool yarn with soft fuzzy halo, gentle colour variation.",
'denim_blue':"Soft cotton twill / washed denim in medium cornflower-navy blue, fine diagonal twill weave, subtle fibre slubs, tiny stitched feel, gentle colour variation.",
'shoe_yellow':"Glossy-satin rubber-leather in sunny mustard-yellow, fine pebbled grain, smooth soft surface, subtle micro-pores, gentle colour variation.",
'fur_orange':"Soft short plush fox fur in warm orange with fine darker and lighter strands combed in one direction (downward), dense, velvety, individual hair strands visible.",
'fur_cream':"Soft short plush fur in warm cream-white with fine ivory and pale-peach strands combed in one direction (downward), dense, velvety, individual hair strands visible.",
'canvas_backpack':"Sturdy woven cotton canvas in dusty denim-blue, visible plain weave threads, subtle fibre slubs, gentle wear, soft matte.",
'grass_ground':"Stylized storybook meadow grass seen from above, dense short blades in layered fresh yellow-green and deeper green, painterly, soft and lush, a few tiny clover leaves, golden-afternoon warmth, no flowers.",
'path_stone':"Stylized flagstone path: irregular pale warm-grey rounded stones with thin moss-and-soil grout lines, soft chiseled edges, tiny moss specks, painterly, top-down tile that continues seamlessly.",
'wood_fence':"Painted white wooden picket-fence boards, vertical planks with soft visible grain, slightly chipped creamy-white paint, hint of warm wood beneath at the edges, painterly.",
'stucco_cream':"Warm cream hand-troweled stucco plaster wall, soft subtle trowel undulations, fine sandy grain, tiny hairline imperfections, gentle colour variation between ivory and pale butter.",
'roof_dome':"Glazed ceramic roof tiles in soft sky-blue / periwinkle laid in overlapping scale pattern, glossy glaze with slightly uneven hand-made colour variation, thin lighter edges on each tile.",
'tree_bark':"Stylized storybook tree bark in warm milk-chocolate brown with soft rounded vertical ridges and gentle grooves, a few subtle lighter lichen speckles, painterly.",
'pedestal_clay':"Soft matte clay / smooth plastic in warm cream-white, very subtle fingerprint dimples and micro-surface variation, almost uniform, gentle colour variation.",
}
for k,v in T.items(): J['tex/raw_'+k]=('1:1','1K',v+" "+STYLE_TEX,[])
J['tex/raw_leaf_canopy_sheet']=('1:1','2K',
 "A sprite sheet of exactly four separate stylized storybook foliage canopy clumps arranged in a 2x2 grid, each clump a lush rounded cluster of overlapping painterly leaves in layered fresh greens with warm yellow-green highlights on top and deeper blue-green shadow underneath, soft rounded leaf shapes, "
 "each clump fully inside its own cell with generous margins, on a perfectly flat solid pure magenta (#FF00FF) background, no shadows on the background, no text. ",[])
J['tex/raw_flower_sheet']=('1:1','2K',
 "A sprite sheet of exactly eight small stylized storybook wildflower clusters in a 4x2 grid (four columns, two rows): white daisies, yellow buttercups, periwinkle-blue bellflowers, soft orange poppies, red tulips, cream clover, lavender-purple asters, yellow dandelions; each a tiny cluster with stems and green leaves, painterly, soft rounded forms, "
 "each fully inside its own cell with generous margins, on a perfectly flat solid pure magenta (#FF00FF) background, no pink or magenta flowers, no shadows on the background, no text. ",[])
# ---------------- backdrops ----------------
J['backdrops/raw_garden_pano']=('21:9','4K',
 "Wide painterly storybook sky and distant landscape panorama for a golden afternoon: soft layered cumulus clouds lit gold and peach, pale-blue to warm-cream gradient sky, gently rolling hills in soft layered blue-green atmospheric perspective, a few distant rounded trees and a tiny distant village silhouette, light sun haze near the horizon, "
 "premium animated-feature matte-painting quality, no foreground, no characters, no text, no watermark.",[])
J['backdrops/raw_sky_dome']=('16:9','4K',
 "Stylized painterly sky dome panorama as seen from a meadow at golden hour, full 360-degree wrap look: soft gradient from deep warm blue at the top through pale aqua to peach and gold near the horizon, soft stylized clouds, a low warm sun glow, a thin band of distant hazy hills along the horizon line; horizon at the vertical centre of the image, "
 "left and right edges continue seamlessly, no characters, no text.",[])
for n,d in {'studio_peach_blue':"soft peach-to-cream gradient wall with a large soft circular dusty sky-blue disc in the centre, warm and gentle, subtle floor-wall curve",
 'studio_mint_rose':"soft dusk-rose to cream gradient with a large soft circular pale-mint disc in the centre, subtle floor-wall curve",
 'studio_butter_lilac':"soft butter-yellow to cream gradient with a large soft circular lilac disc in the centre, subtle floor-wall curve"}.items():
    J['backdrops/raw_'+n]=('16:9','2K',"Empty minimal soft studio backdrop for a character showcase: "+d+", very soft diffuse lighting, gentle film-grain-free smooth gradients, premium animated-feature look, completely empty, no objects, no characters, no text.",[])
# ---------------- star ----------------
J['star/raw_star_sprite']=('1:1','2K',
 "A single small cute rounded five-pointed golden star with soft puffy chubby points, glowing warmly from within like a lantern, luminous cream-yellow core fading to saturated golden-orange edges, a soft halo glow around it, a few tiny sparkles, centred, "
 "front view, perfectly centred on a pure black (#000000) background, no text.",[])
J['star/raw_sparkle_sheet']=('16:9','2K',
 "A flipbook animation sprite sheet of a magical sparkle burst, exactly eight frames in a 4 columns x 2 rows grid with equal cells, each frame a different phase of a glittering golden-white sparkle effect: frame 1 tiny twinkle, growing to a bright four-point star flare with small floating glitter particles, then dispersing and fading by frame 8; "
 "soft glowing golden light, each frame fully inside its own cell, pure black (#000000) background, no text, no grid lines.",[])
# ---------- v2 regenerations (refs upscaled to 1344x756 so output keeps resolution; friendlier Pip face) ----------
HI2=("Pip: a toy-like little boy with soft clay-doll proportions (head about one third of body height), friendly eyes with white sclera, warm brown irises, two bright catchlights each and soft upper lids, small soft eyebrows, rosy cheeks, "
 "a gentle open smile, small ears, a few soft brown hair tufts at the temples under the beanie, teal chunky knit beanie with a cream pom-pom, orange chunky knit sweater with visible stitches and ribbed hem, blue cotton trousers, little yellow rubber shoes. "
 "Original character design, not resembling any existing film or game character. ")
J['concept/hi_01_hero_v2']=('16:9','4K',"Art-direction key frame for a premium stylized 3D animated short, final-render quality: "+HI2+
 "He stands on a round soft cream clay pedestal, one hand raised in a friendly wave, facing camera, full body, composition like the reference image (centred, large circular dusty sky-blue backdrop disc behind him, warm peach background) but dramatically more polished. "
 "Soft global illumination, gentle subsurface glow on skin, visible woolen fuzz and stitch detail on knit, creamy depth of field, tasteful rich palette, hand-crafted claymation-meets-feature-film feel. "+NOTXT,['refs/pip_hi_up.jpg'])
J['concept/hi_02_threequarter_v2']=('16:9','4K',"Art-direction key frame, premium stylized 3D animated feature quality: "+HI2+
 "Three-quarter view, waving, full body on a round clay pedestal, in a cosy dusk-rose and mint colourway studio with a soft circular backdrop disc, warm key light, cool rim light, soft contact shadows on the pedestal, "
 "macro-level detail: individual yarn plies in the knit, soft fuzz, glossy rubber shoes with clearcoat, stitched seams on the trousers. Landscape 16:9 frame with the character in the centre third. "+NOTXT,['refs/pip_hi_up.jpg'])
J['concept/hi_03_closeup_v2']=('16:9','4K',"Art-direction close-up in landscape 16:9 frame, premium stylized 3D animated feature quality, chest-up portrait of "+HI2+
 "waving hello with one hand, looking warmly at camera, character on the left third, soft studio backdrop in peach and dusty blue on the right, beautiful soft rim light, delicate fuzz on knit, tactile materials, shallow depth of field. "+NOTXT,['refs/pip_hi_up.jpg'])
J['concept/star_01_hero_v2']=('16:9','4K',J['concept/star_01_hero'][2],['refs/pip_star_up.jpg'])
J['tex/raw_canvas_backpack_v2']=('1:1','1K',"Sturdy woven cotton canvas in rich saturated denim-blue with a tiny visible herringbone-free plain weave, thick visible threads, a couple of subtle stitched seam-free fibre slubs, soft matte, noticeable gentle colour variation and a slightly lighter dusty tone on thread crossings. "+STYLE_TEX,[])
