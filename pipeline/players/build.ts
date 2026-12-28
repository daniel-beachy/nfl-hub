import {
  FIRST_PLAYER_SEASON, METRIC_BY_ID, METRIC_IDS, PASS_DEPTHS, PASS_SIDES, PLAYERS_SCHEMA_VERSION, POSITION_GROUPS, QUALIFY, RUN_GAPS, WEEKLY_METRIC_IDS,
  leagueSchema, playerLeadersSchema, playerSeasonSchema, teamSeasonSchema,
  type League, type LeaderRow, type LeaderTable, type MetricId, type MetricValues, type PassCell, type PassZones, type PlayerLeaders, type PlayerSeason,
  type PlayerSeasonType, type PositionGroup, type RunCell, type RunZones, type SeasonType, type TeamSeason, type TeamSeasonType, type WeeklyLine, type Zones,
} from "../../shared/players.ts";
import { isTeamId, type TeamId } from "../../shared/teams.ts";
import type { Row } from "../nflverse/read.ts";
import { buildPlays, type PlaysOutput } from "./plays.ts";
import { classifyPlay, flag, get, n0, num, receiverOf, receiverScored, runnerScored, roundTo, runGapIndex, rusherOf, sideOf, st, str } from "./rows.ts";

// Player analytics for one season (plan 10.1, M3-1): nflverse rows in, the season's files
// out (shared/players.ts, docs/DATA-CONTRACT.md 10). Pure: no I/O, every file validated
// against its schema before it is returned. pipeline/players/stage.ts loads and writes.
//
// Counting stats come from `stats_player` (the official box score, so they match Pro Football
// Reference); efficiency, shares and zones come from play-by-play; NGS, PFR, FTN and snap
// counts add their own metrics when available, and are simply absent when not.

/** Columns read from each input. The stage adds the ones a dataset does not already require. */
export const PBP_COLUMNS = [
  "game_id", "play_id", "season_type", "week", "posteam", "play_type", "pass", "qb_scramble", "sack", "two_point_attempt",
  "passer_id", "rusher_id", "receiver_id", "qb_epa", "epa", "success", "cpoe", "air_yards", "yards_gained", "complete_pass",
  "interception", "pass_touchdown", "rush_touchdown", "pass_location", "run_location", "run_gap",
  // For the play lists (plays.ts).
  "qtr", "time", "down", "ydstogo", "yardline_100", "defteam", "yards_after_catch", "passing_yards", "receiving_yards", "rushing_yards",
  "passer_player_id", "receiver_player_id", "rusher_player_id",
] as const;
export const STATS_COLUMNS = [
  "player_id", "player_display_name", "position", "position_group", "headshot_url", "season", "week", "season_type", "game_id", "team", "opponent_team",
  "completions", "attempts", "passing_yards", "passing_tds", "passing_interceptions", "sacks_suffered", "sack_yards_lost", "sack_fumbles_lost",
  "carries", "rushing_yards", "rushing_tds", "rushing_first_downs", "rushing_fumbles_lost",
  "receptions", "targets", "receiving_yards", "receiving_tds", "receiving_first_downs", "receiving_fumbles_lost", "receiving_air_yards", "receiving_yards_after_catch",
] as const;
export const PLAYERS_COLUMNS = ["gsis_id", "display_name", "espn_id", "pfr_id", "position", "position_group", "headshot"] as const;

export interface SeasonInputs {
  season: number;
  pbp: readonly Row[];
  stats: readonly Row[];
  /** players.parquet: ESPN and PFR ids, and a fallback position and headshot. */
  players: readonly Row[];
  /** Each optional input is null when it could not be loaded or does not cover the season. */
  ngs: { passing: readonly Row[]; receiving: readonly Row[]; rushing: readonly Row[] } | null;
  pfr: { pass: readonly Row[]; rush: readonly Row[]; rec: readonly Row[] } | null;
  ftn: readonly Row[] | null;
  snaps: readonly Row[] | null;
  sources: PlayerLeaders["sources"];
  generatedAt: string;
}

export interface SeasonOutput {
  leaders: PlayerLeaders;
  league: League;
  players: PlayerSeason[];
  teams: TeamSeason[];
  /** Play lists: one per player file, one per team file, and the Leaders strips. */
  plays: PlaysOutput;
}

// ---------------------------------------------------------------- small helpers

const div = (a: number, b: number): number | undefined => (b > 0 ? a / b : undefined);
/** Box score rows in game order: the regular season by week, then the playoffs. */
const gameOrder = (a: Row, b: Row) => (st(a.season_type) === st(b.season_type) ? n0(a.week) - n0(b.week) : st(a.season_type) === "reg" ? -1 : 1);

/** Weeks in the regular season: 17 in 2020, 18 since. */
export const regularSeasonWeeks = (season: number) => (season <= 2020 ? 17 : 18);

/** NFL passer rating, each part held between 0 and 2.375. */
export function passerRating(comp: number, att: number, yds: number, td: number, int: number): number | undefined {
  if (att <= 0) return undefined;
  const clamp = (x: number) => Math.min(2.375, Math.max(0, x));
  const a = clamp((comp / att - 0.3) * 5);
  const b = clamp((yds / att - 3) * 0.25);
  const c = clamp((td / att) * 20);
  const d = clamp(2.375 - (int / att) * 25);
  return ((a + b + c + d) / 6) * 100;
}

// ---------------------------------------------------------------- zones

const depthOf = (air: number | null) => (air === null ? null : air < 0 ? "behind" : air < 10 ? "short" : air < 20 ? "medium" : "deep");
/** Cell index 0..11, depth-major (behind-left, behind-middle, ... deep-right), or null. */
const passCellIndex = (r: Row): number | null => {
  const d = depthOf(num(r.air_yards));
  const s = sideOf(str(r.pass_location));
  return d === null || s === null ? null : PASS_DEPTHS.indexOf(d) * 3 + PASS_SIDES.indexOf(s);
};
interface PassAcc { att: number; comp: number; yards: number; td: number; int: number; epa: number }
interface RunAcc { carries: number; yards: number; td: number; epa: number; success: number }
interface ZoneAcc { pass: PassAcc[]; passUnknown: number; run: RunAcc[]; runUnknown: number }
const newPass = (): PassAcc => ({ att: 0, comp: 0, yards: 0, td: 0, int: 0, epa: 0 });
const newRun = (): RunAcc => ({ carries: 0, yards: 0, td: 0, epa: 0, success: 0 });
const newZones = (): ZoneAcc => ({ pass: Array.from({ length: 12 }, newPass), passUnknown: 0, run: Array.from({ length: 7 }, newRun), runUnknown: 0 });

