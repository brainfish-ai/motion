import { useEffect, useRef, useState, type RefObject } from "react";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keeps Tab inside a modal, hands Escape to `onDismiss`, and returns focus to the opener.
 * The rest of the app is made `inert` by `App`. Popovers take Escape before this does.
 */
export function useModalLayer(ref: RefObject<HTMLElement | null>, onDismiss: () => void) {
  // Read while rendering: by the time effects run the opener is inert and has lost focus.
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;

  useEffect(() => {
    const root = ref.current!;
    if (!root.contains(document.activeElement)) root.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        event.preventDefault();
        dismiss.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.getClientRects().length > 0 && !el.closest("[inert]"),
      );
      if (!items.length) return;
      const at = items.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey ? at <= 0 : at < 0 || at === items.length - 1) {
        event.preventDefault();
        items[event.shiftKey ? items.length - 1 : 0].focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (opener?.isConnected) opener.focus();
    };
  }, [ref, opener]);
}
