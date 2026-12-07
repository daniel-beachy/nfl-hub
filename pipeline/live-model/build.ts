import { join } from "node:path";
import { DISTANCE_BUCKETS, distanceBucket, epTableSchema, expectedPoints, LATE_HALF_SECONDS, type EpTable, type ScoreValues } from "../../shared/ep.ts";
import { seasonForDate } from "../../shared/ids.ts";
import { isMain, parseArgs, REPO_ROOT, writeFileAtomic } from "../lib/files.ts";
import { createHttp } from "../lib/http.ts";
import { DATASETS } from "../nflverse/datasets.ts";
import type { Row } from "../nflverse/read.ts";
import { listAssets } from "../nflverse/download.ts";
import { loadDataset } from "../nflverse/stage.ts";

// The EP table behind live EPA (plan 9.4, M2-3): mean nflverse `ep` by late-half flag,
// down, distance bucket and yards to the end zone, smoothed, from play-by-play 2016 to
// last season, and what a touchdown, field goal and safety are worth (nflverse's values,
// from the last season only, so kickoff rule changes show at once). Written to
// derived/live/ep-table.json, read by the browser with `epTableSchema` (shared/ep.ts).
//   npm run ep-table                        2016 to last season
//   npm run ep-table -- --seasons 2016-2024
// Validated (schema and sanity checks) before it is written, so a failure leaves the
// previous table in place. Run in the daily workflow's nflverse job, after its download.

export const EP_COLUMNS = ["ep", "down", "ydstogo", "yardline_100", "half_seconds_remaining", "epa", "touchdown", "td_team", "posteam", "play_type", "field_goal_result", "safety"] as const;
export const FIRST_SEASON = 2016;
/** Yards either side of a cell that its average takes in. */
export const WINDOW = 3;
/** Plays a cell's window needs before its own average is trusted. */
export const MIN_PLAYS = 30;

const YARDS = 99;
const DOWNS = 4;
const index = (late: number, down: number, bucket: number, yard: number) => ((late * DOWNS + down) * DISTANCE_BUCKETS + bucket) * YARDS + yard;
const CELLS = 2 * DOWNS * DISTANCE_BUCKETS * YARDS;

/** Running sums per cell. Add rows season by season so a season's rows can be dropped. */
export class EpAccumulator {
  readonly sum = new Float64Array(CELLS);
  readonly count = new Float64Array(CELLS);
  plays = 0;