function addPass(z: ZoneAcc, r: Row, role: "passer" | "receiver" = "passer"): void {
  const i = passCellIndex(r);
  if (i === null) {
    z.passUnknown++;
    return;
  }
  const c = z.pass[i]!;
  c.att++;
  c.comp += flag(r.complete_pass) ? 1 : 0;
  c.yards += n0(r.yards_gained);
  c.td += (role === "passer" ? flag(r.pass_touchdown) : receiverScored(r)) ? 1 : 0;
  c.int += flag(r.interception) ? 1 : 0;
  c.epa += n0(r.epa);
}
function addRun(z: ZoneAcc, r: Row): void {
  const i = runGapIndex(r);
  if (i === null) {
    z.runUnknown++;
    return;
  }
  const c = z.run[i]!;
  c.carries++;
  c.yards += n0(r.yards_gained);
  c.td += runnerScored(r) ? 1 : 0;
  c.epa += n0(r.epa);
  c.success += flag(r.success) ? 1 : 0;
}

const r3 = (v: number | undefined) => (v === undefined ? null : roundTo(v, 3));
const r2 = (v: number) => roundTo(v, 2);

function zoneones(cells: PassAcc[], unknown: number, league: PassAcc[]): PassZones {
  return {
    cells: cells.map((c, i): PassCell => {
      const l = league[i]!;
      return {
        depth: PASS_DEPTHS[Math.floor(i / 3)]!, side: PASS_SIDES[i % 3]!,
        att: c.att, comp: c.comp, yards: c.yards, td: c.td, int: c.int, epa: r2(c.epa),
        compPct: r3(div(c.comp, c.att)), yardsPerAtt: r3(div(c.yards, c.att)), epaPerAtt: r3(div(c.epa, c.att)),
        league: { att: l.att, compPct: r3(div(l.comp, l.att)), yardsPerAtt: r3(div(l.yards, l.att)), epaPerAtt: r3(div(l.epa, l.att)) },
      };
    }),
    unknown,
  };
}
function runZones(cells: RunAcc[], unknown: number, league: RunAcc[]): RunZones {
  return {
    cells: cells.map((c, i): RunCell => {
      const l = league[i]!;
      return {
        gap: RUN_GAPS[i]!,
        carries: c.carries, yards: c.yards, td: c.td, epa: r2(c.epa),
        yardsPerCarry: r3(div(c.yards, c.carries)), epaPerCarry: r3(div(c.epa, c.carries)), successRate: r3(div(c.success, c.carries)),
        league: { carries: l.carries, yardsPerCarry: r3(div(l.yards, l.carries)), epaPerCarry: r3(div(l.epa, l.carries)), successRate: r3(div(l.success, l.carries)) },
      };
    }),
    unknown,
  };
}

// ---------------------------------------------------------------- play-by-play accumulation

interface PbpAcc {
  db: number; dbEpa: number; dbSucc: number;
  cpoeSum: number; cpoeN: number; aimedSum: number; aimedN: number; airN: number; deep: number; scr: number; scrYds: number;
  runs: number; runEpa: number; runSucc: number; runExpl: number; runStuff: number;
  tgt: number; tgtEpa: number; tgtSucc: number; tgtAirSum: number; tgtAirN: number;
  // FTN-charted subsets (denominators count only plays FTN charted)
  fDb: number; pa: number; paEpa: number; noPa: number; noPaEpa: number; screen: number; oop: number; blitzed: number;
  fAtt: number; intWorthy: number; fTgt: number; catchable: number; contested: number; created: number;
  /** `zone` holds his passing (as passer) and rushing (as rusher) cells, `recZ` his cells as a target. */
  zone: ZoneAcc; recZ: ZoneAcc;
}
const newPbp = (): PbpAcc => ({
  db: 0, dbEpa: 0, dbSucc: 0, cpoeSum: 0, cpoeN: 0, aimedSum: 0, aimedN: 0, airN: 0, deep: 0, scr: 0, scrYds: 0,
  runs: 0, runEpa: 0, runSucc: 0, runExpl: 0, runStuff: 0, tgt: 0, tgtEpa: 0, tgtSucc: 0, tgtAirSum: 0, tgtAirN: 0,
  fDb: 0, pa: 0, paEpa: 0, noPa: 0, noPaEpa: 0, screen: 0, oop: 0, blitzed: 0, fAtt: 0, intWorthy: 0, fTgt: 0, catchable: 0, contested: 0, created: 0,
  zone: newZones(), recZ: newZones(),
});

interface FtnFlags { pa: boolean; screen: boolean; oop: boolean; blitz: boolean; intWorthy: boolean; catchable: boolean; contested: boolean; created: boolean }

function addPlay(a: PbpAcc, r: Row, role: "passer" | "receiver" | "rusher", ftn: FtnFlags | undefined, zones: boolean): void {
  const epa = n0(r.epa);
  const success = flag(r.success) ? 1 : 0;
  if (role === "passer") {
    const qbEpa = num(r.qb_epa) ?? epa;
    a.db++;
    a.dbEpa += qbEpa;
    a.dbSucc += success;
    if (flag(r.qb_scramble)) {
      a.scr++;
      a.scrYds += n0(r.yards_gained);
    }
    if (ftn) {
      a.fDb++;
      if (ftn.pa) {
        a.pa++;
        a.paEpa += qbEpa;
      } else {
        a.noPa++;
        a.noPaEpa += qbEpa;
      }
      if (ftn.screen) a.screen++;
      if (ftn.oop) a.oop++;
      if (ftn.blitz) a.blitzed++;
    }
    if (r.play_type === "pass" && !flag(r.sack)) {
      const cpoe = num(r.cpoe);
      if (cpoe !== null) {
        a.cpoeSum += cpoe;
        a.cpoeN++;
      }
      const air = num(r.air_yards);
      if (air !== null) {
        a.airN++;
        if (air >= 20) a.deep++;
        // A throwaway has air yards but no target, so it has no place in the average depth of target.
        if (receiverOf(r) !== null) {
          a.aimedSum += air;
          a.aimedN++;
        }
      }
      if (ftn) {
        a.fAtt++;
        if (ftn.intWorthy) a.intWorthy++;
      }
      if (zones) addPass(a.zone, r);
    }
  } else if (role === "receiver") {
    a.tgt++;
    a.tgtEpa += epa;
    a.tgtSucc += success;
    const air = num(r.air_yards);
    if (air !== null) {
      a.tgtAirSum += air;
      a.tgtAirN++;
    }
    if (ftn) {
      a.fTgt++;
      if (ftn.catchable) a.catchable++;
      if (ftn.contested) a.contested++;
      if (ftn.created) a.created++;
    }
    if (zones) addPass(a.recZ, r, "receiver");
  } else {
    a.runs++;
    a.runEpa += epa;
    a.runSucc += success;
    const y = n0(r.yards_gained);
    if (y >= 10) a.runExpl++;
    if (y <= 0) a.runStuff++;
    if (zones) addRun(a.zone, r);
  }
}

