import { useEffect, useLayoutEffect } from "react";
import { useLocation, useNavigationType } from "react-router";

// Where the page stands after going somewhere: a new page starts at its top, and going back
// returns to where it was left. Pages load their data first, so going back waits for the page
// to be tall enough again. Changing only what a page shows (its query) never moves it.

const left = new Map<string, number>();
const PATIENCE = 4000;

export function useScrollMemory(): void {
  const { key, pathname } = useLocation();
  const type = useNavigationType();
  useEffect(() => {
    const save = () => void left.set(key, window.scrollY);
    window.addEventListener("scroll", save, { passive: true });
    return () => window.removeEventListener("scroll", save);
  }, [key]);
  useLayoutEffect(() => {
    const target = type === "POP" ? left.get(key) : 0;
    if (target === undefined) return; // first visit or a reload: the browser's own business
    window.scrollTo(0, target);
    if (target === 0) return;
    const stop = () => {
      watch.disconnect();
      clearTimeout(timer);
      for (const e of ["wheel", "touchstart", "keydown"]) window.removeEventListener(e, stop);
    };
    const watch = new ResizeObserver(() => {
      window.scrollTo(0, target);
      if (Math.abs(window.scrollY - target) < 2) stop();
    });
    const timer = setTimeout(stop, PATIENCE);
    watch.observe(document.body);
    // Whoever starts scrolling is not pulled back.
    for (const e of ["wheel", "touchstart", "keydown"]) window.addEventListener(e, stop, { passive: true });
    return stop;
    // Only a change of page moves it, not a change of what the page shows.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);
}