  /** Adds the rows that are usable: finite `ep`, down 1 to 4, yards 1 to 99, at least 1 to go, a known clock. */
  add(rows: readonly Row[]): void {
    for (const r of rows) {
      const { ep, down, ydstogo, yardline_100: yards, half_seconds_remaining: seconds } = r;
      if (typeof ep !== "number" || !Number.isFinite(ep)) continue;
      if (typeof down !== "number" || !Number.isInteger(down) || down < 1 || down > 4) continue;
      if (typeof yards !== "number" || !Number.isInteger(yards) || yards < 1 || yards > YARDS) continue;
      if (typeof ydstogo !== "number" || !(ydstogo >= 1)) continue;
      if (typeof seconds !== "number" || !Number.isFinite(seconds)) continue;
      const i = index(seconds <= LATE_HALF_SECONDS ? 1 : 0, down - 1, distanceBucket(ydstogo), yards - 1);
      this.sum[i]! += ep;
      this.count[i]! += 1;
      this.plays++;
    }
  }
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Pure: what nflverse counts each kind of score as, from one season's rows. Its `epa` on a
 * scoring snap is the score's value minus `ep` before it, so `ep + epa` is the value: the
 * points minus the other team's expected points after the kickoff (or free kick) that
 * follows. Taken as the median over offensive touchdowns on passes and runs and over made
 * field goals, each split by the late-half flag the table uses, and over safeties. Null
 * when a group has no plays.
 */
export function measureScores(rows: readonly Row[], season: number): ScoreValues | null {
  const td: [number[], number[]] = [[], []];
  const fg: [number[], number[]] = [[], []];
  const safety: number[] = [];
  for (const r of rows) {
    const { ep, epa, half_seconds_remaining: seconds } = r;
    if (typeof ep !== "number" || typeof epa !== "number" || !Number.isFinite(ep + epa) || typeof seconds !== "number") continue;
    const late = seconds <= LATE_HALF_SECONDS ? 1 : 0;
    if (r.touchdown === 1 && r.td_team === r.posteam && (r.play_type === "pass" || r.play_type === "run")) td[late].push(ep + epa);
    else if (r.play_type === "field_goal" && r.field_goal_result === "made") fg[late].push(ep + epa);
    else if (r.safety === 1) safety.push(ep + epa);
  }
  if ([...td, ...fg, safety].some((g) => g.length === 0)) return null;
  return {
    season,
    touchdown: [r3(median(td[0])), r3(median(td[1]))],
    fieldGoal: [r3(median(fg[0])), r3(median(fg[1]))],
    safety: r3(median(safety)),
    plays: { touchdowns: td[0].length + td[1].length, fieldGoals: fg[0].length + fg[1].length, safeties: safety.length },
  };
}

/** Sum and count of one cell's window of yards (plus and minus `radius`). */
function windowed(acc: EpAccumulator, late: number, down: number, bucket: number, yard: number, radius: number) {
  let sum = 0;
  let count = 0;
  for (let y = Math.max(0, yard - radius); y <= Math.min(YARDS - 1, yard + radius); y++) {
    const i = index(late, down, bucket, y);
    sum += acc.sum[i]!;
    count += acc.count[i]!;
  }
  return { sum, count };
}

/** The cells a cell borrows from, in order: itself, the other late value, then the nearest distance buckets (each with both late values). */
export function fallbacks(late: number, bucket: number): Array<[number, number]> {
  const out: Array<[number, number]> = [[late, bucket], [1 - late, bucket]];
  for (let step = 1; step < DISTANCE_BUCKETS; step++) {
    for (const b of [bucket - step, bucket + step]) {
      if (b >= 0 && b < DISTANCE_BUCKETS) out.push([late, b], [1 - late, b]);
    }
  }
  return out;
}

/**
 * Pure: the smoothed table. Each cell is the count-weighted mean of its window of plus and
 * minus 3 yards; a window with fewer than 30 plays takes the first window in `fallbacks`
 * that has 30. Where none has (a down and spot that hardly happens), the fullest of them is
 * used, widening the window until it has a play, so every cell is filled from real plays.
 */
export function buildEpTable(acc: EpAccumulator, seasons: [number, number], builtAt: string, scores?: ScoreValues): EpTable {
  const ep = [0, 1].map((late) =>
    Array.from({ length: DOWNS }, (_, down) =>
      Array.from({ length: DISTANCE_BUCKETS }, (_, bucket) =>
        Array.from({ length: YARDS }, (_, yard) => {
          for (let radius = WINDOW; ; radius *= 2) {
            const options = fallbacks(late, bucket).map(([l, b]) => windowed(acc, l, down, b, yard, radius));
            const pick = options.find((o) => o.count >= MIN_PLAYS) ?? options.reduce((a, b) => (b.count > a.count ? b : a));
            if (pick.count > 0) return Math.round((pick.sum / pick.count) * 1000) / 1000;
            if (radius >= YARDS) throw new Error(`No plays at all for down ${down + 1}; cannot fill the EP table`);
          }
        }),
      ),
    ),
  );
  return epTableSchema.parse({ schemaVersion: 1, builtAt, seasons, plays: acc.plays, ep, scores });
}

/** Football sense the real table must show. Returns the problems found (none is good). Pure. */
export function sanityProblems(table: EpTable): string[] {
  const at = (down: number, distance: number, yardsToEndzone: number) => expectedPoints(table, { down, distance, yardsToEndzone, secondsLeftInHalf: 1800 });
  const problems: string[] = [];
  // Plan 9.4 asked for "over 5.5". nflverse's own mean `ep` for 1st and goal at the 1 is
  // 5.44 (2016-2025), so the check is over 5.0, on the state ESPN sends there (distance 1).
  if (!(at(1, 1, 1) > 5)) problems.push(`1st and goal at the opponent's 1 is ${at(1, 1, 1)}, expected over 5.0`);
  if (!(at(1, 10, 99) < 0)) problems.push(`1st and 10 at one's own 1 is ${at(1, 10, 99)}, expected negative`);
  for (const yards of [20, 50, 75]) {
    if (!(at(1, 10, yards) > at(4, 10, yards))) problems.push(`at ${yards} yards to go, 1st and 10 (${at(1, 10, yards)}) does not beat 4th and 10 (${at(4, 10, yards)})`);
  }
  if (table.plays < 100_000) problems.push(`only ${table.plays} plays used`);
  // Score values: their ranges are in the schema; here, that they rest on a full season.
  const sc = table.scores;
  if (!sc) problems.push("no score values");
  else {
    if (sc.season !== table.seasons[1]) problems.push(`score values are from ${sc.season}, not the table's last season ${table.seasons[1]}`);
    if (sc.plays.touchdowns < 500 || sc.plays.fieldGoals < 300 || sc.plays.safeties < 3) problems.push(`score values rest on too few plays: ${JSON.stringify(sc.plays)}`);
    if (!(sc.touchdown[1] >= sc.touchdown[0] && sc.fieldGoal[1] >= sc.fieldGoal[0])) problems.push(`a score late in a half is worth less than early: ${JSON.stringify(sc)}`);
  }
  return problems;
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const today = new Date().toISOString().slice(0, 10);
  const last = seasonForDate(today) - 1;
  const [first, to] = typeof args.seasons === "string" ? args.seasons.split("-").map(Number) : [FIRST_SEASON, last];
  if (!Number.isInteger(first) || !Number.isInteger(to) || first! > to!) throw new Error(`Bad --seasons: ${String(args.seasons)}`);
  const out = join(REPO_ROOT, typeof args.out === "string" ? args.out : "derived", "live/ep-table.json");

  try {
    const http = createHttp();
    const acc = new EpAccumulator();
    const assets = await listAssets(http, DATASETS.pbp.tag);
    let scores: ScoreValues | null = null;
    for (let season = first!; season <= to!; season++) {
      const started = Date.now();
      const before = acc.plays;
      const { rows } = await loadDataset(http, DATASETS.pbp, season, EP_COLUMNS, { assets });
      acc.add(rows);
      if (season === to) scores = measureScores(rows, season);
      console.log(`  ${season}: ${acc.plays - before} of ${rows.length} rows used (${Date.now() - started} ms)`);
    }
    const table = buildEpTable(acc, [first!, to!], new Date().toISOString(), scores ?? undefined);
    const problems = sanityProblems(table);
    if (problems.length) throw new Error(`EP table fails its sanity checks:\n- ${problems.join("\n- ")}`);
    const at = (down: number, distance: number, yards: number) => expectedPoints(table, { down, distance, yardsToEndzone: yards, secondsLeftInHalf: 1800 }).toFixed(2);
    console.log(`EP table ${first}-${to} from ${table.plays} plays. 1st & 10 at own 25: ${at(1, 10, 75)}, midfield: ${at(1, 10, 50)}, opp 20: ${at(1, 10, 20)}; 1st & goal at 1: ${at(1, 1, 1)}. Scores (${to}): touchdown ${table.scores!.touchdown.join(" / ")}, field goal ${table.scores!.fieldGoal.join(" / ")} (early / late in a half), safety ${table.scores!.safety}`);
    if (args["dry-run"]) console.log("Dry run: table not written.");
    else {
      writeFileAtomic(out, `${JSON.stringify(table)}\n`);
      console.log(`Wrote ${out}`);
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}