// ---------------------------------------------------------------- box score accumulation

const BOX = [
  "completions", "attempts", "passing_yards", "passing_tds", "passing_interceptions", "sacks_suffered", "sack_yards_lost", "sack_fumbles_lost",
  "carries", "rushing_yards", "rushing_tds", "rushing_first_downs", "rushing_fumbles_lost",
  "receptions", "targets", "receiving_yards", "receiving_tds", "receiving_first_downs", "receiving_fumbles_lost", "receiving_air_yards", "receiving_yards_after_catch",
] as const;
type BoxAcc = Record<(typeof BOX)[number], number> & { games: number };
const newBox = (): BoxAcc => Object.fromEntries([...BOX.map((k) => [k, 0]), ["games", 0]]) as BoxAcc;
function addBox(b: BoxAcc, r: Row): void {
  b.games++;
  for (const k of BOX) b[k] += n0(r[k]);
  // nflverse stores sack yards as a negative number; ours are yards lost, positive.
  b.sack_yards_lost += Math.abs(n0(r.sack_yards_lost)) - n0(r.sack_yards_lost);
}

/** Team totals in the games a player played, for shares. */
interface ShareAcc { teamTgt: number; teamAir: number; teamRuns: number }
interface SnapAcc { snaps: number; teamSnaps: number }

// ---------------------------------------------------------------- metrics

interface MetricInputs {
  box?: BoxAcc;
  pbp?: PbpAcc;
  shares?: ShareAcc;
  snaps?: SnapAcc;
  ngs?: MetricValues;
  pfr?: MetricValues;
  ftn: boolean;
  /** Games played when more than the box score rows show (a game with snaps but no statistic). */
  gamesPlayed?: number;
  /** Team level: no shares, and receiving is the same plays as passing so it is left out. */
  team?: boolean;
}

/** Every metric that has a value, rounded to its decimals. Exported for tests. */
export function computeMetrics(i: MetricInputs): MetricValues {
  const m: Partial<Record<MetricId, number | undefined>> = {};
  const b = i.box;
  const p = i.pbp;
  const passing = (b && (b.attempts > 0 || b.sacks_suffered > 0)) || (p && p.db > 0);
  // Yards without a carry or a target are a teammate's play, handed on with a lateral.
  const rushing = (b && (b.carries > 0 || b.rushing_yards !== 0)) || (p && p.runs > 0);
  const receiving = !i.team && ((b && (b.targets > 0 || b.receiving_yards !== 0)) || (p && p.tgt > 0));

  if (b) {
    m.games = Math.max(b.games, i.gamesPlayed ?? 0);
    if (passing) {
      Object.assign(m, {
        attempts: b.attempts, completions: b.completions, passYards: b.passing_yards, passTd: b.passing_tds, interceptions: b.passing_interceptions,
        sacks: b.sacks_suffered, sackYards: b.sack_yards_lost,
        compPct: div(b.completions, b.attempts), yardsPerAttempt: div(b.passing_yards, b.attempts),
        anyPerAttempt: div(b.passing_yards + 20 * b.passing_tds - 45 * b.passing_interceptions - b.sack_yards_lost, b.attempts + b.sacks_suffered),
        passerRating: passerRating(b.completions, b.attempts, b.passing_yards, b.passing_tds, b.passing_interceptions),
        tdRate: div(b.passing_tds, b.attempts), intRate: div(b.passing_interceptions, b.attempts), sackRate: div(b.sacks_suffered, b.attempts + b.sacks_suffered),
      });
    }
    if (rushing) {
      Object.assign(m, { carries: b.carries, rushYards: b.rushing_yards, rushTd: b.rushing_tds, rushFirstDowns: b.rushing_first_downs, yardsPerCarry: div(b.rushing_yards, b.carries) });
    }
    if (receiving) {
      Object.assign(m, {
        targets: b.targets, receptions: b.receptions, recYards: b.receiving_yards, recTd: b.receiving_tds, recFirstDowns: b.receiving_first_downs,
        catchRate: div(b.receptions, b.targets), yardsPerReception: div(b.receiving_yards, b.receptions), yardsPerTarget: div(b.receiving_yards, b.targets),
        airYards: b.receiving_air_yards, yac: b.receiving_yards_after_catch, yacPerReception: div(b.receiving_yards_after_catch, b.receptions),
        racr: b.receiving_air_yards > 0 ? b.receiving_yards / b.receiving_air_yards : undefined,
      });
    }
    if (passing || rushing || receiving) m.fumblesLost = b.rushing_fumbles_lost + (i.team ? 0 : b.receiving_fumbles_lost) + b.sack_fumbles_lost;
  }
  if (p) {
    m.epaTotal = p.dbEpa + p.runEpa + (i.team ? 0 : p.tgtEpa);
    if (p.db > 0) {
      Object.assign(m, {
        dropbacks: p.db, passEpa: p.dbEpa, epaPerDropback: p.dbEpa / p.db, dropbackSuccess: p.dbSucc / p.db,
        cpoe: div(p.cpoeSum, p.cpoeN), adot: div(p.aimedSum, p.aimedN), deepRate: div(p.deep, p.airN), scrambles: p.scr, scrambleYards: p.scrYds,
      });
      if (i.ftn) {
        Object.assign(m, {
          playActionRate: div(p.pa, p.fDb), epaPerPlayAction: div(p.paEpa, p.pa), epaPerNonPlayAction: div(p.noPaEpa, p.noPa),
          screenRate: div(p.screen, p.fDb), outOfPocketRate: div(p.oop, p.fDb), blitzedRate: div(p.blitzed, p.fDb), intWorthyRate: div(p.intWorthy, p.fAtt),
        });
      }
    }
    if (p.runs > 0) {
      Object.assign(m, {
        designedRuns: p.runs, rushEpa: p.runEpa, epaPerCarry: p.runEpa / p.runs, rushSuccess: p.runSucc / p.runs,
        explosiveRunRate: p.runExpl / p.runs, stuffRate: p.runStuff / p.runs,
      });
      if (i.shares) m.carryShare = div(p.runs, i.shares.teamRuns);
    }
    if (p.tgt > 0 && !i.team) {
      Object.assign(m, { recEpa: p.tgtEpa, epaPerTarget: p.tgtEpa / p.tgt, recSuccess: p.tgtSucc / p.tgt, adotTarget: div(p.tgtAirSum, p.tgtAirN) });
      if (i.shares) {
        const ts = div(p.tgt, i.shares.teamTgt);
        const as = div(p.tgtAirSum, i.shares.teamAir);
        Object.assign(m, { targetShare: ts, airYardsShare: as, wopr: ts !== undefined && as !== undefined ? 1.5 * ts + 0.7 * as : undefined });
      }
      if (i.ftn) Object.assign(m, { catchableRate: div(p.catchable, p.fTgt), contestedRate: div(p.contested, p.fTgt), createdReceptions: p.fTgt > 0 ? p.created : undefined });
    }
  }
  if (i.snaps && i.snaps.snaps > 0) {
    m.offenseSnaps = i.snaps.snaps;
    m.snapShare = div(i.snaps.snaps, i.snaps.teamSnaps);
  }
  // NGS and PFR are season totals already worked out per player; keep only the groups he has.
  for (const extra of [i.ngs, i.pfr]) {
    if (!extra) continue;
    for (const [id, v] of Object.entries(extra) as [MetricId, number][]) {
      const g = METRIC_BY_ID[id].group;
      if ((g === "passing" && passing) || (g === "rushing" && rushing) || (g === "receiving" && receiving)) m[id] = v;
    }
  }
  const out: MetricValues = {};
  for (const id of METRIC_IDS) {
    const v = m[id];
    if (v === undefined || !Number.isFinite(v)) continue;
    out[id] = roundTo(v, METRIC_BY_ID[id].decimals);
  }
  return out;
}

