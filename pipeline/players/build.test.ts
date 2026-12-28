import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Row } from "../nflverse/read.ts";
import { buildSeason, passerRating, percentileOf, type SeasonInputs } from "./build.ts";
import { classifyPlay } from "./rows.ts";
import { mergeIndex, seasonUnchanged, writeSeason } from "./stage.ts";

// Synthetic rows (shape only) pin the rules of plan 10.1: which plays count as what, box
// score versus play-by-play metrics, shares in games played, zones and their league
// baseline, qualification scaled by weeks played, percentiles, team splits for a traded
// player, the optional inputs, and the index merge.

const QB = "00-0000001";
const WR = "00-0000002";
const RB = "00-0000003";
const TRADED = "00-0000004";

const play = (o: Record<string, unknown>): Row => ({
  game_id: "2025_01_BUF_KC", play_id: 1, season_type: "REG", week: 1, posteam: "KC", play_type: "pass", pass: 1, qb_scramble: 0, sack: 0, two_point_attempt: 0,
  passer_id: QB, rusher_id: null, receiver_id: WR, qb_epa: null, epa: 0.5, success: 1, cpoe: 10, air_yards: 5, yards_gained: 8, complete_pass: 1,
  interception: 0, pass_touchdown: 0, rush_touchdown: 0, pass_location: "left", run_location: null, run_gap: null, ...o,
}) as Row;
const run = (o: Record<string, unknown>) => play({ play_type: "run", pass: 0, passer_id: null, receiver_id: null, rusher_id: RB, air_yards: null, cpoe: null, complete_pass: 0, pass_location: null, run_location: "left", run_gap: "end", ...o });

const stat = (id: string, week: number, o: Record<string, unknown>): Row => ({
  player_id: id, player_display_name: `P${id.slice(-1)}`, position: null, position_group: "WR", headshot_url: null, season: 2025, week, season_type: "REG",
  game_id: week === 1 ? "2025_01_BUF_KC" : "2025_02_KC_DEN", team: "KC", opponent_team: week === 1 ? "BUF" : "DEN",
  completions: 0, attempts: 0, passing_yards: 0, passing_tds: 0, passing_interceptions: 0, sacks_suffered: 0, sack_yards_lost: 0, sack_fumbles_lost: 0,
  carries: 0, rushing_yards: 0, rushing_tds: 0, rushing_first_downs: 0, rushing_fumbles_lost: 0,
  receptions: 0, targets: 0, receiving_yards: 0, receiving_tds: 0, receiving_first_downs: 0, receiving_fumbles_lost: 0, receiving_air_yards: 0, receiving_yards_after_catch: 0, ...o,
}) as Row;

const pbp: Row[] = [
  play({ play_id: 1 }), // complete, short left, to WR
  play({ play_id: 2, receiver_id: "00-0000008", complete_pass: 0, yards_gained: 0, epa: -0.5, success: 0, air_yards: 25, pass_location: "right" }), // deep right incompletion to someone else
  play({ play_id: 3, sack: 1, receiver_id: null, epa: -2, success: 0, air_yards: null, cpoe: null, complete_pass: 0, pass_location: null }), // sack: a dropback, not an attempt
  play({ play_id: 4, play_type: "run", qb_scramble: 1, receiver_id: null, epa: 1, air_yards: null, cpoe: null, complete_pass: 0, pass_location: null, yards_gained: 12 }), // scramble
  play({ play_id: 5, two_point_attempt: 1, epa: -1 }), // never counted
  play({ play_id: 6, play_type: "no_play", epa: 3 }), // penalty: never counted
  run({ play_id: 7, epa: 0.2, yards_gained: 11 }), // left end, explosive
  run({ play_id: 8, epa: -0.4, success: 0, yards_gained: 0, run_location: "middle", run_gap: null }), // middle, stuffed
  run({ play_id: 9, epa: 0.1, yards_gained: 3, rusher_id: TRADED }), // the traded player's run for KC
  run({ play_id: 10, game_id: "2025_02_KC_DEN", week: 2, posteam: "DEN", epa: 0.3, yards_gained: 4, rusher_id: TRADED, run_location: "right", run_gap: "guard" }), // and for DEN
];

