import { useLayoutEffect, useRef } from "react";
import { useLocation, useNavigationType } from "react-router";

// Where the page stands after going somewhere: a new page starts at its top, and going back
// returns to where it was left. Pages load their data first, growing as they do, so for a
// moment after going back the place is held, until the reader does something. Changing only what a page shows (its query) never moves it.

const left = new Map<string, number>();
const HOLD = 3000;
const READER = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

/** Draws nothing: a component of its own, so that a change of address does not redraw the shell. */
export function ScrollMemory(): null {
  const { key, pathname } = useLocation();
  const type = useNavigationType();
  const holding = useRef(false);
  // Before the next paint, so that leaving a page is not taken for scrolling it.
  useLayoutEffect(() => {
    const save = () => {
      if (!holding.current) left.set(key, window.scrollY);
    };
    window.addEventListener("scroll", save, { passive: true });
    return () => window.removeEventListener("scroll", save);
  }, [key]);
  useLayoutEffect(() => {
    const target = type === "POP" ? left.get(key) : 0;
    if (target === undefined) return; // first visit or a reload: the browser's own business
    window.scrollTo(0, target);
    if (target === 0) return;
    holding.current = true;
    const stop = () => {
      holding.current = false;
      watch.disconnect();
      clearTimeout(timer);
      for (const e of READER) window.removeEventListener(e, stop);
    };
    const watch = new ResizeObserver(() => window.scrollTo(0, target));
    const timer = setTimeout(stop, HOLD);
    watch.observe(document.body);
    for (const e of READER) window.addEventListener(e, stop, { passive: true });
    return stop;
    // Only a change of page moves it, not a change of what the page shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
  return null;
}
