import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeSummary } from "../../app/src/lib/espn/game.ts";
import { parseSummary } from "../../app/src/lib/espn/schemas.ts";
import { expectedPoints, TOUCHDOWN_VALUE, type EpTable } from "../../shared/ep.ts";
import { estimateEpa, secondsLeftInHalf, teamEpa, type EpaPlay, type PlayEpa } from "../../shared/epa.ts";
import { isMain, parseArgs, REPO_ROOT, writeFileAtomic } from "../lib/files.ts";
import { createHttp } from "../lib/http.ts";
import { DATASETS } from "../nflverse/datasets.ts";
import type { Row } from "../nflverse/read.ts";
import { listAssets } from "../nflverse/download.ts";
import { loadDataset } from "../nflverse/stage.ts";
import { buildEpTable, EP_COLUMNS, EpAccumulator, FIRST_SEASON } from "./build.ts";

// Validation of the live EPA estimate (plan 9.4, M2-3): run `estimateEpa` over every game
// of a season, with plays built from nflverse rows the way ESPN sends them, and compare
// with nflverse's official `epa`. Then the same on a few real ESPN summaries of that
// season. Writes docs/LIVE-MODEL.md.
//   npm run ep-validate                      2025, table from 2016-2024 (out of sample)
//   npm run ep-validate -- --season 2025 --espn 401772510,401772936
// Reports the numbers whether or not they meet the targets. It does not tune anything.

export const TARGET_CORRELATION = 0.95;
export const TARGET_TEAM_SHARE = 0.9;
export const TEAM_TOLERANCE = 2.0;

/** The ESPN summaries checked by default: fixtures recorded with `npm run live-fixture`. */
/** GB at DAL, week 4 (overtime, a defensive two-point return); ARI at NO, week 1; BUF at NE, week 15. */
export const ESPN_GAMES = ["401772921", "401772718", "401772795"];

const PBP_COLUMNS = [
  "game_id", "play_id", "home_team", "away_team", "posteam", "qtr", "time", "down", "ydstogo", "yardline_100",
  "play_type", "desc", "total_home_score", "total_away_score", "epa", "pass", "rush",
  "sack", "interception", "complete_pass", "touchdown", "td_team", "field_goal_result", "two_point_attempt", "ep",
] as const;

const num = (v: Row[string] | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: Row[string] | undefined) => (typeof v === "string" && v !== "" ? v : null);

/** A try (extra point or two-point attempt): ESPN folds it into the touchdown play. */
const isTry = (r: Row) => r.play_type === "extra_point" || r.two_point_attempt === 1;
/** A row with a real snap state, the kind whose state is the end state of the play before. */
const STATE_TYPES = new Set(["pass", "run", "punt", "field_goal", "qb_kneel", "qb_spike", "no_play"]);
const hasState = (r: Row) => STATE_TYPES.has(String(r.play_type)) && num(r.down) !== null && str(r.posteam) !== null;

/** ESPN's play type words for an nflverse row (what `classify` reads). Pure. */
export function espnType(r: Row): string {
  const desc = String(r.desc ?? "");
  const byOffense = r.touchdown === 1 && r.td_team === r.posteam;
  switch (r.play_type) {
    case "pass":
      if (r.sack === 1) return "Sack";
      if (r.interception === 1) return r.touchdown === 1 ? "Interception Return Touchdown" : "Pass Interception Return";
      if (byOffense) return "Passing Touchdown";
      return r.complete_pass === 1 ? "Pass Reception" : "Pass Incompletion";
    case "run":
    case "qb_kneel":
      return byOffense ? "Rushing Touchdown" : "Rush";
    case "qb_spike":
      return "Pass Incompletion";
    case "punt":
      return "Punt";
    case "field_goal":
      return r.field_goal_result === "made" ? "Field Goal Good" : "Field Goal Missed";
    case "kickoff":
      return "Kickoff";
    case "no_play":
      return "Penalty";
    default:
      if (/END QUARTER 2\b/i.test(desc)) return "End of Half";
      if (/END QUARTER 4\b|END GAME/i.test(desc)) return "End of Game";
      if (/END QUARTER/i.test(desc)) return "End Period";
      if (/two-minute warning/i.test(desc)) return "Two-minute warning";
      return "Timeout";
  }
}