const stats: Row[] = [
  stat(QB, 1, { position_group: "QB", position: "QB", completions: 1, attempts: 2, passing_yards: 8, sacks_suffered: 1, sack_yards_lost: -7, carries: 1, rushing_yards: 12 }),
  stat(WR, 1, { targets: 1, receptions: 1, receiving_yards: 8, receiving_air_yards: 5, receiving_yards_after_catch: 3 }),
  stat(RB, 1, { position_group: "RB", carries: 2, rushing_yards: 11 }),
  stat(TRADED, 1, { position_group: "RB", carries: 1, rushing_yards: 3 }),
  stat(TRADED, 2, { position_group: "RB", carries: 1, rushing_yards: 4, team: "DEN", opponent_team: "KC" }),
  stat("00-0000009", 1, { position_group: "OL" }), // not a QB, RB, WR or TE: no file
];

const base = (o: Partial<SeasonInputs> = {}): SeasonInputs => ({
  season: 2025, pbp, stats, players: [{ gsis_id: WR, pfr_id: "WrxxAa00", espn_id: "123", display_name: "P2", position: "WR", position_group: "WR", headshot: null }],
  ngs: null, pfr: null, ftn: null, snaps: null,
  sources: { pbp: "u", stats_player: "u", ngs: null, pfr: null, ftn: null, snaps: null }, generatedAt: "2026-12-20T00:00:00.000Z", ...o,
});

describe("classifyPlay", () => {
  it("counts sacks and scrambles as dropbacks, never as attempts or runs; drops tries and penalties", () => {
    expect(classifyPlay(pbp[2]!)).toMatchObject({ dropback: true, attempt: false, target: false });
    expect(classifyPlay(pbp[3]!)).toMatchObject({ dropback: true, run: false });
    expect(classifyPlay(pbp[4]!)).toBeNull();
    expect(classifyPlay(pbp[5]!)).toBeNull();
  });
});

describe("passerRating and percentileOf", () => {
  it("caps every part, so a perfect line is 158.3", () => {
    expect(passerRating(20, 20, 400, 6, 0)!.toFixed(1)).toBe("158.3");
    expect(passerRating(0, 0, 0, 0, 0)).toBeUndefined();
  });
  it("is the share of the others who are worse, so equals are not beaten (Z1-4)", () => {
    expect(percentileOf([1, 2, 3], 3)).toBe(100);
    expect(percentileOf([1, 2, 3], 1)).toBe(0);
    expect(percentileOf([1, 2, 2, 3], 2)).toBe(33);
    // 11 of 111 receivers without a touchdown beat nobody; 89 of 111 without a lost fumble beat the 22 with one.
    const touchdowns = [...Array.from({ length: 11 }, () => 0), ...Array.from({ length: 100 }, (_, i) => i + 1)];
    expect(percentileOf(touchdowns, 0)).toBe(0);
    const fumbles = [...Array.from({ length: 89 }, () => 0), ...Array.from({ length: 22 }, () => 1)];
    expect([percentileOf(fumbles, 0, true), percentileOf(fumbles, 1, true)]).toEqual([20, 0]);
    // Only the one ahead of everybody is at 100, however many there are.
    expect(percentileOf([...Array.from({ length: 398 }, () => 0), 1, 1], 1)).toBe(99);
  });
});

