export function AxisWidget() {
  return (
    <svg width="46" height="46" viewBox="0 0 46 46" fill="none" aria-hidden="true">
      <circle cx="23" cy="23" r="20" fill="rgba(16,17,20,0.48)" stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
      <line x1="23" y1="23" x2="36" y2="27" stroke="#c97463" strokeWidth="1.35" />
      <line x1="23" y1="23" x2="23" y2="9" stroke="#68ad84" strokeWidth="1.35" />
      <line x1="23" y1="23" x2="12" y2="30" stroke="#7198ce" strokeWidth="1.35" />
      <circle cx="36" cy="27" r="2.2" fill="#c97463" />
      <circle cx="23" cy="9" r="2.2" fill="#68ad84" />
      <circle cx="12" cy="30" r="2.2" fill="#7198ce" />
      <circle cx="23" cy="23" r="1.5" fill="#ededef" />
      <text x="38.5" y="29" fill="#c97463" fontSize="6.5" style={{ fontFamily: "var(--font-mono)" }} fontWeight="600">
        X
      </text>
      <text x="21" y="6.8" fill="#68ad84" fontSize="6.5" style={{ fontFamily: "var(--font-mono)" }} fontWeight="600">
        Y
      </text>
    </svg>
  );
}