export interface GamePlays {
  plays: EpaPlay[];
  /** The nflverse row behind each play. */
  rows: Row[];
}

/**
 * Pure: one game's nflverse rows (in order) as ESPN-shaped plays. `start` is the row's own
 * state; `end` is the state of the next row with a snap; scores are after the play; a try
 * is dropped and its points carried into its touchdown (and any timeout rows between),
 * except points the defense scores on it, which stay a play of their own, as on ESPN.
 */
export function toEpaPlays(gameRows: readonly Row[]): GamePlays {
  const plays: EpaPlay[] = [];
  const rows: Row[] = [];
  for (let i = 0; i < gameRows.length; i++) {
    const r = gameRows[i]!;
    const homeScore = num(r.total_home_score) ?? plays.at(-1)?.homeScore ?? 0;
    const awayScore = num(r.total_away_score) ?? plays.at(-1)?.awayScore ?? 0;
    const last = plays.at(-1);
    const defenseScored = last !== undefined && (r.posteam === r.home_team ? awayScore > last.awayScore : homeScore > last.homeScore);
    if (isTry(r) && !defenseScored) {
      // Back to the play that scored (any kind: a kickoff return too), through the timeouts after it.
      const [h, a] = [last?.homeScore, last?.awayScore];
      for (let k = plays.length - 1; k >= 0 && plays[k]!.homeScore === h && plays[k]!.awayScore === a; k--) {
        plays[k]!.homeScore = homeScore;
        plays[k]!.awayScore = awayScore;
      }
      continue;
    }
    if (r.desc === "GAME") continue;
    if (isTry(r)) {
      // The defense scored on the try: ESPN sends that as its own play ("Defensive PAT Conversion", no type).
      plays.push({ type: "Play", text: "Defensive PAT Conversion", period: num(r.qtr) ?? 1, clock: str(r.time) ?? "0:00", homeScore, awayScore, start: { team: str(r.posteam), down: null, distance: null, yardsToEndzone: null }, end: { team: null, down: null, distance: null, yardsToEndzone: null } });
      rows.push(r);
      continue;
    }
    let next: Row | undefined;
    for (let j = i + 1; j < gameRows.length && !next; j++) if (hasState(gameRows[j]!)) next = gameRows[j];
    const scrimmage = hasState(r);
    plays.push({
      type: espnType(r),
      text: String(r.desc ?? ""),
      period: num(r.qtr) ?? 1,
      clock: str(r.time) ?? "0:00",
      homeScore,
      awayScore,
      start: {
        team: str(r.posteam),
        down: scrimmage ? num(r.down) : null,
        distance: scrimmage ? num(r.ydstogo) : null,
        yardsToEndzone: num(r.yardline_100),
      },
      end: next
        ? { team: str(next.posteam), down: num(next.down), distance: num(next.ydstogo), yardsToEndzone: num(next.yardline_100) }
        : { team: null, down: null, distance: null, yardsToEndzone: null },
    });
    rows.push(r);
  }
  return { plays, rows };
}

export function pearson(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i]! - mx) * (ys[i]! - my);
    sxx += (xs[i]! - mx) ** 2;
    syy += (ys[i]! - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy);
}

/** One compared play: the estimate and the official value, with what kind of play it was. */
export interface Pair {
  est: number;
  off: number;
  kind: string;
  tags: string[];
}

/** A what-if, reported but not applied to the estimator (plan 9.4: report, do not tune): the value of an offensive touchdown in place of 7. */
export interface WhatIf {
  touchdown: number;
}

export interface TeamGame {
  game: string;
  team: string;
  est: number;
  /** The estimate under the what-ifs. */
  estIf: number;
  off: number;
  /** nflverse's usual offensive total: every row with pass or rush = 1, penalties included. */
  offAll: number;
}