// ---------------------------------------------------------------- NGS and PFR season values

/** NGS per player and season type: the regular-season total row (week 0), or for the playoffs a volume-weighted mean of the weekly rows. Exported for tests. */
export function ngsValues(ngs: NonNullable<SeasonInputs["ngs"]>, season: number): Map<string, MetricValues> {
  const out = new Map<string, MetricValues>();
  const put = (id: string, type: SeasonType, v: MetricValues) => Object.assign(get(out, `${id}|${type}`, () => ({})), v);
  type Spec = { rows: readonly Row[]; weight: string; fields: [MetricId, string, number][]; sums?: [MetricId, string][] };
  const specs: Spec[] = [
    { rows: ngs.passing, weight: "attempts", fields: [["timeToThrow", "avg_time_to_throw", 1], ["aggressiveness", "aggressiveness", 0.01], ["airYardsToSticks", "avg_air_yards_to_sticks", 1]] },
    { rows: ngs.receiving, weight: "targets", fields: [["separation", "avg_separation", 1], ["cushion", "avg_cushion", 1]] },
    { rows: ngs.receiving, weight: "receptions", fields: [["yacOverExpected", "avg_yac_above_expectation", 1]] },
    {
      rows: ngs.rushing, weight: "rush_attempts",
      fields: [["rushOverExpectedRate", "rush_pct_over_expected", 1], ["eightBoxRate", "percent_attempts_gte_eight_defenders", 0.01], ["timeToLos", "avg_time_to_los", 1]],
      sums: [["ryoe", "rush_yards_over_expected"]],
    },
  ];
  for (const s of specs) {
    const post = new Map<string, { w: number; acc: Record<string, number>; sums: Record<string, number> }>();
    for (const r of s.rows) {
      const id = str(r.player_gsis_id);
      if (!id || r.season !== season) continue;
      if (r.season_type === "REG" && r.week === 0) {
        const v: MetricValues = {};
        for (const [mid, col, scale] of s.fields) {
          const x = num(r[col]);
          if (x !== null) v[mid] = x * scale;
        }
        for (const [mid, col] of s.sums ?? []) {
          const x = num(r[col]);
          if (x !== null) v[mid] = x;
        }
        if (s.sums) {
          const att = num(r[s.weight]);
          if (v.ryoe !== undefined && att) v.ryoePerCarry = v.ryoe / att;
        }
        put(id, "reg", v);
      } else if (r.season_type === "POST") {
        const w = n0(r[s.weight]);
        if (w <= 0) continue;
        const a = get(post, id, () => ({ w: 0, acc: {} as Record<string, number>, sums: {} as Record<string, number> }));
        a.w += w;
        for (const [mid, col, scale] of s.fields) {
          const x = num(r[col]);
          if (x !== null) a.acc[mid] = (a.acc[mid] ?? 0) + x * scale * w;
        }
        for (const [mid, col] of s.sums ?? []) a.sums[mid] = (a.sums[mid] ?? 0) + n0(r[col]);
      }
    }
    for (const [id, a] of post) {
      const v: MetricValues = {};
      for (const [mid, total] of Object.entries(a.acc)) v[mid as MetricId] = total / a.w;
      for (const [mid, total] of Object.entries(a.sums)) v[mid as MetricId] = total;
      if (v.ryoe !== undefined) v.ryoePerCarry = v.ryoe / a.w;
      put(id, "post", v);
    }
  }
  return out;
}

