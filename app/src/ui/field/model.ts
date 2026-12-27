import { PASS_DEPTHS, PASS_SIDES, RUN_GAP_LABELS, RUN_GAPS, type LeftOut, type PassPlay, type PassResult, type PassZones, type PlaysGame, type RunPlay, type RunZones } from "../../../../shared/players.ts";
import { downLabel, periodLabel } from "../../lib/periods.ts";

// What the field says, apart from where it draws it: words for a play, and the numbers of
// each zone. Everything a reader can see on the canvas is also in here as text.

export const RESULT_LABELS: Record<PassResult, string> = { incomplete: "Incomplete", complete: "Complete", touchdown: "Touchdown", interception: "Interception" };
/** The order of the filters and of a row of marks seen from above. */
export const RESULT_ORDER: readonly PassResult[] = ["complete", "touchdown", "incomplete", "interception"];

/** A play that can be drawn: it has both a depth and a side. */
export interface PlacedPlay { play: PassPlay; depth: number; side: 0 | 1 | 2 }
export function placed(play: PassPlay): PlacedPlay | null {
  if (play.airYards === null || play.side === null) return null;
  return { play, depth: play.airYards, side: PASS_SIDES.indexOf(play.side) as 0 | 1 | 2 };
}

/** "+0.34", "−0.42", and plain "0.00" for anything that rounds to zero. */
export const signed = (v: number, digits = 2) => {
  const t = Math.abs(v).toFixed(digits);
  return Number(t) === 0 ? t : `${v < 0 ? "−" : "+"}${t}`;
};
const yardsText = (n: number) => (n === 0 ? "no gain" : `${n < 0 ? `loss of ${-n}` : n} ${Math.abs(n) === 1 ? "yard" : "yards"}`);

const whenText = (p: { game: PlaysGame; quarter: number; clock: string | null; down: number | null; distance: number | null }) =>
  [
    `${p.game.seasonType === "post" ? "Playoffs" : `Week ${p.game.week}`} ${p.game.home ? "vs" : "at"} ${p.game.opponent}`,
    `${periodLabel(p.quarter)}${p.clock ? ` ${p.clock.replace(/^0/, "")}` : ""}`,
    downLabel(p.down, p.distance),
  ].filter(Boolean).join(", ");

export interface PlayText { title: string; who: string; where: string; when: string; epa: string }
export function describePass(p: PassPlay): PlayText {
  const caught = p.result === "complete" || p.result === "touchdown";
  const depth = p.airYards;
  const place = depth === null ? null : depth === 0 ? "At the line" : depth < 0 ? `${-depth} yd behind the line` : `${depth} yd downfield`;
  return {
    title: `${RESULT_LABELS[p.result]}${caught ? `, ${yardsText(p.yards)}` : ""}`,
    who: `${p.passer.name}${p.receiver ? ` to ${p.receiver.name}` : ""}`,
    where: [place, p.side, caught && p.yac ? `${p.yac} after the catch` : null].filter(Boolean).join(", "),
    when: whenText(p),
    epa: `EPA ${signed(p.epa)}`,
  };
}

export function describeRun(r: RunPlay): PlayText {
  const gained = yardsText(r.yards);
  return {
    title: r.touchdown ? `Touchdown, ${gained}` : `${gained[0]!.toUpperCase()}${gained.slice(1)}`,
    who: r.runner.name,
    where: [r.scramble ? "Scramble" : null, r.gap && RUN_GAP_LABELS[r.gap].toLowerCase()].filter(Boolean).join(", "),
    when: whenText(r),
    epa: `EPA ${signed(r.epa)}`,
  };
}