/** Pure: compare one game. Plays are compared where the estimator counts them (passes and rushes) and also, for the record, kicks. */
export function compareGame(game: string, gp: GamePlays, home: string, away: string, table: EpTable, whatIf: WhatIf = { touchdown: TOUCHDOWN_VALUE }): { pairs: Pair[]; ifPairs: Pair[]; kicks: Pair[]; teams: TeamGame[]; noEstimate: number } {
  const results: PlayEpa[] = estimateEpa(gp.plays, home, table);
  const ifPairs: Pair[] = [];
  const pairs: Pair[] = [];
  const kicks: Pair[] = [];
  let noEstimate = 0;
  const totals = new Map<string, TeamGame>([home, away].map((t) => [t, { game, team: t, est: 0, estIf: 0, off: 0, offAll: 0 }]));
  gp.plays.forEach((p, i) => {
    const r = gp.rows[i]!;
    const res = results[i]!;
    const off = num(r.epa);
    const team = str(r.posteam);
    if ((r.pass === 1 || r.rush === 1) && off !== null && team && totals.has(team)) totals.get(team)!.offAll += off;
    const scrimmage = (r.play_type === "pass" || r.play_type === "run" || r.play_type === "qb_spike") && off !== null;
    if (scrimmage && !(res.counts && res.epa !== null)) noEstimate++;
    if (off === null || res.epa === null) return;
    const seconds = secondsLeftInHalf(p.period, p.clock);
    const tags: string[] = [];
    const scored = p.homeScore !== (gp.plays[i - 1]?.homeScore ?? 0) || p.awayScore !== (gp.plays[i - 1]?.awayScore ?? 0);
    if (scored) tags.push(/Field Goal/.test(p.type) ? "field goal made" : r.touchdown === 1 ? "touchdown" : "other score (safety)");
    else if (p.end.team !== null && p.end.team !== p.start.team) tags.push("change of possession");
    if (seconds <= 120) tags.push("last 2 min of a half");
    if (p.start.down === 4) tags.push("4th down");
    if (res.kind === "kick") {
      kicks.push({ est: res.epa, off, kind: p.type === "Punt" ? "punt" : r.field_goal_result === "made" ? "field goal made" : "field goal missed or blocked", tags });
      return;
    }
    if (!res.counts) return;
    pairs.push({ est: res.epa, off, kind: res.kind, tags });
    const offenseTd = r.touchdown === 1 && r.td_team === r.posteam;
    const estIf = res.epa + (offenseTd ? whatIf.touchdown - TOUCHDOWN_VALUE : 0);
    ifPairs.push({ est: estIf, off, kind: res.kind, tags });
    const t = totals.get(res.offense ?? "");
    if (t) {
      t.est += res.epa;
      t.estIf += estIf;
      t.off += off;
    }
  });
  return { pairs, ifPairs, kicks, teams: [...totals.values()], noEstimate };
}

export interface Summary {
  n: number;
  correlation: number;
  mae: number;
  bias: number;
}
export function summarize(pairs: readonly Pair[]): Summary {
  const n = pairs.length;
  return {
    n,
    correlation: n > 2 ? pearson(pairs.map((p) => p.est), pairs.map((p) => p.off)) : Number.NaN,
    mae: pairs.reduce((a, p) => a + Math.abs(p.est - p.off), 0) / n,
    bias: pairs.reduce((a, p) => a + (p.est - p.off), 0) / n,
  };
}

const f = (v: number, d = 3) => (Number.isFinite(v) ? v.toFixed(d) : "n/a");
const pct = (v: number) => `${(100 * v).toFixed(1)}%`;