/** PFR regular-season values per gsis id. A traded player's rows are summed (or a "2TM" total row is used when PFR gives one). Exported for tests. */
export function pfrValues(pfr: NonNullable<SeasonInputs["pfr"]>, players: readonly Row[], season: number): Map<string, MetricValues> {
  const gsisByPfr = new Map<string, string>();
  for (const p of players) {
    const pfrId = str(p.pfr_id);
    const gsis = str(p.gsis_id);
    if (pfrId && gsis) gsisByPfr.set(pfrId, gsis);
  }
  const grouped = (rows: readonly Row[], teamCol: string) => {
    const by = new Map<string, Row[]>();
    for (const r of rows) {
      const id = str(r.pfr_id);
      if (id && r.season === season) get(by, id, () => []).push(r);
    }
    const out = new Map<string, Row[]>();
    for (const [id, rs] of by) {
      const gsis = gsisByPfr.get(id);
      if (!gsis) continue;
      const total = rs.filter((r) => /^\d+TM$/.test(String(r[teamCol])));
      out.set(gsis, total.length ? total.slice(0, 1) : rs);
    }
    return out;
  };
  const sum = (rs: Row[], col: string) => rs.reduce((t, r) => t + n0(r[col]), 0);
  const weighted = (rs: Row[], col: string, w: string) => {
    let tw = 0;
    let t = 0;
    for (const r of rs) {
      const x = num(r[col]);
      const ww = n0(r[w]);
      if (x === null || ww <= 0) continue;
      t += x * ww;
      tw += ww;
    }
    return div(t, tw);
  };
  const out = new Map<string, MetricValues>();
  const put = (id: string, v: Partial<Record<MetricId, number | undefined>>) => {
    const target: MetricValues = get(out, id, (): MetricValues => ({}));
    for (const [k, x] of Object.entries(v)) if (x !== undefined && Number.isFinite(x)) target[k as MetricId] = x;
  };
  for (const [id, rs] of grouped(pfr.pass, "team")) {
    const att = sum(rs, "pass_attempts");
    const aimed = att - sum(rs, "throwaways") - sum(rs, "spikes");
    const pressure = weighted(rs, "pressure_pct", "pass_attempts");
    put(id, {
      // PFR can count more pressures than dropbacks for a man with two of them (150% for Aaron Rodgers in 2023): no share at all.
      pressureRate: pressure === undefined || pressure > 100 ? undefined : pressure / 100,
      badThrowRate: div(sum(rs, "bad_throws"), aimed), onTargetRate: div(sum(rs, "on_tgt_throws"), aimed),
      pocketTime: weighted(rs, "pocket_time", "pass_attempts"), throwaways: sum(rs, "throwaways"), receiverDrops: sum(rs, "drops"),
    });
  }
  for (const [id, rs] of grouped(pfr.rush, "tm")) {
    const att = sum(rs, "att");
    put(id, { yardsBeforeContact: div(sum(rs, "ybc"), att), yardsAfterContact: div(sum(rs, "yac"), att), brokenTacklesRush: att > 0 ? sum(rs, "brk_tkl") : undefined });
  }
  for (const [id, rs] of grouped(pfr.rec, "tm")) {
    const tgt = sum(rs, "tgt");
    put(id, { drops: tgt > 0 ? sum(rs, "drop") : undefined, dropRate: div(sum(rs, "drop"), tgt), brokenTacklesRec: tgt > 0 ? sum(rs, "brk_tkl") : undefined, ratingWhenTargeted: weighted(rs, "rat", "tgt") });
  }
  return out;
}

// ---------------------------------------------------------------- percentiles and averages

/**
 * The share of the others in `pool` who are worse than `v`, 0 to 100: what "Better than 40%" on a
 * player's page says. Equals are not beaten, so of 11 men with no touchdown each is better than
 * nobody. Only someone ahead of everyone else is at 100. Exported for tests.
 */
export function percentileOf(pool: readonly number[], v: number, lowerIsBetter = false): number {
  if (pool.length <= 1) return 50;
  const worse = pool.filter((x) => (lowerIsBetter ? x > v : x < v)).length;
  const others = pool.length - 1;
  return worse === others ? 100 : Math.min(99, Math.round((100 * worse) / others));
}

// ---------------------------------------------------------------- the season build

interface PlayerMeta { name: string; positionGroup: PositionGroup; position: string | null; headshot: string | null }

const isGroup = (v: string | null): v is PositionGroup => v !== null && (POSITION_GROUPS as readonly string[]).includes(v);

