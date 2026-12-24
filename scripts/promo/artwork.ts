// Original vector artwork library for Motion Studio promo film.
// Every mark is constructed from scratch with clean editorial geometry.

export const SVG_MONOMARK_FILLED = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <circle id="outer_disc" cx="120" cy="120" r="98" fill="#ebe6db" stroke="#17181c" stroke-width="5"/>
  <rect id="diamond" x="58" y="58" width="124" height="124" rx="14" transform="rotate(45 120 120)" fill="#fbf9f4" stroke="#17181c" stroke-width="4"/>
  <polygon id="left_wing" points="64,160 64,84 120,136 120,160 92,134 92,160" fill="#17181c"/>
  <polygon id="right_wing" points="176,160 176,84 120,136 120,160 148,134 148,160" fill="#1d5cff"/>
  <circle id="apex_dot" cx="120" cy="84" r="11" fill="#1d5cff"/>
</svg>`;

export const SVG_MOUNTAIN_BADGE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <rect id="card_base" x="18" y="18" width="204" height="204" rx="34" fill="#fbf9f4" stroke="#17181c" stroke-width="4"/>
  <rect id="sky_band" x="34" y="34" width="172" height="144" rx="20" fill="#dce4f7"/>
  <circle id="sun" cx="158" cy="82" r="24" fill="#1d5cff"/>
  <path id="back_range" d="M36 174 L92 104 L128 144 L162 114 L204 174 Z" fill="#c7bfb0"/>
  <path id="front_peak" d="M46 178 L112 78 L178 178 Z" fill="#17181c"/>
  <path id="snow_cap" d="M112 78 L131 107 L119 101 L112 111 L104 101 L93 107 Z" fill="#fbf9f4"/>
  <rect id="horizon_bar" x="34" y="174" width="172" height="9" rx="4.5" fill="#1d5cff"/>
  <path id="contour_1" d="M50 197 H190" stroke="#17181c" stroke-width="4" stroke-linecap="round"/>
  <path id="contour_2" d="M74 209 H166" stroke="#b5ab98" stroke-width="4" stroke-linecap="round"/>
</svg>`;

export const SVG_BOTANICAL_LEAF = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <circle id="stamp_ring" cx="120" cy="120" r="98" fill="#fbf9f4" stroke="#17181c" stroke-width="4"/>
  <circle id="stamp_inner" cx="120" cy="120" r="82" fill="none" stroke="#d1c9b8" stroke-width="2.5"/>
  <path id="leaf_left" d="M120 44 C78 68 62 116 86 158 C98 176 112 184 120 186 Z" fill="#17181c"/>
  <path id="leaf_right" d="M120 44 C162 68 178 116 154 158 C142 176 128 184 120 186 Z" fill="#1d5cff"/>
  <path id="stem" d="M120 62 V202 M120 100 L94 82 M120 100 L146 82 M120 132 L88 112 M120 132 L152 112 M120 162 L98 148 M120 162 L142 148" stroke="#fbf9f4" stroke-width="4" stroke-linecap="round"/>
  <path id="stem_foot" d="M120 186 V206" stroke="#17181c" stroke-width="5" stroke-linecap="round"/>
</svg>`;

export const SVG_ISO_CUBE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <rect id="iso_frame" x="18" y="18" width="204" height="204" rx="34" fill="#fbf9f4" stroke="#17181c" stroke-width="4"/>
  <polygon id="face_top" points="120,50 184,88 120,126 56,88" fill="#dbe5ff" stroke="#17181c" stroke-width="3.5" stroke-linejoin="round"/>
  <polygon id="face_left" points="56,88 120,126 120,192 56,154" fill="#17181c" stroke="#17181c" stroke-width="3.5" stroke-linejoin="round"/>
  <polygon id="face_right" points="120,126 184,88 184,154 120,192" fill="#1d5cff" stroke="#17181c" stroke-width="3.5" stroke-linejoin="round"/>
  <polygon id="inner_top" points="120,76 152,95 120,114 88,95" fill="#fbf9f4"/>
  <polygon id="inner_left" points="88,125 104,135 104,162 88,152" fill="#ebe6db"/>
  <polygon id="inner_right" points="136,135 152,125 152,152 136,162" fill="#1039a8"/>
  <path id="axes" d="M120 30 V50 M38 166 L56 154 M202 166 L184 154" stroke="#1d5cff" stroke-width="4" stroke-linecap="round"/>
</svg>`;