describe("buildSeason", () => {
  const out = buildSeason(base());
  const file = (id: string) => out.players.find((p) => p.id === id)!;

  it("writes QBs, RBs, WRs and TEs only", () => {
    expect(out.players.map((p) => p.id).sort()).toEqual([QB, WR, RB, TRADED].sort());
  });
  it("takes counting stats from the box score and efficiency from play-by-play", () => {
    const m = file(QB).reg!.metrics;
    expect(m).toMatchObject({ attempts: 2, completions: 1, sacks: 1, sackYards: 7, dropbacks: 4, scrambles: 1, scrambleYards: 12, compPct: 0.5, sackRate: 0.333 });
    expect(m.epaPerDropback).toBeCloseTo((0.5 - 0.5 - 2 + 1) / 4, 3);
    expect(m.cpoe).toBe(10); // the sack has none
    expect(m.adot).toBe(15); // (5 + 25) / 2
    expect(m.deepRate).toBe(0.5);
    expect(m.anyPerAttempt).toBeCloseTo((8 - 7) / 3, 2);
    expect(m.designedRuns).toBeUndefined(); // a scramble is not a designed run
  });
  it("leaves out metrics with no value and groups a player has no volume in", () => {
    const m = file(WR).reg!.metrics;
    expect(m.attempts).toBeUndefined();
    expect(m.snapShare).toBeUndefined(); // no snap counts loaded
    expect(m.timeToThrow).toBeUndefined();
  });
  it("computes shares over the team's plays in the games he played", () => {
    expect(file(WR).reg!.metrics).toMatchObject({ targets: 1, targetShare: 0.5, airYardsShare: 0.167, recEpa: 0.5 });
    expect(file(RB).reg!.metrics).toMatchObject({ designedRuns: 2, carryShare: 0.667, explosiveRunRate: 0.5, stuffRate: 0.5, rushSuccess: 0.5 });
  });
  it("puts plays in zone cells with the league's value for the same cell", () => {
    const passing = file(QB).reg!.zones.passing!;
    const shortLeft = passing.cells.find((c) => c.depth === "short" && c.side === "left")!;
    expect(shortLeft).toMatchObject({ att: 1, comp: 1, yards: 8, compPct: 1, league: { att: 1, compPct: 1 } });
    expect(passing.cells.find((c) => c.depth === "deep" && c.side === "right")).toMatchObject({ att: 1, comp: 0, compPct: 0 });
    expect(passing.cells.reduce((t, c) => t + c.att, 0)).toBe(2);
    const rushing = file(RB).reg!.zones.rushing!;
    expect(rushing.cells.map((c) => c.carries)).toEqual([1, 0, 0, 1, 0, 0, 0]);
    expect(rushing.cells[0]!.league.carries).toBe(2); // the traded player's run went left end too
    expect(out.league.reg.rushing.cells.map((c) => c.carries)).toEqual([2, 0, 0, 1, 1, 0, 0]);
    expect(file(WR).reg!.zones.receiving!.cells.find((c) => c.depth === "short" && c.side === "left")!.att).toBe(1);
  });
  it("scales the qualifying bar by weeks played and gives percentiles to qualified players only", () => {
    expect(out.leaders.reg.throughWeek).toBe(2);
    expect(out.leaders.reg.qualify.QB).toBeCloseTo(100 * 2 / 18, 1);
    expect(out.leaders.reg.rows.find((r) => r.id === QB)!.qualified).toBe(false);
    expect(file(QB).reg!.percentiles).toBeNull();
    expect(out.leaders.post).toBeNull();
  });
  it("compares nobody with himself alone (Z1-4)", () => {
    const weeks = Array.from({ length: 20 }, () => 0);
    const many = buildSeason(base({ stats: stats.map((s) => (s.position_group === "RB" ? { ...s, carries: 100, ...(s.player_id === RB && { attempts: 1, completions: 1, passing_yards: 5 }) } : s)), pbp: [...pbp, ...weeks.map((_, i) => run({ play_id: 100 + i }))] }));
    const pool = many.leaders.reg.rows.filter((r) => r.positionGroup === "RB" && r.qualified);
    expect(pool.length).toBeGreaterThan(1);
    for (const r of pool) {
      const p = many.players.find((x) => x.id === r.id)!.reg!;
      for (const id of Object.keys(p.metrics) as (keyof typeof p.metrics)[]) {
        const others = pool.filter((o) => o.id !== r.id && o.metrics[id] !== undefined).length;
        expect(p.percentiles![id] !== undefined, `${r.id} ${id}`).toBe(others > 0);
      }
    }
    expect(pool.some((r) => Object.keys(r.metrics).length > Object.keys(many.players.find((x) => x.id === r.id)!.reg!.percentiles!).length)).toBe(true);
  });
  it("splits a traded player by team and lists both teams in order", () => {
    const p = file(TRADED);
    expect(p.reg).toMatchObject({ team: "DEN", teams: ["KC", "DEN"] });
    expect(p.weeks.map((w) => [w.week, w.team, w.opponent])).toEqual([[1, "KC", "BUF"], [2, "DEN", "KC"]]);
    const kc = out.teams.find((t) => t.team === "KC")!.reg!;
    expect(kc.players.find((x) => x.id === TRADED)!.metrics).toMatchObject({ games: 1, carries: 1, designedRuns: 1 });
    expect(kc.metrics).toMatchObject({ dropbacks: 4, designedRuns: 3 });
    expect(kc.metrics.targets).toBeUndefined(); // the same plays as passing
    expect(out.teams.find((t) => t.team === "DEN")!.reg!.players.map((x) => x.id)).toEqual([TRADED]);
  });
  it("adds NGS, PFR, FTN and snap counts when given, and counts a snap-only game as played", () => {
    const withAll = buildSeason(base({
      ngs: { passing: [], rushing: [], receiving: [{ season: 2025, season_type: "REG", week: 0, player_gsis_id: WR, targets: 1, receptions: 1, avg_separation: 3.1, avg_cushion: 6, avg_yac_above_expectation: 1.2 }] },
      pfr: { pass: [], rush: [], rec: [{ season: 2025, pfr_id: "WrxxAa00", tm: "KC", tgt: 1, drop: 0, brk_tkl: 1, rat: 100 }] },
      ftn: [{ nflverse_game_id: "2025_01_BUF_KC", nflverse_play_id: 1, is_play_action: true, is_catchable_ball: true, is_contested_ball: false, is_created_reception: false, n_blitzers: 0 }],
      snaps: [
        { game_id: "2025_01_BUF_KC", game_type: "REG", gsis_id: WR, team: "KC", offense_snaps: 30 },
        { game_id: "2025_01_BUF_KC", game_type: "REG", gsis_id: QB, team: "KC", offense_snaps: 60 },
        { game_id: "2025_02_KC_DEN", game_type: "REG", gsis_id: WR, team: "KC", offense_snaps: 2 },
      ],
    }));
    const wr = withAll.players.find((p) => p.id === WR)!;
    expect(wr.reg!.metrics).toMatchObject({ separation: 3.1, yacOverExpected: 1.2, drops: 0, dropRate: 0, ratingWhenTargeted: 100, catchableRate: 1, contestedRate: 0, offenseSnaps: 32, games: 2 });
    expect(wr.reg!.metrics.snapShare).toBeCloseTo(32 / 62, 3);
    expect(withAll.players.find((p) => p.id === QB)!.reg!.metrics).toMatchObject({ playActionRate: 1, epaPerPlayAction: 0.5 }); // rates count only the plays FTN charted (one here)
  });
  it("shares are over every game he played, also one with snaps and no statistic (B10)", () => {
    // KC throws 10 passes in each of two games. WR gets 5 of them in the first; in the second he plays 40 snaps without a target.
    const OTHER = "00-0000008";
    const throws = (game_id: string, week: number, own: number) => Array.from({ length: 10 }, (_, i) => play({ game_id, week, play_id: week * 100 + i, receiver_id: i < own ? WR : OTHER, air_yards: 10 }));
    const o = buildSeason(base({
      pbp: [...throws("2025_01_BUF_KC", 1, 5), ...throws("2025_02_KC_DEN", 2, 0)],
      stats: [stat(QB, 1, { position_group: "QB", attempts: 10 }), stat(QB, 2, { position_group: "QB", attempts: 10 }), stat(WR, 1, { targets: 5, receptions: 5, receiving_yards: 40 })],
      snaps: [
        { game_id: "2025_01_BUF_KC", game_type: "REG", gsis_id: WR, team: "KC", offense_snaps: 40 },
        { game_id: "2025_02_KC_DEN", game_type: "REG", gsis_id: WR, team: "KC", offense_snaps: 40 },
      ],
    }));
    const wr = o.players.find((p) => p.id === WR)!;
    expect(wr.reg!.metrics).toMatchObject({ games: 2, targetShare: 0.25, airYardsShare: 0.25 });
    expect(wr.reg!.metrics.wopr).toBeCloseTo(1.5 * 0.25 + 0.7 * 0.25, 3);
    expect(o.teams.find((t) => t.team === "KC")!.reg!.players.find((p) => p.id === WR)!.metrics).toMatchObject({ games: 2, targetShare: 0.25 });
    // Week by week he keeps the share of the week he was thrown to.
    expect(wr.weeks[0]!.metrics.targetShare).toBe(0.5);
  });
  it("credits a target to the league's id, not to the one worked out from a shared short name (QA-M3-1)", () => {
    // Two D.Johnsons on one team: receiver_id says TRADED for both men's targets.
    const fixed = buildSeason(base({ pbp: [...pbp, play({ play_id: 11, receiver_id: TRADED, receiver_player_id: RB }), run({ play_id: 12, rusher_id: TRADED, rusher_player_id: RB })] }));
    const m = (id: string) => fixed.players.find((p) => p.id === id)!.reg!;
    expect(m(RB).metrics).toMatchObject({ epaPerTarget: 0.5, designedRuns: 3 });
    expect(m(RB).zones.receiving!.cells.reduce((t, c) => t + c.att, 0)).toBe(1);
    expect(m(TRADED).metrics.epaPerTarget).toBeUndefined();
    expect(m(TRADED).metrics.designedRuns).toBe(2);
  });
  it("gives a touchdown after a lateral to nobody's target, but keeps it for the passer (QA-M3-2)", () => {
    const scored = (own: number) => {
      const o = buildSeason(base({ pbp: [...pbp, play({ play_id: 11, pass_touchdown: 1, yardline_100: 21, yards_gained: 21, receiving_yards: own })] }));
      const td2 = (id: string, k: "passing" | "receiving") => o.players.find((p) => p.id === id)!.reg!.zones[k]!.cells.reduce((t, c) => t + c.td, 0);
      return [td2(QB, "passing"), td2(WR, "receiving")];
    };
    expect(scored(21)).toEqual([1, 1]);
    expect(scored(1)).toEqual([1, 0]);
  });
  it("gives a touchdown after a lateral to nobody's run (Z1-6)", () => {
    const scored = (own: number) => {
      const o = buildSeason(base({ pbp: [...pbp, run({ play_id: 11, rush_touchdown: 1, yardline_100: 13, yards_gained: 13, rushing_yards: own })] }));
      return o.players.find((p) => p.id === RB)!.reg!.zones.rushing!.cells.reduce((t, c) => t + c.td, 0);
    };
    expect([scored(13), scored(1)]).toEqual([1, 0]);
  });
  it("leaves out a pressure rate above 100% (Z1-11)", () => {
    const rate = (pct: number) => buildSeason(base({ players: [{ ...base().players[0]!, gsis_id: QB, pfr_id: "QbxxAa00" }], pfr: { pass: [{ pfr_id: "QbxxAa00", season: 2025, team: "KC", pass_attempts: 2, pressure_pct: pct }], rush: [], rec: [] } })).players.find((p) => p.id === QB)!.reg!.metrics.pressureRate;
    expect([rate(50), rate(100), rate(150)]).toEqual([0.5, 1, undefined]);
  });
  it("has a weekly line for a game with snaps and no statistic (QA-M3-6)", () => {
    const withSnaps = buildSeason(base({
      pbp: pbp.map((r) => ({ ...r, qtr: 1, down: 1, ydstogo: 10, yardline_100: 50, defteam: r.game_id === "2025_01_BUF_KC" ? "BUF" : "KC" }) as Row),
      snaps: [
        { game_id: "2025_01_BUF_KC", game_type: "REG", gsis_id: WR, team: "KC", offense_snaps: 30 },
        { game_id: "2025_02_KC_DEN", game_type: "REG", gsis_id: WR, team: "KC", offense_snaps: 2 },
      ],
    }));
    const wr = withSnaps.players.find((p) => p.id === WR)!;
    expect(wr.reg!.metrics.games).toBe(2);
    expect(wr.weeks.map((w) => [w.week, w.team, w.opponent])).toEqual([[1, "KC", "BUF"], [2, "KC", "DEN"]]);
    expect(wr.weeks[1]!.metrics).toEqual({ offenseSnaps: 2, snapShare: 1 });
  });
  it("keeps yards from a lateral in a week with no target (QA-M3-8)", () => {
    const lateral = buildSeason(base({ stats: [...stats, stat(WR, 2, { receiving_yards: 80, receiving_tds: 1 })] }));
    const wr = lateral.players.find((p) => p.id === WR)!;
    expect(wr.reg!.metrics).toMatchObject({ targets: 1, recYards: 88, recTd: 1 });
    expect(wr.weeks[1]!.metrics).toMatchObject({ targets: 0, recYards: 80, recTd: 1 });
  });
  it("leaves throwaways out of the average depth of target (QA-M3-13)", () => {
    const away = buildSeason(base({ pbp: [...pbp, play({ play_id: 11, receiver_id: null, air_yards: -10, complete_pass: 0 })] }));
    expect(away.players.find((p) => p.id === QB)!.reg!.metrics.adot).toBe(15);
  });
  it("refuses a season before 2020 and a season with no regular-season rows", () => {
    expect(() => buildSeason(base({ season: 2019 }))).toThrow(/2020/);
    expect(() => buildSeason(base({ stats: [] }))).toThrow(/no regular-season/);
  });
});

