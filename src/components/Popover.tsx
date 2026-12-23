import { useEffect, useRef, type ReactNode } from "react";

interface Props {
  open: boolean;
  onClose(): void;
  trigger: ReactNode;
  children: ReactNode;
  align?: "left" | "right";
  above?: boolean;
}

export function Popover({ open, onClose, trigger, children, align = "right", above }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", outside);
    return () => window.removeEventListener("pointerdown", outside);
  }, [open, onClose]);
  return (
    <div className="popover-anchor" ref={ref}>
      {trigger}
      {open && <div className={`popover ${align}${above ? " above" : ""}`}>{children}</div>}
    </div>
  );
}