export const SVG_ACOUSTIC_WAVE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <circle id="wave_ring" cx="120" cy="120" r="98" fill="#fbf9f4" stroke="#17181c" stroke-width="4"/>
  <circle id="wave_sub" cx="120" cy="120" r="76" fill="none" stroke="#d1c9b8" stroke-width="2.5"/>
  <line id="axis" x1="42" y1="120" x2="198" y2="120" stroke="#b5ab98" stroke-width="2.5" stroke-linecap="round"/>
  <rect id="b1" x="56" y="102" width="12" height="36" rx="6" fill="#17181c"/>
  <rect id="b2" x="78" y="80" width="12" height="80" rx="6" fill="#17181c"/>
  <rect id="b3" x="100" y="60" width="12" height="120" rx="6" fill="#1d5cff"/>
  <rect id="b4" x="122" y="74" width="12" height="92" rx="6" fill="#1d5cff"/>
  <rect id="b5" x="144" y="90" width="12" height="60" rx="6" fill="#17181c"/>
  <rect id="b6" x="166" y="106" width="12" height="28" rx="6" fill="#17181c"/>
  <circle id="pulse_dot" cx="106" cy="44" r="6" fill="#1d5cff"/>
</svg>`;

export const SVG_PRISM_CARD = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <rect id="plate" x="18" y="18" width="204" height="204" rx="28" fill="#f4f1ea"/>
  <circle id="halo" cx="120" cy="120" r="72" fill="none" stroke="#d1c9b8" stroke-width="2.5"/>
  <polygon id="facet_main" points="120,44 186,162 120,184" fill="#1d5cff"/>
  <polygon id="facet_dark" points="120,44 54,162 120,184" fill="#17181c"/>
  <polygon id="facet_inner" points="120,86 152,148 120,158" fill="#fbf9f4"/>
  <line id="ridge" x1="120" y1="44" x2="120" y2="184" stroke="#fbf9f4" stroke-width="3"/>
  <circle id="node_top" cx="120" cy="44" r="8" fill="#1d5cff" stroke="#fbf9f4" stroke-width="2.5"/>
</svg>`;

export const SVG_CURSOR = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">
  <polygon id="ptr" points="8,6 8,40 17,31 24,44 30,41 23,28 36,28" fill="#17181c" stroke="#fbf9f4" stroke-width="3" stroke-linejoin="round"/>
</svg>`;

// Original modernist architectural observatory in wireframe and split-layer color variants.
// Keeping each clipped SVG <= 11 elements guarantees clean WebGL clip masking in 0.8.0.
export const SVG_PAVILION_WIRE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">
  <rect x="20" y="20" width="600" height="320" rx="18" fill="#fbf9f4" stroke="#2e323b" stroke-width="2.2"/>
  <path d="M60 286 H580 M90 304 H550 M320 36 V324 M40 180 H600 M100 144 H168" stroke="#c5c0b5" stroke-width="1.3"/>
  <circle cx="468" cy="108" r="52" fill="none" stroke="#2e323b" stroke-width="2"/>
  <circle cx="468" cy="108" r="34" fill="none" stroke="#9aa0ab" stroke-width="1.4"/>
  <path d="M126 286 L216 146 L306 286 Z M336 286 L418 168 L528 286 Z" fill="none" stroke="#2e323b" stroke-width="2"/>
  <rect x="190" y="186" width="260" height="100" rx="6" fill="none" stroke="#2e323b" stroke-width="2"/>
  <path d="M236 186 A84 84 0 0 1 404 186 Z M266 186 A54 54 0 0 1 374 186" fill="none" stroke="#2e323b" stroke-width="2"/>
  <path d="M286 286 V230 A34 34 0 0 1 354 230 V286 Z" fill="none" stroke="#2e323b" stroke-width="2"/>
  <rect x="212" y="210" width="46" height="46" rx="4" fill="none" stroke="#2e323b" stroke-width="1.8"/>
  <rect x="382" y="210" width="46" height="46" rx="4" fill="none" stroke="#2e323b" stroke-width="1.8"/>
  <rect x="150" y="246" width="340" height="40" rx="4" fill="none" stroke="#2e323b" stroke-width="1.8"/>
  <path d="M320 68 V102 M160 120 Q235 80 310 120" fill="none" stroke="#2e323b" stroke-width="1.8"/>
  <circle cx="320" cy="62" r="8" fill="none" stroke="#2e323b" stroke-width="2"/>
</svg>`;