export interface GapNumbers { label: string; runs: number; yards: number; perRun: number | null; touchdowns: number; epaEach: number | null; league: { perRun: number | null; epaEach: number | null } | null }
/** The seven gaps, the offense's left end first, beside the league's. */
export const gapNumbers = (runs: readonly RunPlay[], league: RunZones | null): GapNumbers[] =>
  RUN_GAPS.map((gap, i) => {
    const mine = runs.filter((r) => r.gap === gap);
    const yards = mine.reduce((t, r) => t + r.yards, 0);
    const l = league?.cells[i];
    return {
      label: RUN_GAP_LABELS[gap], runs: mine.length, yards, perRun: mine.length ? yards / mine.length : null, touchdowns: mine.filter((r) => r.touchdown).length,
      epaEach: mine.length ? mine.reduce((t, r) => t + r.epa, 0) / mine.length : null, league: l ? { perRun: l.yardsPerCarry, epaEach: l.epaPerCarry } : null,
    };
  });

export interface ZoneNumbers {
  label: string;
  throws: number;
  /** Share of all the placed throws, 0 to 1. */
  share: number;
  completions: number;
  yards: number;
  touchdowns: number;
  interceptions: number;
  /** Null with no throws. */
  compPct: number | null;
  epaEach: number | null;
  league: { share: number; compPct: number | null; epaEach: number | null } | null;
}

const DEPTH_WORDS = { behind: "Behind the line", short: "0-9 yd", medium: "10-19 yd", deep: "20+ yd" } as const;
export const depthBand = (d: number) => (d < 0 ? 0 : d < 10 ? 1 : d < 20 ? 2 : 3);

/** The 12 zones, behind-left first (the order of the pipeline's zone tables), beside the league's. */
export function zoneNumbers(plays: readonly PlacedPlay[], league: PassZones | null): ZoneNumbers[] {
  const leagueTotal = league?.cells.reduce((t, c) => t + c.att, 0) ?? 0;
  return PASS_DEPTHS.flatMap((depth, d) =>
    PASS_SIDES.map((side, s): ZoneNumbers => {
      const mine = plays.filter((p) => p.side === s && depthBand(p.depth) === d).map((p) => p.play);
      const n = mine.length;
      const done = mine.filter((p) => p.result === "complete" || p.result === "touchdown");
      const l = league?.cells[d * 3 + s];
      return {
        label: `${DEPTH_WORDS[depth]}, ${side}`,
        throws: n, share: plays.length ? n / plays.length : 0, completions: done.length, yards: done.reduce((t, p) => t + p.yards, 0),
        touchdowns: mine.filter((p) => p.result === "touchdown").length, interceptions: mine.filter((p) => p.result === "interception").length,
        compPct: n ? done.length / n : null, epaEach: n ? mine.reduce((t, p) => t + p.epa, 0) / n : null,
        league: l && leagueTotal ? { share: l.att / leagueTotal, compPct: l.compPct, epaEach: l.epaPerAtt } : null,
      };
    }),
  );
}

/** With fewer throws than this, a zone's EPA is one or two plays talking. */
export const FEW = 5;
export type LeagueMode = "off" | "share" | "epa";
/** How a zone compares with the league: -1 (far less) to 1 (far more), or null when there is too little to say. */
export function zoneDifference(z: ZoneNumbers, mode: Exclude<LeagueMode, "off">): number | null {
  if (!z.league) return null;
  const clamp = (v: number) => Math.max(-1, Math.min(1, v));
  if (mode === "share") return clamp((z.share - z.league.share) / 0.08);
  if (z.throws < FEW || z.epaEach === null || z.league.epaEach === null) return null;
  return clamp((z.epaEach - z.league.epaEach) / 0.5);
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "23 sacks, 1 spike and 2 two-point tries", or null when nothing was left out. */
export function leftOutText(l: LeftOut): string | null {
  const parts = [
    l.sacks && count(l.sacks, "sack"), l.spikes && count(l.spikes, "spike"), l.kneels && count(l.kneels, "kneel-down"),
    l.twoPoint && count(l.twoPoint, "two-point try", "two-point tries"), l.noEpa && count(l.noEpa, "play nflverse did not rate", "plays nflverse did not rate"),
  ].filter((x): x is string => typeof x === "string");
  return parts.length === 0 ? null : parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}