export function buildSeason(inp: SeasonInputs): SeasonOutput {
  const { season } = inp;
  if (season < FIRST_PLAYER_SEASON) throw new Error(`Players start in ${FIRST_PLAYER_SEASON}; asked for ${season}`);
  const ftnOn = inp.ftn !== null;

  // Who: QBs, RBs, WRs and TEs with a box score row this season. Position and name from
  // their latest row; players.parquet fills gaps.
  const directory = new Map(inp.players.map((p) => [String(p.gsis_id), p]));
  const stats = inp.stats.filter((r) => r.season === season && str(r.player_id) && (r.season_type === "REG" || r.season_type === "POST"));
  const latestRow = new Map<string, Row>();
  for (const r of stats) {
    const id = r.player_id as string;
    const prev = latestRow.get(id);
    if (!prev || gameOrder(r, prev) >= 0) latestRow.set(id, r);
  }
  const meta = new Map<string, PlayerMeta>();
  for (const [id, r] of latestRow) {
    const dir = directory.get(id);
    const group = str(r.position_group) ?? str(dir?.position_group);
    if (!isGroup(group)) continue;
    meta.set(id, {
      name: str(r.player_display_name) ?? str(dir?.display_name) ?? id,
      positionGroup: group,
      position: str(r.position) ?? str(dir?.position),
      headshot: str(r.headshot_url) ?? str(dir?.headshot),
    });
  }

  // Box score accumulators: season, season by team, and each game.
  const boxSeason = new Map<string, BoxAcc>(); // id|type
  const boxTeam = new Map<string, BoxAcc>(); // id|type|team
  const teamBox = new Map<string, BoxAcc>(); // team|type
  const teamsOf = new Map<string, TeamId[]>(); // id|type -> teams in order
  const gamesOf = new Map<string, Row[]>(); // id -> stats rows (each a game)
  for (const r of stats) {
    const id = r.player_id as string;
    const team = str(r.team);
    if (!team || !isTeamId(team)) continue;
    const type = st(r.season_type);
    addBox(get(teamBox, `${team}|${type}`, newBox), r);
    if (!meta.has(id)) continue;
    addBox(get(boxSeason, `${id}|${type}`, newBox), r);
    addBox(get(boxTeam, `${id}|${type}|${team}`, newBox), r);
    get(gamesOf, id, () => []).push(r);
  }
  for (const rows of gamesOf.values()) rows.sort(gameOrder);
  for (const [id, rows] of gamesOf) {
    for (const r of rows) {
      const list = get(teamsOf, `${id}|${st(r.season_type)}`, () => []);
      const team = r.team as TeamId;
      if (!list.includes(team)) list.push(team);
    }
  }
  // Team games per season type (a team's game count, not a player's).
  for (const [key, b] of teamBox) b.games = new Set(stats.filter((r) => `${String(r.team)}|${st(r.season_type)}` === key).map((r) => String(r.game_id))).size;

  // FTN flags by play.
  const ftnByPlay = new Map<string, FtnFlags>();
  for (const f of inp.ftn ?? []) {
    ftnByPlay.set(`${String(f.nflverse_game_id)}|${String(f.nflverse_play_id)}`, {
      pa: flag(f.is_play_action), screen: flag(f.is_screen_pass), oop: flag(f.is_qb_out_of_pocket), blitz: n0(f.n_blitzers) > 0,
      intWorthy: flag(f.is_interception_worthy), catchable: flag(f.is_catchable_ball), contested: flag(f.is_contested_ball), created: flag(f.is_created_reception),
    });
  }

  // Play-by-play accumulators.
  const pSeason = new Map<string, PbpAcc>(); // id|type
  const pTeam = new Map<string, PbpAcc>(); // id|type|team
  const pGame = new Map<string, PbpAcc>(); // game|id
  const teamPbp = new Map<string, PbpAcc>(); // team|type (the whole offense; zones as passer and rusher)
  const gameTeam = new Map<string, ShareAcc>(); // game|team
  const leagueZ = new Map<SeasonType, ZoneAcc>();
  const weeksByType = new Map<SeasonType, Set<number>>();
  const sides = new Map<string, { week: number; type: SeasonType; opponent: TeamId }>(); // game|team
  for (const r of inp.pbp) {
    const [offense, defense] = [str(r.posteam), str(r.defteam)];
    if (offense && defense && isTeamId(offense) && isTeamId(defense)) {
      const at = { week: n0(r.week), type: st(r.season_type) };
      get(sides, `${String(r.game_id)}|${offense}`, () => ({ ...at, opponent: defense }));
      get(sides, `${String(r.game_id)}|${defense}`, () => ({ ...at, opponent: offense }));
    }
    const c = classifyPlay(r);
    if (!c) continue;
    const team = str(r.posteam);
    if (!team || !isTeamId(team)) continue;
    const type = st(r.season_type);
    get(weeksByType, type, () => new Set()).add(n0(r.week));
    const game = String(r.game_id);
    const ftn = ftnByPlay.get(`${game}|${String(r.play_id)}`);
    const t = get(teamPbp, `${team}|${type}`, newPbp);
    const lz = get(leagueZ, type, newZones);
    const g = get(gameTeam, `${game}|${team}`, () => ({ teamTgt: 0, teamAir: 0, teamRuns: 0 }));
    const credit = (id: string, role: "passer" | "receiver" | "rusher") => {
      if (!meta.has(id)) return;
      addPlay(get(pSeason, `${id}|${type}`, newPbp), r, role, ftn, true);
      addPlay(get(pTeam, `${id}|${type}|${team}`, newPbp), r, role, ftn, false);
      addPlay(get(pGame, `${game}|${id}`, newPbp), r, role, ftn, false);
    };
    if (c.dropback) {
      addPlay(t, r, "passer", ftn, true);
      credit(r.passer_id as string, "passer");
      if (c.attempt) addPass(lz, r);
    }
    if (c.target) {
      g.teamTgt++;
      g.teamAir += num(r.air_yards) ?? 0;
      credit(receiverOf(r)!, "receiver");
    }
    if (c.run) {
      addPlay(t, r, "rusher", ftn, true);
      g.teamRuns++;
      addRun(lz, r);
      credit(rusherOf(r)!, "rusher");
    }
  }
  const throughWeek = (type: SeasonType) => Math.max(0, ...(weeksByType.get(type) ?? []));

  // Snap counts: per game, the player's snaps and the team's (its busiest player's).
  const snapGame = new Map<string, { snaps: number; team: string }>(); // game|id
  const teamSnapGame = new Map<string, number>(); // game|team
  const snapGamesOf = new Map<string, Map<string, Set<string>>>(); // id|type -> team -> games with an offensive snap
  for (const s of inp.snaps ?? []) {
    const id = str(s.gsis_id);
    const team = str(s.team);
    const snaps = n0(s.offense_snaps);
    if (!id || !team || snaps <= 0) continue;
    snapGame.set(`${String(s.game_id)}|${id}`, { snaps, team });
    get(get(snapGamesOf, `${id}|${s.game_type === "REG" ? "reg" : "post"}`, () => new Map()), team, () => new Set()).add(String(s.game_id));
    const k = `${String(s.game_id)}|${team}`;
    teamSnapGame.set(k, Math.max(teamSnapGame.get(k) ?? 0, snaps));
  }

  // Shares and snaps over a set of a player's games.
  const sharesFor = (games: Iterable<string>): ShareAcc => {
    const s = { teamTgt: 0, teamAir: 0, teamRuns: 0 };
    for (const key of games) {
      const g = gameTeam.get(key);
      if (!g) continue;
      s.teamTgt += g.teamTgt;
      s.teamAir += g.teamAir;
      s.teamRuns += g.teamRuns;
    }
    return s;
  };
  /** Games with a box score row or an offensive snap (one with snaps and no statistic counts too), each with the team he played it for, as "game|team"; for one team or all of them. */
  const playedFor = (id: string, type: SeasonType, statGames: Row[], team?: string): Set<string> => {
    const all = new Map(statGames.map((r) => [String(r.game_id), String(r.team)]));
    for (const [tm, set] of snapGamesOf.get(`${id}|${type}`) ?? []) if (team === undefined || tm === team) for (const g of set) if (!all.has(g)) all.set(g, tm);
    return new Set([...all].map(([g, tm]) => `${g}|${tm}`));
  };
  const playedGames = (id: string, type: SeasonType, statGames: Row[], team?: string): Set<string> => new Set([...playedFor(id, type, statGames, team)].map((k) => k.split("|")[0]!));
  const gamesPlayed = (id: string, type: SeasonType, statGames: Row[], team?: string) => playedGames(id, type, statGames, team).size;
  const snapsFor = (id: string, games: Iterable<string>): SnapAcc | undefined => {
    if (!inp.snaps) return undefined;
    const s = { snaps: 0, teamSnaps: 0 };
    for (const game of games) {
      const mine = snapGame.get(`${game}|${id}`);
      const team = mine && teamSnapGame.get(`${game}|${mine.team}`);
      if (!mine || !team) continue;
      s.snaps += mine.snaps;
      s.teamSnaps += team;
    }
    return s;
  };

  const ngs = inp.ngs ? ngsValues(inp.ngs, season) : new Map<string, MetricValues>();
  const pfr = inp.pfr ? pfrValues(inp.pfr, inp.players, season) : new Map<string, MetricValues>();

  // League zones (the baseline every cell carries).
  const leagueZones = (type: SeasonType) => leagueZ.get(type) ?? newZones();
  const zonesOf = (a: PbpAcc | undefined, type: SeasonType): Zones => {
    if (!a) return {};
    const l = leagueZones(type);
    const z: Zones = {};
    const passAtt = a.zone.pass.reduce((t, c) => t + c.att, 0) + a.zone.passUnknown;
    const recAtt = a.recZ.pass.reduce((t, c) => t + c.att, 0) + a.recZ.passUnknown;
    const runs = a.zone.run.reduce((t, c) => t + c.carries, 0) + a.zone.runUnknown;
    if (passAtt > 0) z.passing = zoneones(a.zone.pass, a.zone.passUnknown, l.pass);
    if (recAtt > 0) z.receiving = zoneones(a.recZ.pass, a.recZ.passUnknown, l.pass);
    if (runs > 0) z.rushing = runZones(a.zone.run, a.zone.runUnknown, l.run);
    return z;
  };

  // Each player's season-type record (before percentiles).
  const types: SeasonType[] = ["reg", "post"];
  const scaleOf = (type: SeasonType) =>
    type === "reg" ? Math.min(1, throughWeek("reg") / regularSeasonWeeks(season)) : Math.min(1, (weeksByType.get("post")?.size ?? 0) / regularSeasonWeeks(season));
  const bar = (type: SeasonType, g: PositionGroup) => roundTo(QUALIFY[g].full * scaleOf(type), 1);
  const records = new Map<string, PlayerSeasonType>(); // id|type
  for (const [id, m] of meta) {
    for (const type of types) {
      const box = boxSeason.get(`${id}|${type}`);
      if (!box) continue;
      const games = (gamesOf.get(id) ?? []).filter((r) => st(r.season_type) === type);
      const pbp = pSeason.get(`${id}|${type}`);
      const ngsV = ngs.get(`${id}|${type}`);
      const pfrV = type === "reg" ? pfr.get(id) : undefined;
      const metrics = computeMetrics({ box, pbp, shares: sharesFor(playedFor(id, type, games)), snaps: snapsFor(id, playedGames(id, type, games)), ngs: ngsV, pfr: pfrV, ftn: ftnOn, gamesPlayed: gamesPlayed(id, type, games) });
      const teams = teamsOf.get(`${id}|${type}`)!;
      const q = QUALIFY[m.positionGroup];
      records.set(`${id}|${type}`, {
        team: teams.at(-1)!, teams, qualified: (metrics[q.metric] ?? 0) >= bar(type, m.positionGroup) && bar(type, m.positionGroup) > 0,
        metrics, percentiles: null, zones: zonesOf(pbp, type),
      });
    }
  }

  // Percentiles (regular season, qualified, same position group) and averages for crosshairs.
  const tables = new Map<SeasonType, LeaderTable>();
  for (const type of types) {
    const keys = [...records.keys()].filter((k) => k.endsWith(`|${type}`));
    if (keys.length === 0) continue;
    const averages = { QB: {}, RB: {}, WR: {}, TE: {} } as LeaderTable["averages"];
    for (const g of POSITION_GROUPS) {
      const pool = keys.filter((k) => meta.get(k.split("|")[0]!)!.positionGroup === g && records.get(k)!.qualified).map((k) => records.get(k)!);
      for (const id of METRIC_IDS) {
        const values = pool.map((r) => r.metrics[id]).filter((v): v is number => v !== undefined).sort((a, b) => a - b);
        if (values.length === 0) continue;
        averages[g][id] = roundTo(values.reduce((t, v) => t + v, 0) / values.length, METRIC_BY_ID[id].decimals);
        if (type !== "reg") continue;
        const better = METRIC_BY_ID[id].higherIsBetter;
        for (const r of pool) {
          const v = r.metrics[id];
          // Alone with a number (the one running back who threw), he has nobody to be compared with.
          if (v === undefined || values.length < 2) continue;
          r.percentiles ??= {};
          r.percentiles[id] = percentileOf(values, v, better === false);
        }
      }
      for (const r of pool) if (type === "reg") r.percentiles ??= {};
    }
    const rows: LeaderRow[] = keys.map((k) => {
      const id = k.split("|")[0]!;
      const m = meta.get(id)!;
      const r = records.get(k)!;
      return { id, name: m.name, positionGroup: m.positionGroup, position: m.position, team: r.team, headshot: m.headshot, qualified: r.qualified, metrics: r.metrics };
    });
    rows.sort((a, b) => a.positionGroup.localeCompare(b.positionGroup) || (b.metrics.epaTotal ?? -1e9) - (a.metrics.epaTotal ?? -1e9) || a.id.localeCompare(b.id));
    tables.set(type, {
      throughWeek: throughWeek(type), qualifyScale: roundTo(scaleOf(type), 3),
      qualify: { QB: bar(type, "QB"), RB: bar(type, "RB"), WR: bar(type, "WR"), TE: bar(type, "TE") },
      averages, rows,
    });
  }
  if (!tables.has("reg")) throw new Error(`${season}: no regular-season player rows`);

  const available = METRIC_IDS.filter((id) => [...records.values()].some((r) => r.metrics[id] !== undefined));
  const leaders = playerLeadersSchema.parse({
    schemaVersion: PLAYERS_SCHEMA_VERSION, season, generatedAt: inp.generatedAt, sources: inp.sources, available,
    reg: tables.get("reg")!, post: tables.get("post") ?? null,
  } satisfies PlayerLeaders);

  const leagueOf = (type: SeasonType) => {
    const l = leagueZones(type);
    return { passing: zoneones(l.pass, l.passUnknown, l.pass), rushing: runZones(l.run, l.runUnknown, l.run) };
  };
  const league = leagueSchema.parse({
    schemaVersion: PLAYERS_SCHEMA_VERSION, season, generatedAt: inp.generatedAt, reg: leagueOf("reg"), post: leagueZ.has("post") ? leagueOf("post") : null,
  } satisfies League);

  // Player files.
  const playerFiles: PlayerSeason[] = [];
  for (const [id, m] of meta) {
    const reg = records.get(`${id}|reg`) ?? null;
    const post = records.get(`${id}|post`) ?? null;
    if (!reg && !post) continue;
    const weeks: WeeklyLine[] = [];
    for (const r of gamesOf.get(id) ?? []) {
      const team = str(r.team);
      const opp = str(r.opponent_team);
      if (!team || !opp || !isTeamId(team) || !isTeamId(opp)) continue;
      const game = String(r.game_id);
      const box = newBox();
      addBox(box, r);
      const all = computeMetrics({ box, pbp: pGame.get(`${game}|${id}`), shares: sharesFor([`${game}|${String(r.team)}`]), snaps: snapsFor(id, [game]), ftn: false });
      const metrics: MetricValues = {};
      for (const k of WEEKLY_METRIC_IDS) if (all[k] !== undefined) metrics[k] = all[k];
      weeks.push({ week: n0(r.week), seasonType: st(r.season_type), gameId: game, team, opponent: opp, metrics });
    }
    // A game with offensive snaps and no statistic is a game he played, so it has a line too.
    for (const type of types) {
      for (const [team, games] of snapGamesOf.get(`${id}|${type}`) ?? []) {
        for (const game of games) {
          const at = sides.get(`${game}|${team}`);
          if (!at || !isTeamId(team) || !records.has(`${id}|${type}`) || weeks.some((w) => w.gameId === game)) continue;
          weeks.push({ week: at.week, seasonType: type, gameId: game, team, opponent: at.opponent, metrics: computeMetrics({ snaps: snapsFor(id, [game]), ftn: false }) });
        }
      }
    }
    weeks.sort((a, b) => (a.seasonType === b.seasonType ? a.week - b.week : a.seasonType === "reg" ? -1 : 1));
    playerFiles.push(playerSeasonSchema.parse({
      schemaVersion: PLAYERS_SCHEMA_VERSION, season, generatedAt: inp.generatedAt, id, name: m.name, positionGroup: m.positionGroup, position: m.position, headshot: m.headshot,
      reg, post, weeks,
    } satisfies PlayerSeason));
  }

  // Team files.
  const teamFiles: TeamSeason[] = [];
  const teamIds = new Set([...teamBox.keys()].map((k) => k.split("|")[0] as TeamId));
  for (const team of [...teamIds].sort()) {
    const part = (type: SeasonType): TeamSeasonType | null => {
      const tb = teamBox.get(`${team}|${type}`);
      const tp = teamPbp.get(`${team}|${type}`);
      if (!tb || !tp) return null;
      const players = [...meta].flatMap(([id, m]) => {
        const box = boxTeam.get(`${id}|${type}|${team}`);
        if (!box) return [];
        const games = (gamesOf.get(id) ?? []).filter((r) => st(r.season_type) === type && r.team === team);
        const metrics = computeMetrics({ box, pbp: pTeam.get(`${id}|${type}|${team}`), shares: sharesFor(playedFor(id, type, games, team)), snaps: snapsFor(id, playedGames(id, type, games, team)), ftn: false, gamesPlayed: gamesPlayed(id, type, games, team) });
        return [{ id, name: m.name, positionGroup: m.positionGroup, headshot: m.headshot, metrics }];
      });
      players.sort((a, b) => POSITION_GROUPS.indexOf(a.positionGroup) - POSITION_GROUPS.indexOf(b.positionGroup) || (b.metrics.epaTotal ?? -1e9) - (a.metrics.epaTotal ?? -1e9) || a.id.localeCompare(b.id));
      const l = leagueZones(type);
      return {
        metrics: computeMetrics({ box: tb, pbp: tp, ftn: ftnOn, team: true }),
        players,
        zones: { passing: zoneones(tp.zone.pass, tp.zone.passUnknown, l.pass), rushing: runZones(tp.zone.run, tp.zone.runUnknown, l.run) },
      };
    };
    const reg = part("reg");
    const post = part("post");
    if (!reg && !post) continue;
    teamFiles.push(teamSeasonSchema.parse({ schemaVersion: PLAYERS_SCHEMA_VERSION, season, generatedAt: inp.generatedAt, team, reg, post } satisfies TeamSeason));
  }

  // Names for everyone a play can mention, whatever his position.
  const people = new Map<string, { name: string; positionGroup: PositionGroup | null }>();
  for (const [id, r] of latestRow) {
    const m = meta.get(id);
    people.set(id, { name: m?.name ?? str(r.player_display_name) ?? str(directory.get(id)?.display_name) ?? id, positionGroup: m?.positionGroup ?? null });
  }
  const plays = buildPlays({
    season, generatedAt: inp.generatedAt, pbp: inp.pbp, people, players: playerFiles.map((p) => p.id), teams: teamFiles.map((t) => t.team),
    nameOf: (id) => str(directory.get(id)?.display_name) ?? id,
    qualified: (id, type) => records.get(`${id}|${type}`)?.qualified ?? false, hasPost: leaders.post !== null,
  });

  return { leaders, league, players: playerFiles, teams: teamFiles, plays };
}