export const SVG_PAVILION_COLOR_BACK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">
  <rect x="20" y="20" width="600" height="320" rx="18" fill="#ebe6db" stroke="#17181c" stroke-width="2.5"/>
  <rect x="22" y="22" width="596" height="264" rx="16" fill="#dce4f7"/>
  <circle cx="468" cy="108" r="52" fill="#1d5cff"/>
  <circle cx="468" cy="108" r="34" fill="#4f7eff"/>
  <path d="M100 144 H168 M160 120 Q235 80 310 120" fill="none" stroke="#fbf9f4" stroke-width="7" stroke-linecap="round"/>
  <path d="M126 286 L216 146 L306 286 Z" fill="#c7bfb0"/>
  <path d="M336 286 L418 168 L528 286 Z" fill="#b4aa98"/>
  <rect x="22" y="286" width="596" height="52" rx="8" fill="#17181c"/>
  <rect x="90" y="299" width="460" height="6" rx="3" fill="#2e323b"/>
</svg>`;

export const SVG_PAVILION_COLOR_FRONT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">
  <path d="M236 186 A84 84 0 0 1 404 186 Z" fill="#1d5cff" stroke="#17181c" stroke-width="3"/>
  <path d="M266 186 A54 54 0 0 1 374 186 Z" fill="#1039a8"/>
  <path d="M320 68 V102" stroke="#17181c" stroke-width="4" stroke-linecap="round"/>
  <circle cx="320" cy="62" r="9" fill="#1d5cff" stroke="#17181c" stroke-width="3"/>
  <path d="M196 186 H444 Q450 186 450 192 V246 H486 Q490 246 490 250 V286 H150 V250 Q150 246 154 246 H190 V192 Q190 186 196 186 Z" fill="#fbf9f4" stroke="#17181c" stroke-width="3" stroke-linejoin="round"/>
  <path d="M286 286 V230 A34 34 0 0 1 354 230 V286 Z" fill="#17181c"/>
  <path d="M216 210 H254 Q258 210 258 214 V252 Q258 256 254 256 H216 Q212 256 212 252 V214 Q212 210 216 210 Z M386 210 H424 Q428 210 428 214 V252 Q428 256 424 256 H386 Q382 256 382 252 V214 Q382 210 386 210 Z" fill="#1d5cff" stroke="#17181c" stroke-width="2.5"/>
  <rect x="128" y="276" width="384" height="12" rx="4" fill="#1d5cff"/>
</svg>`;

function circlePath(cx: number, cy: number, r: number, segments = 256): string {
  const parts: string[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const x = (cx + Math.cos(a) * r).toFixed(3);
    const y = (cy + Math.sin(a) * r).toFixed(3);
    parts.push(`${i === 0 ? "M" : "L"}${x} ${y}`);
  }
  return parts.join("") + "Z";
}