describe("writing and the index", () => {
  const root = mkdtempSync(join(tmpdir(), "players-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const out = buildSeason(base());

  it("swaps a season in whole and notices when a rebuild changes nothing but times", () => {
    expect(seasonUnchanged(root, out)).toBe(false);
    writeSeason(root, out);
    expect(JSON.parse(readFileSync(join(root, "2025", "players", `${QB}.json`), "utf8")).id).toBe(QB);
    const later = buildSeason(base({ generatedAt: "2026-12-21T00:00:00.000Z", sources: { ...base().sources, pbp: "v" } }));
    expect(seasonUnchanged(root, later)).toBe(true);
    expect(seasonUnchanged(root, buildSeason(base({ pbp: pbp.slice(0, 2) })))).toBe(false);
  });
  it("replaces rebuilt seasons in the index and keeps the others", () => {
    const first = mergeIndex(undefined, new Map([[2025, out]]), new Map([[WR, "123"]]), "2026-12-20T00:00:00.000Z");
    expect(first.players.find((p) => p.id === WR)).toMatchObject({ espnId: "123", seasons: { "2025": ["KC"] } });
    const prev = { ...first, players: first.players.map((p) => ({ ...p, seasons: { ...p.seasons, "2024": ["BUF" as const] } })) };
    const again = mergeIndex(prev, new Map([[2025, out]]), new Map(), "2026-12-21T00:00:00.000Z");
    expect(again.players.find((p) => p.id === TRADED)!.seasons).toEqual({ "2024": ["BUF"], "2025": ["KC", "DEN"] });
    expect(again.seasons).toEqual([2024, 2025]);
  });
});
