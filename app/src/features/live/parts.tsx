import { useEffect, useRef, useState } from "react";
import type { Health } from "../../lib/espn/feed.ts";
import { Notice } from "../../ui/primitives.tsx";

// Small pieces shared by the Live pages.

/** Plan 7.4: say ESPN is not answering, and leave the last data on screen. */
export function Retrying({ health }: { health: Health }) {
  if (health.status !== "retrying" || !health.lastOkAt) return null;
  return (
    <Notice title="ESPN not responding, retrying" tone="warn">
      Showing the last data received.
    </Notice>
  );
}

const KICKOFF = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
/** While no time is set ESPN sends midnight in New York, so the day is read there. */
const DAY = new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric", timeZone: "America/New_York" });
export const kickoffText = (ms: number, timeSet = true) => (timeSet ? KICKOFF.format(ms) : `${DAY.format(ms)}, time not set`);

/** The NFL season a game belongs to: January and February games close the season before. */
export function seasonOf(kickoff: number): number {
  const d = new Date(kickoff);
  return d.getUTCMonth() < 2 ? d.getUTCFullYear() - 1 : d.getUTCFullYear();
}

/**
 * Sets the tab title while the page is open. Build it from a delayed view only (plan
 * 9.3): a title is visible in the tab bar and must not spoil a score either.
 */
export function useDocumentTitle(title: string): void {
  useEffect(() => {
    document.title = `${title} · NFL Hub`;
  }, [title]);
  useEffect(
    () => () => {
      document.title = "NFL Hub";
    },
    [],
  );
}

export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => entry && setWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}
