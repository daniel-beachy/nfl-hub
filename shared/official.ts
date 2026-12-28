import { z } from "zod";
import { classify, type EpaPlay } from "./epa.ts";
import { TEAM_IDS } from "./teams.ts";

// Official nflverse EPA and win probability for one finished game (plan 9.1, M2-8).
// Written by the pipeline (`pipeline/live-model/official.ts`) as
// data/live/official/{season}/{espnEventId}.json, read by the game page once the game is
// final for the viewer. nflverse has no ESPN play ids, so `matchOfficial` pairs its rows
// with ESPN's plays in order. docs/DATA-CONTRACT.md 9.

export const OFFICIAL_SCHEMA_VERSION = 1;

/**
 * One nflverse play-by-play row, as a tuple to keep the file small (about 9 KB a game):
 * [qtr, clock, offense, down, yards to the end zone, epa, home win probability after,
 *  passer, rusher, receiver]. Only snaps are kept (passes, runs, punts, field goals,
 * penalties with no play, kneels and spikes) and kickoffs. A kickoff is listed under the
 * kicking team, as ESPN lists it, with no down, spot or EPA: it is there for its win
 * probability. A try's win probability is carried into the touchdown before it, as ESPN
 * folds the try into the touchdown play.
 */
export const officialPlaySchema = z.tuple([
  z.number().int().min(1).max(10),
  z.string().regex(/^\d{1,2}:\d{2}$/),
  z.enum(TEAM_IDS),
  z.number().int().min(1).max(4).nullable(),
  z.number().int().min(0).max(100).nullable(),
  z.number().min(-20).max(20).nullable(),
  z.number().min(0).max(1).nullable(),
  z.string().nullable(),
  z.string().nullable(),
  z.string().nullable(),
]);
export type OfficialRow = z.infer<typeof officialPlaySchema>;

export const officialGameSchema = z.object({
  schemaVersion: z.literal(OFFICIAL_SCHEMA_VERSION),
  season: z.number().int(),
  week: z.number().int(),
  /** nflverse's game id, "2025_01_ARI_NO". */
  gameId: z.string(),
  espnId: z.string().regex(/^\d+$/),
  home: z.enum(TEAM_IDS),
  away: z.enum(TEAM_IDS),
  /** When nflverse last rebuilt the play-by-play file this came from. */
  pbpUpdatedAt: z.string(),
  plays: z.array(officialPlaySchema).min(1),
});
export type OfficialGame = z.infer<typeof officialGameSchema>;

/** What a season's games were built from: lets the stage skip a season whose play-by-play has not changed. */
export const officialIndexSchema = z.object({
  schemaVersion: z.literal(OFFICIAL_SCHEMA_VERSION),
  season: z.number().int(),
  /** Bumped when the way files are built changes, so every season is rebuilt once. */
  buildVersion: z.number().int(),
  pbpUpdatedAt: z.string(),
  builtAt: z.string(),
  /** ESPN event ids with a file, oldest first. */
  games: z.array(z.string()),
  /** nflverse games in the play-by-play with no ESPN id in `games.parquet`, so no file. */
  noEspnId: z.array(z.string()),
});
export type OfficialIndex = z.infer<typeof officialIndexSchema>;

/** A row in readable form. */
export interface OfficialPlay {
  period: number;
  clock: string;
  offense: string;
  down: number | null;
  yardsToEndzone: number | null;
  epa: number | null;
  homeWp: number | null;
  passer: string | null;
  rusher: string | null;
  receiver: string | null;
}

export function readRow(r: OfficialRow): OfficialPlay {
  const [period, clock, offense, down, yardsToEndzone, epa, homeWp, passer, rusher, receiver] = r;
  return { period, clock, offense, down, yardsToEndzone, epa, homeWp, passer, rusher, receiver };
}

const seconds = (clock: string) => {
  const [m, s] = clock.split(":").map(Number);
  return (Number.isFinite(m) ? m! : 0) * 60 + (Number.isFinite(s) ? s! : 0);
};

/**
 * Clocks further apart than this never match. ESPN sometimes stamps a play with the clock
 * after it: a field goal 4 s, a 74-yard touchdown 17 s after nflverse's snap.
 */
export const CLOCK_SLACK = 30;

/** ESPN plays that can have an nflverse row: snaps, penalties and kickoffs, not tries, timeouts or period markers. */
export const matchable = (p: Pick<EpaPlay, "type" | "text">) => classify(p) !== "none" || /kickoff/i.test(p.type);

const SNAP: ReadonlySet<string> = new Set(["pass", "rush", "kick", "kneel"]);

/** How well an ESPN play fits a row, or null when it cannot be the same play. */
function fit(p: EpaPlay, o: OfficialPlay): number | null {
  if (p.period !== o.period || p.start.team !== o.offense) return null;
  // A row with no down is a kickoff or a penalty on the try: never a snap, so never the touchdown before it.
  if (o.down === null && SNAP.has(classify(p))) return null;
  const gap = Math.abs(seconds(p.clock) - seconds(o.clock));
  if (gap > CLOCK_SLACK) return null;
  // Matching at all is worth far more than any detail, so the most plays get paired.
  return 10 + (gap === 0 ? 2 : -gap / CLOCK_SLACK) + (p.start.down === o.down ? 1 : 0) + (p.start.yardsToEndzone === o.yardsToEndzone ? 1 : 0);
}

/**
 * Pure: for each ESPN play, the index of its nflverse row, or -1. An in-order alignment
 * (the best-scoring common subsequence) on quarter, clock (within 30 s) and offense, with
 * down and spot as tie-breakers, so rows either side lacks are skipped: timeouts and
 * period markers ESPN lists, the try nflverse lists as its own row (already dropped from the
 * file), a penalty one side splits in two.
 */
export function matchOfficial(plays: readonly EpaPlay[], rows: readonly OfficialPlay[]): number[] {
  const out = plays.map(() => -1);
  const idx = plays.flatMap((p, i) => (matchable(p) ? [i] : []));
  const n = idx.length;
  const m = rows.length;
  const w = m + 1;
  const dp = new Float64Array((n + 1) * w);
  for (let a = 1; a <= n; a++) {
    const p = plays[idx[a - 1]!]!;
    for (let b = 1; b <= m; b++) {
      let best = Math.max(dp[(a - 1) * w + b]!, dp[a * w + b - 1]!);
      const f = fit(p, rows[b - 1]!);
      if (f !== null) best = Math.max(best, dp[(a - 1) * w + b - 1]! + f);
      dp[a * w + b] = best;
    }
  }
  for (let a = n, b = m; a > 0 && b > 0; ) {
    const here = dp[a * w + b]!;
    if (here === dp[(a - 1) * w + b]) a--;
    else if (here === dp[a * w + b - 1]) b--;
    else {
      out[idx[a - 1]!] = b - 1;
      a--;
      b--;
    }
  }
  return out;
}
