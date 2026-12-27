import { useEffect, useRef, type RefObject } from "react";

/**
 * Keyboard focus for a control that its own choice draws again somewhere else on the page (a
 * season box above a page that reloads). The owner keeps `chose` and sets it when the control
 * is used; when a new copy of the control appears and the focus has fallen to the page, the
 * focus goes back to it. `find` picks what to focus inside `box`.
 */
export function useKeptFocus<T extends HTMLElement>(chose: RefObject<boolean> | undefined, find: (box: T) => HTMLElement | null | undefined): RefObject<T | null> {
  const box = useRef<T>(null);
  const how = useRef(find);
  useEffect(() => {
    if (!chose?.current || !box.current || (document.activeElement && document.activeElement !== document.body)) return;
    how.current(box.current)?.focus({ preventScroll: true });
  }, [chose]);
  return box;
}