function buildPrecisionDialSvg(): string {
  const majorSegs: string[] = [];
  const minorSegs: string[] = [];
  for (let i = 0; i < 60; i++) {
    const a = (i * 6 * Math.PI) / 180;
    const isMajor = i % 5 === 0;
    const r1 = isMajor ? 142 : 150;
    const r2 = 160;
    const seg = `M${(200 + Math.cos(a) * r1).toFixed(2)} ${(200 + Math.sin(a) * r1).toFixed(2)}L${(200 + Math.cos(a) * r2).toFixed(2)} ${(200 + Math.sin(a) * r2).toFixed(2)}`;
    if (isMajor) majorSegs.push(seg);
    else minorSegs.push(seg);
  }
  const innerMajor: string[] = [];
  const innerMinor: string[] = [];
  for (let i = 0; i < 24; i++) {
    const a = (i * 15 * Math.PI) / 180;
    const isMajor = i % 6 === 0;
    const r1 = isMajor ? 54 : 58;
    const r2 = 64;
    const seg = `M${(200 + Math.cos(a) * r1).toFixed(2)} ${(200 + Math.sin(a) * r1).toFixed(2)}L${(200 + Math.cos(a) * r2).toFixed(2)} ${(200 + Math.sin(a) * r2).toFixed(2)}`;
    if (isMajor) innerMajor.push(seg);
    else innerMinor.push(seg);
  }
  // Explicit high-segment polygons avoid the SVG curve tessellator's coarse chord tolerance at 800% zoom.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">
    <path d="${circlePath(200, 200, 184, 256)}" fill="#fbf9f4" stroke="#17181c" stroke-width="3"/>
    <path d="${circlePath(200, 200, 168, 256)}" fill="none" stroke="#d1c9b8" stroke-width="1.5"/>
    <path d="${minorSegs.join("")}" stroke="#8b8f99" stroke-width="1.1" stroke-linecap="round"/>
    <path d="${majorSegs.join("")}" stroke="#17181c" stroke-width="2.4" stroke-linecap="round"/>
    <path d="${circlePath(200, 200, 128, 256)}" fill="#ebe6db" stroke="#17181c" stroke-width="2"/>
    <path d="${circlePath(200, 200, 106, 256)}" fill="#fbf9f4" stroke="#1d5cff" stroke-width="1.8"/>
    <rect x="136" y="136" width="128" height="128" rx="16" transform="rotate(45 200 200)" fill="none" stroke="#17181c" stroke-width="1.6"/>
    <path d="${circlePath(200, 200, 76, 256)}" fill="none" stroke="#17181c" stroke-width="1.4"/>
    <path d="${innerMinor.join("")}" stroke="#b5ab98" stroke-width="0.7" stroke-linecap="round"/>
    <path d="${innerMajor.join("")}" stroke="#1d5cff" stroke-width="1.4" stroke-linecap="round"/>
    <path d="${circlePath(200, 200, 46, 256)}" fill="#17181c"/>
    <path d="${circlePath(200, 200, 35, 256)}" fill="#fbf9f4"/>
    <polygon points="200,174 218,208 200,199 182,208" fill="#1d5cff"/>
    <polygon points="200,184 208,201 200,197 192,201" fill="#fbf9f4"/>
    <path d="${circlePath(200, 174, 2.1, 64)}" fill="#17181c"/>
    <path d="M200 8 V28 M200 372 V392 M8 200 H28 M372 200 H392" stroke="#1d5cff" stroke-width="2"/>
  </svg>`;
}

export const SVG_PRECISION_DIAL = buildPrecisionDialSvg();

// Original 15-tile emblem collection for the final pull-out grid.
function tileWrap(inner: string, dark = false): string {
  const bg = dark ? "#17181c" : "#fbf9f4";
  const bd = dark ? "#17181c" : "#d1c9b8";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect x="4" y="4" width="112" height="112" rx="22" fill="${bg}" stroke="${bd}" stroke-width="3"/>${inner}</svg>`;
}

