import { cloneElement, isValidElement, useEffect, useRef, type ReactNode } from "react";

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
    // Captured so that Escape closes this layer only, not a sheet underneath it.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (ref.current?.contains(document.activeElement)) ref.current.querySelector<HTMLElement>("button")?.focus();
      onClose();
    };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape, true);
    };
  }, [open, onClose]);
  return (
    <div className="popover-anchor" ref={ref}>
      {isValidElement<{ "aria-expanded"?: boolean }>(trigger)
        ? cloneElement(trigger, { "aria-expanded": open })
        : trigger}
      {open && <div className={`popover ${align}${above ? " above" : ""}`}>{children}</div>}
    </div>
  );
}
