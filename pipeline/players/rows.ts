import { PASS_SIDES, type SeasonType } from "../../shared/players.ts";
import type { Row } from "../nflverse/read.ts";

// How the players stage reads an nflverse row: shared by the totals (build.ts) and the play
// lists (plays.ts), so both count exactly the same plays.

export const num = (v: Row[string] | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
export const n0 = (v: Row[string] | undefined): number => num(v) ?? 0;
export const str = (v: Row[string] | undefined): string | null => (typeof v === "string" && v !== "" ? v : null);
export const flag = (v: Row[string] | undefined): boolean => v === 1 || v === true;
export const roundTo = (v: number, d: number) => Number(v.toFixed(d));
export const st = (v: Row[string] | undefined): SeasonType => (v === "REG" ? "reg" : "post");

export const get = <K, V>(m: Map<K, V>, k: K, make: () => V): V => {
  let v = m.get(k);
  if (v === undefined) m.set(k, (v = make()));
  return v;
};

export const sideOf = (loc: string | null) => (loc === "left" || loc === "middle" || loc === "right" ? loc : null);
/** Side index 0..2 (left, middle, right), or null. */
export const sideIndex = (r: Row): number | null => {
  const s = sideOf(str(r.pass_location));
  return s === null ? null : PASS_SIDES.indexOf(s);
};
/** Gap index 0..6 (left end ... right end), or null. */
export const runGapIndex = (r: Row): number | null => {
  const loc = str(r.run_location);
  const gap = str(r.run_gap);
  if (loc === "middle") return 3;
  if ((loc !== "left" && loc !== "right") || (gap !== "end" && gap !== "tackle" && gap !== "guard")) return null;
  const k = gap === "end" ? 0 : gap === "tackle" ? 1 : 2;
  return loc === "left" ? k : 6 - k;
};

/**
 * Who a play belongs to. nflverse works `receiver_id` and `rusher_id` out from the name in the
 * play's text, so two men of one team with the same short name become one ("D.Johnson",
 * Houston 2020), and a review that changed the receiver keeps the first one. The `_player_id`
 * columns are the league's own, the ones the box score adds up, so they come first.
 */
export const receiverOf = (r: Row): string | null => str(r.receiver_player_id) ?? str(r.receiver_id);
export const rusherOf = (r: Row): string | null => str(r.rusher_player_id) ?? str(r.rusher_id);
/**
 * Did the receiver himself score? After a lateral a teammate did, and `receiving_yards` holds
 * only the receiver's own yards, short of the end zone. (`td_player_id` still names the
 * receiver.) True of exactly the four such touchdowns among 5,763 from 2020 to 2026.
 */
export const receiverScored = (r: Row): boolean => {
  const [own, toGo] = [num(r.receiving_yards), num(r.yardline_100)];
  return flag(r.pass_touchdown) && (own === null || toGo === null || own >= toGo);
};
/** The same for a runner: Le'Veon Bell finished a run of Patrick Mahomes's (2020, week 15), the only such touchdown since 2020. */
export const runnerScored = (r: Row): boolean => {
  const [own, toGo] = [num(r.rushing_yards), num(r.yardline_100)];
  return flag(r.rush_touchdown) && (own === null || toGo === null || own >= toGo);
};

/** What one play counts as. */
export function classifyPlay(r: Row): { dropback: boolean; attempt: boolean; target: boolean; run: boolean } | null {
  if (flag(r.two_point_attempt)) return null;
  if (r.play_type !== "pass" && r.play_type !== "run") return null; // no_play (penalties), kneels, spikes, kicks
  if (num(r.epa) === null) return null;
  const pass = r.play_type === "pass";
  const sack = flag(r.sack);
  const scramble = flag(r.qb_scramble);
  return {
    dropback: flag(r.pass) && str(r.passer_id) !== null,
    attempt: pass && !sack && str(r.passer_id) !== null,
    target: pass && !sack && str(r.receiver_id) !== null,
    run: r.play_type === "run" && !scramble && str(r.rusher_id) !== null,
  };
}
