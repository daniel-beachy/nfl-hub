import type { PassPlay, PlaysGame, RunPlay } from "../../../../shared/players.ts";

// The situation a player's field shows: which down, how near the end zone, which games. It
// sits in the page's address (?down=late&near=20&from=3&to=9), so a link shows the same plays.

export const DOWNS = ["all", "1", "2", "late"] as const;
export type Down = (typeof DOWNS)[number];
export const DOWN_LABELS: Record<Down, string> = { all: "Any down", 1: "1st down", 2: "2nd down", late: "3rd and 4th" };
export const NEAR = ["all", "20", "10"] as const;
export type Near = (typeof NEAR)[number];
export const NEAR_LABELS: Record<Near, string> = { all: "Whole field", 20: "Inside the 20", 10: "Inside the 10" };

export interface Filters { down: Down; near: Near; from: number | null; to: number | null }
export const NO_FILTERS: Filters = { down: "all", near: "all", from: null, to: null };

const oneOf = <T extends string>(all: readonly T[], v: string | null, fallback: T): T => all.find((x) => x === v) ?? fallback;
const week = (v: string | null) => (v !== null && /^\d{1,2}$/.test(v) && Number(v) > 0 ? Number(v) : null);

/** Anything the address does not say, or says wrongly, is no filter. */
export function readFilters(p: URLSearchParams): Filters {
  const [a, b] = [week(p.get("from")), week(p.get("to"))];
  const swapped = a !== null && b !== null && a > b;
  return { down: oneOf(DOWNS, p.get("down"), "all"), near: oneOf(NEAR, p.get("near"), "all"), from: swapped ? b : a, to: swapped ? a : b };
}
export function writeFilters(p: URLSearchParams, f: Filters): void {
  for (const [k, v] of [["down", f.down === "all" ? null : f.down], ["near", f.near === "all" ? null : f.near], ["from", f.from], ["to", f.to]] as const) {
    if (v === null) p.delete(k);
    else p.set(k, String(v));
  }
}
export const filtering = (f: Filters) => f.down !== "all" || f.near !== "all" || f.from !== null || f.to !== null;

export function passes(f: Filters, p: Pick<PassPlay | RunPlay, "down" | "toEndZone"> & { game: Pick<PlaysGame, "week"> }): boolean {
  if (f.down === "late" ? !(p.down === 3 || p.down === 4) : f.down !== "all" && p.down !== Number(f.down)) return false;
  if (f.near !== "all" && !(p.toEndZone !== null && p.toEndZone <= Number(f.near))) return false;
  return (f.from === null || p.game.week >= f.from) && (f.to === null || p.game.week <= f.to);
}
