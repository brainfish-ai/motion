import type { CSSProperties } from "react";

// 1.5px stroke line icons from the design bundle. The strings are static and trusted.
const PATHS = {
  bot: '<path d="M12 3v2"/><rect x="4" y="6" width="16" height="12" rx="3"/><path d="M9 12h.01M15 12h.01"/><path d="M8.5 15.5c1 .8 2 1 3.5 1s2.5-.2 3.5-1"/>',
  cube: '<path d="M12 2.5L20.5 7.2v9.6L12 21.5l-8.5-4.7V7.2L12 2.5z"/><path d="M12 12l8.5-4.8M12 12v9.5M12 12L3.5 7.2"/>',
  nodes: '<rect x="3" y="4" width="6" height="5" rx="1.2"/><rect x="15" y="4" width="6" height="5" rx="1.2"/><rect x="9" y="15" width="6" height="5" rx="1.2"/><path d="M9 6.5h6M6 9v3.5a2 2 0 0 0 2 2h4M18 9v3.5a2 2 0 0 1-2 2h-4"/>',
  code: '<path d="M8.5 8L4.5 12l4 4M15.5 8l4 4-4 4M13.5 5l-3 14"/>',
  pointer: '<path d="M5.5 4l13 7-5.5 1.8L11.2 18.5 5.5 4z"/>',
  move: '<path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>',
  rotate: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>',
  scale: '<path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6"/>',
  grid4: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2.5 12h2M19.5 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  camera: '<path d="M3.5 8.5A2 2 0 0 1 5.5 6.5h2.2l1.4-2h5.8l1.4 2h2.2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-9z"/><circle cx="12" cy="13" r="3.2"/>',
  stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none"/>',
  play: '<polygon points="7,5 19,12 7,19" fill="currentColor" stroke="none"/>',
  film: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M8 5v14M16 5v14M3.5 12h17"/>',
  pause: '<rect x="6.5" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="5" width="3.5" height="14" rx="1" fill="currentColor" stroke="none"/>',
  repeat: '<path d="M17 2.5l3.5 3.5L17 9.5"/><path d="M4 11V9a3 3 0 0 1 3-3h13.5M7 21.5L3.5 18 7 14.5"/><path d="M20 13v2a3 3 0 0 1-3 3H3.5"/>',
  skipBack: '<path d="M6 5v14M18 6l-9 6 9 6V6z"/>',
  skipFwd: '<path d="M18 5v14M6 6l9 6-9 6V6z"/>',
  download: '<path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M4.5 19.5h15"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M5.5 7l1 12.5a1.5 1.5 0 0 0 1.5 1.5h8a1.5 1.5 0 0 0 1.5-1.5L18.5 7M9 7V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V7"/>',
  chevronDown: '<path d="M6.5 9.5l5.5 5 5.5-5"/>',
  chevronRight: '<path d="M9.5 6.5l5 5.5-5 5.5"/>',
  history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6L3.5 8.5M3.5 4v4.5H8M12 7.5V12l3 2"/>',
  diff: '<path d="M12 4v10M8 8h8M8 18h8"/>',
  branch: '<circle cx="6.5" cy="6" r="2.2"/><circle cx="17.5" cy="8.5" r="2.2"/><circle cx="6.5" cy="18" r="2.2"/><path d="M6.5 8.2v7.6M17.5 10.7v1.3a3 3 0 0 1-3 3H8.7"/>',
  paperclip: '<path d="M20 11.2l-8.4 8.4a5 5 0 0 1-7-7l8.8-8.8a3.2 3.2 0 0 1 4.5 4.5l-8.8 8.8a1.4 1.4 0 0 1-2-2l7.8-7.8"/>',
  arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.6"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 10.6a2.5 2.5 0 0 0 3.5 3.5M6.7 6.8C4.3 8.3 2.5 12 2.5 12s3.5 6.5 9.5 6.5a9.4 9.4 0 0 0 5.3-1.6M9.8 5.7A9.7 9.7 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16.8 16.8 0 0 1-2.5 3.6"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.6-1.7"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  sliders: '<path d="M4 6h9M17 6h3M15 4v4M4 12h3M11 12h9M9 10v4M4 18h11M19 18h1M17 16v4"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z"/>',
  folder: '<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-10z"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  key: '<circle cx="8.5" cy="14.5" r="4"/><path d="M11.5 11.5l8-8M16.5 6.5l2.5 2.5M14 9l2 2"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx=".5"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
  shield: '<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6L12 3z"/><path d="M9 12l2 2 4-4"/>',
  cloud: '<path d="M6.5 18h11a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7.6 8.3 4.2 4.2 0 0 0 6.5 18z"/>',
  layers: '<path d="M12 3.5l9 4.7-9 4.8-9-4.8 9-4.7z"/><path d="M3 12.2l9 4.8 9-4.8M3 16l9 4.8 9-4.8"/>',
  undo: '<path d="M4.5 9h10a5 5 0 0 1 0 10H11M4.5 9l4-4M4.5 9l4 4"/>',
  fileCode: '<path d="M6 3h8l4.5 4.5V20a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v4.5h4.5M9.5 12.5L8 14l1.5 1.5M14.5 12.5L16 14l-1.5 1.5"/>',
  sphere: '<circle cx="12" cy="12" r="8.5"/><ellipse cx="12" cy="12" rx="8.5" ry="3.4"/>',
  spark: '<path d="M12 3.5v17M3.5 12h17M6.8 6.8l10.4 10.4M17.2 6.8L6.8 17.2" opacity=".7"/>',
  plug: '<path d="M9 4v5M15 4v5M6.5 9h11v3a5.5 5.5 0 0 1-11 0V9zM12 17.5V21"/>',
  terminal: '<path d="M5 7l5 5-5 5M12 17h7"/>',
  zap: '<path d="M13 2.5L4.5 13.5h6.5l-1 8 8.5-11h-6.5l1-8z"/>',
  checkCircle: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.2l2.3 2.3 4.7-4.7"/>',
  type: '<path d="M5 6h14M12 6v13M8.5 19h7"/>',
  shape: '<rect x="3.5" y="4.5" width="11" height="11" rx="2"/><circle cx="16.5" cy="15.5" r="4.5"/>',
  svg: '<path d="M4 17C8 5 16 19 20 7"/><circle cx="4" cy="17" r="1.8"/><circle cx="20" cy="7" r="1.8"/>',
} as const;

export type IconName = keyof typeof PATHS;

interface Props {
  name: IconName;
  size?: "xs" | "sm" | "md" | "lg";
  style?: CSSProperties;
}

export function Icon({ name, size = "xs", style }: Props) {
  const className = size === "md" ? "ico" : `ico ico-${size}`;
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      style={style}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: PATHS[name] }}
    />
  );
}

/** The official Motion SDK mark. The geometry must match public/icon-dark.svg. */
export function Logo({ size = 16 }: { size?: number }) {
  return (
    <svg className="motion-logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path fill="#ededed" fillOpacity="0.55" d="M2 16 L17 7 V25 Z" />
      <circle fill="#ededed" cx="20.5" cy="16" r="8.5" />
    </svg>
  );
}