/** Rows for a table of play groups, worst share of total error first. */
function breakdown(pairs: readonly Pair[], groups: Array<[string, (p: Pair) => boolean]>): string[] {
  const totalError = pairs.reduce((a, p) => a + Math.abs(p.est - p.off), 0);
  return groups
    .map(([label, test]) => {
      const sub = pairs.filter(test);
      const err = sub.reduce((a, p) => a + Math.abs(p.est - p.off), 0);
      return { label, sub, err };
    })
    .filter((g) => g.sub.length > 0)
    .sort((a, b) => b.err - a.err)
    .map(({ label, sub, err }) => {
      const s = summarize(sub);
      return `| ${label} | ${s.n} | ${f(s.correlation)} | ${f(s.mae)} | ${f(s.bias)} | ${pct(err / totalError)} |`;
    });
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const season = typeof args.season === "string" ? Number(args.season) : 2025;
  const espnIds = typeof args.espn === "string" ? args.espn.split(",") : ESPN_GAMES;
  const out = join(REPO_ROOT, typeof args.out === "string" ? args.out : "docs/LIVE-MODEL.md");
  const http = createHttp();
  const assets = await listAssets(http, DATASETS.pbp.tag);

  // The table, from the seasons before the one checked, so the check is out of sample.
  const acc = new EpAccumulator();
  const tdValues: number[] = [];
  for (let s = FIRST_SEASON; s < season; s++) {
    const { rows: train } = await loadDataset(http, DATASETS.pbp, s, [...EP_COLUMNS, "epa", "touchdown", "td_team", "posteam", "play_type"], { assets });
    acc.add(train);
    // What nflverse counts an offensive touchdown as: ep + epa on the scoring snap.
    for (const r of train) {
      if (r.touchdown === 1 && r.td_team === r.posteam && (r.play_type === "pass" || r.play_type === "run") && typeof r.ep === "number" && typeof r.epa === "number") tdValues.push(r.ep + r.epa);
    }
  }
  tdValues.sort((a, b) => a - b);
  const tdValue = Math.round(tdValues[tdValues.length >> 1]! * 100) / 100;
  const table = buildEpTable(acc, [FIRST_SEASON, season - 1], new Date().toISOString());
  console.log(`Table ${FIRST_SEASON}-${season - 1}: ${table.plays} plays`);

  const { rows, file } = await loadDataset(http, DATASETS.pbp, season, PBP_COLUMNS, { assets });
  const games = new Map<string, Row[]>();
  for (const r of rows) {
    const id = String(r.game_id);
    if (!games.has(id)) games.set(id, []);
    games.get(id)!.push(r);
  }
  const pairs: Pair[] = [];
  const ifPairs: Pair[] = [];
  const kicks: Pair[] = [];
  const teams: TeamGame[] = [];
  let noEstimate = 0;
  for (const [id, g] of games) {
    g.sort((a, b) => Number(a.play_id) - Number(b.play_id));
    const c = compareGame(id, toEpaPlays(g), String(g[0]!.home_team), String(g[0]!.away_team), table, { touchdown: tdValue });
    pairs.push(...c.pairs);
    ifPairs.push(...c.ifPairs);
    kicks.push(...c.kicks);
    teams.push(...c.teams);
    noEstimate += c.noEstimate;
  }
  const all = summarize(pairs);
  const within = teams.filter((t) => Math.abs(t.est - t.off) <= TEAM_TOLERANCE).length / teams.length;
  const withinAll = teams.filter((t) => Math.abs(t.est - t.offAll) <= TEAM_TOLERANCE).length / teams.length;
  const teamMae = teams.reduce((a, t) => a + Math.abs(t.est - t.off), 0) / teams.length;
  const teamMaeAll = teams.reduce((a, t) => a + Math.abs(t.est - t.offAll), 0) / teams.length;
  const share = (ts: readonly TeamGame[], est: (t: TeamGame) => number) => ts.filter((t) => Math.abs(est(t) - t.off) <= TEAM_TOLERANCE).length / ts.length;
  const meanAbs = (ts: readonly TeamGame[], est: (t: TeamGame) => number) => ts.reduce((a, t) => a + Math.abs(est(t) - t.off), 0) / ts.length;
  const ifAll = summarize(ifPairs);
  const td2025 = rows.filter((r) => r.touchdown === 1 && r.td_team === r.posteam && (r.play_type === "pass" || r.play_type === "run") && typeof r.ep === "number" && typeof r.epa === "number").map((r) => (r.ep as number) + (r.epa as number)).sort((a, b) => a - b);
  const tdValue2025 = td2025[td2025.length >> 1]!;
  const corrOk = all.correlation >= TARGET_CORRELATION;
  const shareOk = within >= TARGET_TEAM_SHARE;
  console.log(`${games.size} games, ${all.n} plays: r ${f(all.correlation)}, MAE ${f(all.mae)}; team-games within ${TEAM_TOLERANCE}: ${pct(within)} (${pct(withinAll)} against nflverse's usual totals)`);

  // The real ESPN check: the same estimator on what the browser receives.
  const games2 = await loadDataset(http, DATASETS.games, null, ["game_id", "season", "espn", "home_team", "away_team", "home_score", "away_score"]);
  const espnLines: string[] = [];
  const espnTeams: Array<{ diff: number; diffIf: number }> = [];
  for (const id of espnIds) {
    const path = join(REPO_ROOT, "app/src/lib/espn/fixtures", `summary-${id}.json`);
    const g = games2.rows.find((r) => String(r.espn) === id);
    if (!existsSync(path) || !g) {
      espnLines.push(`| ${id} | (no fixture or no nflverse game) | | | | | | |`);
      continue;
    }
    const parsed = parseSummary(JSON.parse(readFileSync(path, "utf8")));
    if (!parsed.ok) throw new Error(`${path}: ${parsed.error}`);
    const live = normalizeSummary(parsed.value, 0)!;
    const results = estimateEpa(live.plays, live.home, table);

    const gid = String(g.game_id);
    const c = compareGame(gid, toEpaPlays((games.get(gid) ?? []).sort((a, b) => Number(a.play_id) - Number(b.play_id))), String(g.home_team), String(g.away_team), table);
    for (const team of [live.away, live.home]) {
      const est = teamEpa(results, team);
      const fromRows = c.teams.find((t) => t.team === team)!;
      // The what-if on ESPN's plays: an offensive touchdown worth tdValue.
      let estIf = 0;
      results.forEach((r, i) => {
        if (!r.counts || r.epa === null || r.offense !== team) return;
        const p = live.plays[i]!;
        const prev = live.plays[i - 1];
        const gained = team === live.home ? p.homeScore - (prev?.homeScore ?? 0) : p.awayScore - (prev?.awayScore ?? 0);
        estIf += r.epa + (gained >= 6 ? tdValue - TOUCHDOWN_VALUE : 0);
      });
      espnTeams.push({ diff: est.epa - fromRows.off, diffIf: estIf - fromRows.off });
      espnLines.push(`| ${gid} | ${team} | ${est.plays} | ${f(est.epa, 1)} | ${f(fromRows.est, 1)} | ${f(fromRows.off, 1)} | ${f(fromRows.offAll, 1)} | ${f(estIf, 1)} |`);
    }
  }
  const espnWithin = espnTeams.filter((t) => Math.abs(t.diff) <= TEAM_TOLERANCE).length;

  const groups: Array<[string, (p: Pair) => boolean]> = [
    ["pass", (p) => p.kind === "pass"],
    ["rush", (p) => p.kind === "rush"],
    ["touchdown", (p) => p.tags.includes("touchdown")],
    ["change of possession (turnover, on downs)", (p) => p.tags.includes("change of possession")],
    ["last 2 min of a half (late flag)", (p) => p.tags.includes("last 2 min of a half")],
    ["4th down", (p) => p.tags.includes("4th down")],
    ["other score (safety)", (p) => p.tags.includes("other score (safety)")],
    ["ordinary (none of the above)", (p) => p.tags.length === 0],
  ];
  const kickGroups: Array<[string, (p: Pair) => boolean]> = [
    ["punt", (p) => p.kind === "punt"],
    ["field goal made", (p) => p.kind === "field goal made"],
    ["field goal missed or blocked", (p) => p.kind === "field goal missed or blocked"],
    ["kick in the last 2 min of a half", (p) => p.tags.includes("last 2 min of a half")],
  ];
  const worstTeams = [...teams].sort((a, b) => Math.abs(b.est - b.off) - Math.abs(a.est - a.off)).slice(0, 5);
  const ep = (down: number, distance: number, yards: number) => f(expectedPoints(table, { down, distance, yardsToEndzone: yards, secondsLeftInHalf: 1800 }), 2);

  const doc = `# Live EPA: how close the estimate is

Written by \`pipeline/live-model/validate.ts\` (\`npm run ep-validate\`); rerun it to refresh. Plan 9.4 says what the estimator is and why; \`shared/epa.ts\` has its rules.

During a game the app estimates EPA from ESPN's play states with an expected-points lookup table (\`data/live/ep-table.json\`, \`docs/DATA-CONTRACT.md\` 8) and labels it "estimated". The next day nflverse's official EPA replaces it. This page measures how far apart the two are, against the targets the plan set before shipping: per-play correlation at least ${TARGET_CORRELATION}, and team game totals within ${TEAM_TOLERANCE.toFixed(1)} EPA for at least ${pct(TARGET_TEAM_SHARE).replace(".0", "")} of team-games.

## Result (${season}, run ${new Date().toISOString().slice(0, 10)})

| Measure | Target | Result | Met? |
|---|---|---|---|
| Per-play correlation | ${TARGET_CORRELATION} or more | ${f(all.correlation)} | ${corrOk ? "yes" : "**no**"} |
| Team-games within ${TEAM_TOLERANCE.toFixed(1)} EPA | ${pct(TARGET_TEAM_SHARE)} or more | ${pct(within)} (${teams.filter((t) => Math.abs(t.est - t.off) <= TEAM_TOLERANCE).length} of ${teams.length}) | ${shareOk ? "yes" : "**no**"} |
| Per-play mean absolute error | (none set) | ${f(all.mae)} EPA | |
| Per-play mean error (estimate minus official) | (none set) | ${f(all.bias)} EPA | |
| Team-game mean absolute error | (none set) | ${f(teamMae, 2)} EPA | |

${corrOk && shareOk ? "**Both targets are met.**" : "**Not every target is met. The estimator has not been tuned; what to do is Dan's call (plan 9.4: \"move to a small regression before shipping\").**"}

How it was measured:

- **Games:** all ${games.size} games of ${season} in nflverse \`${file.name}\` (updated ${file.updatedAt}), regular season and playoffs.
- **Table:** built the same way as the published one but from ${FIRST_SEASON} to ${season - 1} only (${table.plays} plays), so ${season} is out of sample. Sample values (early in a half): 1st and 10 at one's own 25 ${ep(1, 10, 75)}, at midfield ${ep(1, 10, 50)}, at the opponent's 20 ${ep(1, 10, 20)}; 1st and goal at the 1 ${ep(1, 1, 1)}.
- **Plays:** each nflverse row turned into the play ESPN would send: \`start\` from the row (\`posteam\`, \`down\`, \`ydstogo\`, \`yardline_100\`), \`end\` from the next row with a snap, the score after the play from \`total_home_score\` and \`total_away_score\`, and ESPN's play type words from \`play_type\` and \`desc\`. Extra-point and two-point rows are dropped and their points carried into the touchdown, as ESPN does; points the defense scores on a try stay a play of their own, as ESPN sends them ("Defensive PAT Conversion", seen in GB at DAL below). The ESPN check below gives the same team totals from ESPN's own plays as from these rows, so the conversion is faithful.
- **Compared:** the plays the estimator counts (passes, including sacks and scrambles, and rushes; not kneels, penalties with no play, or kicks) where nflverse has an \`epa\`: ${all.n} plays. ${noEstimate} nflverse pass or run rows got no estimate (no usable state).
- **Team-games:** a team's estimated total over those plays against nflverse's total over the same plays. Against nflverse's usual offensive total (every row with \`pass\` or \`rush\` = 1, which includes plays wiped out by penalties, which the estimator does not count) ${pct(withinAll)} are within ${TEAM_TOLERANCE.toFixed(1)}, mean absolute difference ${f(teamMaeAll, 2)}.

## Where the estimate misses

One cause stands out, and it is not the lookup table itself:

- **Touchdowns are worth less in nflverse than 7.** nflverse counts an offensive touchdown as worth about ${f(tdValue, 2)}, not 7: its EPA is that minus the EP before the snap (the median of \`ep + epa\` on ${FIRST_SEASON} to ${season - 1} touchdown plays; ${f(tdValue2025, 2)} in ${season} itself, perhaps because recent kickoff rules put the ball further up the field after a touchback). It subtracts what the other team is expected to score after the kickoff that follows. \`shared/epa.ts\` counts 7 ("no allowance for the kickoff that follows, as nflfastR"), which is not what nflfastR does. Every touchdown is overstated by about ${f(TOUCHDOWN_VALUE - tdValue, 1)}, and with two or three a team-game that alone moves the total by 2 to 4. Field goals show the same pattern (see the kicks table) but are not counted in offensive totals.

What the targets would read with touchdowns valued as nflverse does (computed here only; the estimator is **not** changed, that is Dan's call). What is left after that is spread over passes and rushes, with fourth downs and the last two minutes of a half the worst groups (table below).

| Variant | Per-play correlation | Per-play mean abs. error | Team-games within ${TEAM_TOLERANCE.toFixed(1)} | Team-game mean abs. error |
|---|---|---|---|---|
| As built | ${f(all.correlation)} | ${f(all.mae)} | ${pct(within)} | ${f(teamMae, 2)} |
| An offensive touchdown worth ${f(tdValue, 2)} | ${f(ifAll.correlation)} | ${f(ifAll.mae)} | ${pct(share(teams, (t) => t.estIf))} | ${f(meanAbs(teams, (t) => t.estIf), 2)} |

By play group, as built:

Plays the estimator counts, grouped; a play can be in several groups. Sorted by each group's share of the total absolute error. Bias is estimate minus official.

| Group | Plays | Correlation | Mean abs. error | Bias | Share of error |
|---|---|---|---|---|---|
${breakdown(pairs, groups).join("\n")}

Kicks (not part of offensive EPA or the targets, shown for the record):

| Group | Plays | Correlation | Mean abs. error | Bias | Share of kick error |
|---|---|---|---|---|---|
${breakdown(kicks, kickGroups).join("\n")}

The five team-games furthest apart:

| Game | Team | Estimated | Official (same plays) | Difference |
|---|---|---|---|---|
${worstTeams.map((t) => `| ${t.game} | ${t.team} | ${f(t.est, 1)} | ${f(t.off, 1)} | ${f(t.est - t.off, 1)} |`).join("\n")}

## Check on real ESPN data

The rows above are cleaner than what the browser gets. Here the estimator runs on real ESPN summaries of finished ${season} games (\`app/src/lib/espn/fixtures/summary-{id}.json\`, recorded with \`npm run live-fixture\`) through the app's own parser, and its team totals are set against the same game's nflverse rows. "ESPN estimate" is what the app would show; "rows estimate" is the estimator on nflverse-derived plays; "official" is nflverse on the plays the estimator counts; "official, usual" is nflverse's usual total; "ESPN, touchdown at ${f(tdValue, 2)}" is the ESPN estimate with the what-if above.

| Game | Team | ESPN plays counted | ESPN estimate | Rows estimate | Official | Official, usual | ESPN, touchdown at ${f(tdValue, 2)} |
|---|---|---|---|---|---|---|---|
${espnLines.join("\n")}

${espnTeams.length ? `As built, ${espnWithin} of ${espnTeams.length} ESPN team totals are within ${TEAM_TOLERANCE.toFixed(1)} EPA of the official total on the same plays (mean absolute difference ${f(espnTeams.reduce((a, t) => a + Math.abs(t.diff), 0) / espnTeams.length, 2)}); with touchdowns at ${f(tdValue, 2)}, ${espnTeams.filter((t) => Math.abs(t.diffIf) <= TEAM_TOLERANCE).length} of ${espnTeams.length} (mean absolute difference ${f(espnTeams.reduce((a, t) => a + Math.abs(t.diffIf), 0) / espnTeams.length, 2)}).` : "No ESPN fixtures were found."}
`;
  if (args["dry-run"]) console.log(doc);
  else {
    writeFileAtomic(out, doc);
    console.log(`Wrote ${out}`);
  }
}