export const GRID_EMBLEMS: string[] = [
  tileWrap(`<circle cx="60" cy="60" r="30" fill="#1d5cff"/><polygon points="60,36 82,76 38,76" fill="#fbf9f4"/>`),
  tileWrap(`<path d="M26 82 L54 38 L72 64 L84 48 L96 82 Z" fill="#17181c"/><circle cx="80" cy="36" r="10" fill="#1d5cff"/>`),
  tileWrap(`<path d="M60 26 C38 42 36 74 60 94 C84 74 82 42 60 26 Z" fill="#1d5cff"/><line x1="60" y1="38" x2="60" y2="96" stroke="#fbf9f4" stroke-width="4" stroke-linecap="round"/>`, true),
  tileWrap(`<polygon points="60,26 90,44 60,62 30,44" fill="#dbe5ff" stroke="#17181c" stroke-width="3"/><polygon points="30,44 60,62 60,94 30,76" fill="#17181c"/><polygon points="60,62 90,44 90,76 60,94" fill="#1d5cff"/>`),
  tileWrap(`<rect x="30" y="50" width="9" height="20" rx="4.5" fill="#17181c"/><rect x="46" y="34" width="9" height="52" rx="4.5" fill="#1d5cff"/><rect x="62" y="42" width="9" height="36" rx="4.5" fill="#17181c"/><rect x="78" y="52" width="9" height="16" rx="4.5" fill="#1d5cff"/>`),
  tileWrap(`<circle cx="60" cy="60" r="32" fill="none" stroke="#fbf9f4" stroke-width="6"/><circle cx="60" cy="60" r="12" fill="#1d5cff"/>`, true),
  tileWrap(`<rect x="30" y="30" width="26" height="26" rx="6" fill="#17181c"/><rect x="64" y="30" width="26" height="26" rx="13" fill="#1d5cff"/><rect x="30" y="64" width="26" height="26" rx="13" fill="#d1c9b8"/><rect x="64" y="64" width="26" height="26" rx="6" fill="#17181c"/>`),
  tileWrap(`<polygon points="60,28 88,88 60,72 32,88" fill="#1d5cff"/><polygon points="60,28 60,72 32,88" fill="#17181c"/>`),
  tileWrap(`<circle cx="60" cy="60" r="30" fill="#ebe6db" stroke="#17181c" stroke-width="3"/><line x1="30" y1="60" x2="90" y2="60" stroke="#17181c" stroke-width="4"/><line x1="60" y1="30" x2="60" y2="90" stroke="#1d5cff" stroke-width="4"/><circle cx="60" cy="60" r="9" fill="#1d5cff"/>`),
  tileWrap(`<path d="M30 82 Q60 20 90 82" fill="none" stroke="#1d5cff" stroke-width="7" stroke-linecap="round"/><circle cx="30" cy="82" r="7" fill="#17181c"/><circle cx="90" cy="82" r="7" fill="#17181c"/><circle cx="60" cy="36" r="6" fill="#1d5cff"/>`),
  tileWrap(`<polygon points="30,86 30,36 60,64 90,36 90,86 76,86 76,64 60,80 44,64 44,86" fill="#fbf9f4"/><circle cx="60" cy="34" r="7" fill="#1d5cff"/>`, true),
  tileWrap(`<path d="M32 76 A28 28 0 0 1 88 76 Z" fill="#1d5cff"/><rect x="28" y="76" width="64" height="10" rx="5" fill="#17181c"/><circle cx="60" cy="36" r="6" fill="#17181c"/>`),
  tileWrap(`<circle cx="60" cy="60" r="34" fill="none" stroke="#17181c" stroke-width="4"/><circle cx="60" cy="60" r="22" fill="none" stroke="#1d5cff" stroke-width="4"/><circle cx="60" cy="60" r="9" fill="#17181c"/>`),
  tileWrap(`<rect x="28" y="34" width="64" height="14" rx="7" fill="#17181c"/><rect x="28" y="54" width="52" height="14" rx="7" fill="#1d5cff"/><rect x="28" y="74" width="38" height="14" rx="7" fill="#d1c9b8"/>`),
  tileWrap(`<ellipse cx="60" cy="60" rx="34" ry="15" transform="rotate(-30 60 60)" fill="none" stroke="#1d5cff" stroke-width="4"/><ellipse cx="60" cy="60" rx="34" ry="15" transform="rotate(30 60 60)" fill="none" stroke="#17181c" stroke-width="4"/><circle cx="60" cy="60" r="8" fill="#1d5cff"/>`),
];

export const SVG_STUDIO_MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160">
  <rect x="8" y="8" width="144" height="144" rx="34" fill="#17181c"/>
  <polygon points="36,116 36,46 80,86 80,116 58,96 58,116" fill="#fbf9f4"/>
  <polygon points="124,116 124,46 80,86 80,116 102,96 102,116" fill="#1d5cff"/>
  <circle cx="80" cy="48" r="10" fill="#1d5cff"/>
</svg>`;
