import { describe, expect, it } from "vitest";
import { passPlay, playsFileSchema, runPlay, yardEntries } from "../../shared/players.ts";
import type { TeamId } from "../../shared/teams.ts";
import type { Row } from "../nflverse/read.ts";
import { buildPlays, yardCounts, type PlaysInputs } from "./plays.ts";

// Made-up rows (shape only) pin which plays are listed, what each tuple holds, what is
// counted as left out, and the strips.

const QB = "00-0000001";
const WR = "00-0000002";
const RB = "00-0000003";
const TACKLE = "00-0000004";

const play = (o: Record<string, unknown>): Row => ({
  game_id: "2025_02_BUF_KC", play_id: 1, season_type: "REG", week: 2, posteam: "KC", defteam: "BUF", play_type: "pass", pass: 1, qb_scramble: 0, sack: 0, two_point_attempt: 0,
  qtr: 1, time: "12:34", down: 1, ydstogo: 10, yardline_100: 75,
  passer_id: QB, passer_player_id: QB, rusher_id: null, rusher_player_id: null, receiver_id: WR, receiver_player_id: WR,
  epa: 0.456, air_yards: 5, yards_gained: 8, passing_yards: 8, receiving_yards: 8, rushing_yards: null, yards_after_catch: 3, complete_pass: 1,
  interception: 0, pass_touchdown: 0, rush_touchdown: 0, pass_location: "left", run_location: null, run_gap: null, ...o,
}) as Row;
const miss = { complete_pass: 0, yards_gained: 0, passing_yards: null, receiving_yards: null, yards_after_catch: null, epa: -0.5 };
const run = (o: Record<string, unknown>) => play({
  play_type: "run", pass: 0, passer_id: null, passer_player_id: null, receiver_id: null, receiver_player_id: null, rusher_id: RB, rusher_player_id: RB,
  air_yards: null, passing_yards: null, receiving_yards: null, yards_after_catch: null, complete_pass: 0, pass_location: null, run_location: "left", run_gap: "end", yards_gained: 4, rushing_yards: 4, ...o,
});

const pbp: Row[] = [
  play({}),
  play({ ...miss, air_yards: 25, pass_location: "right", interception: 1 }),
  play({ ...miss, receiver_id: null, receiver_player_id: null, air_yards: null, pass_location: null }), // thrown away
  play({ receiver_id: TACKLE, receiver_player_id: TACKLE, air_yards: -2, pass_touchdown: 1, yards_gained: 1, passing_yards: 1, receiving_yards: 1, down: 3, ydstogo: 1, yardline_100: 1, pass_location: "middle" }),
  play({ yards_gained: 20, passing_yards: 20, receiving_yards: 12 }), // lateral: the receiver's own yards stop earlier
  play({ sack: 1, ...miss, receiver_id: null, receiver_player_id: null }),
  play({ play_type: "qb_spike", ...miss, passer_id: null, receiver_id: null, receiver_player_id: null }),
  play({ two_point_attempt: 1 }),
  play({ play_type: "no_play" }), // wiped out by a penalty: neither listed nor counted
  play({ play_type: "run", qb_scramble: 1, receiver_id: null, receiver_player_id: null, rusher_player_id: QB, complete_pass: 0, passing_yards: null, rushing_yards: 12, yards_gained: 12, run_location: "right", run_gap: "end" }),
  run({}),
  run({ yards_gained: -1, rushing_yards: -1, run_location: "middle", run_gap: null }),
  run({ rush_touchdown: 1, yardline_100: 4, run_location: null, run_gap: null }),
  run({ play_type: "qb_kneel", rusher_id: null, rusher_player_id: QB, yards_gained: -1 }),
  run({ epa: null }),
  // Week 1, later in the file: games are put in order.
  play({ game_id: "2025_01_KC_DEN", week: 1, defteam: "DEN", time: null }),
  play({ game_id: "2025_19_KC_LA", week: 19, season_type: "POST", defteam: "LA", qtr: 5 }),
];
const build = (o: Partial<PlaysInputs> = {}) => buildPlays({
  season: 2025, generatedAt: "2026-12-20T00:00:00.000Z", pbp,
  people: new Map([[QB, { name: "Q", positionGroup: "QB" }], [WR, { name: "W", positionGroup: "WR" }], [RB, { name: "R", positionGroup: "RB" }]]),
  nameOf: () => "Tackle", players: [QB, WR, RB], teams: ["KC" as TeamId], qualified: () => true, hasPost: true, ...o,
});
const none = { sacks: 0, spikes: 0, kneels: 0, twoPoint: 0, noEpa: 0 };

describe("play lists", () => {
  const out = build();
  const file = (id: string) => out.players.find((p) => p.id === id)!;
  const qb = file(QB);

  it("puts a player's games in order, with home and away from the game id", () => {
    expect(qb.games.map((g) => [g.week, g.seasonType, g.opponent, g.home])).toEqual([[1, "reg", "DEN", false], [2, "reg", "BUF", true], [19, "post", "LA", false]]);
    expect(qb.throws!.plays.map((p) => p[0])).toEqual([0, 1, 1, 1, 1, 1, 2]);
  });
  it("keeps depth, side, result, yards and both players of a pass", () => {
    const [first, caught, picked, away, score] = qb.throws!.plays.map((t) => passPlay(qb, t));
    expect(first).toMatchObject({ clock: null });
    expect(caught).toMatchObject({ quarter: 1, clock: "12:34", down: 1, distance: 10, toEndZone: 75, airYards: 5, side: "left", result: "complete", yards: 8, yac: 3, epa: 0.46, passer: { id: QB, name: "Q" }, receiver: { id: WR, name: "W" } });
    expect(picked).toMatchObject({ airYards: 25, side: "right", result: "interception", yards: 0, yac: null });
    expect(away).toMatchObject({ airYards: null, side: null, result: "incomplete", receiver: null });
    expect(score).toMatchObject({ airYards: -2, side: "middle", result: "touchdown", receiver: { name: "Tackle", positionGroup: null } });
  });
  it("gives the passer the yards after a lateral and the receiver only his own", () => {
    expect(qb.throws!.plays.some((p) => p[9] === 20)).toBe(true);
    expect(file(WR).targets!.plays.map((p) => p[9])).toEqual([8, 8, 0, 12, 8]);
  });
  it("takes the receiver from the league's id, and a touchdown after a lateral only for the passer (QA-M3-1, QA-M3-2)", () => {
    const o = build({ pbp: [play({ receiver_id: RB }), play({ pass_touchdown: 1, yards_gained: 75, passing_yards: 75, receiving_yards: 8 })] });
    const of = (id: string) => o.players.find((p) => p.id === id)!;
    expect(of(RB).targets).toBeUndefined();
    expect(of(WR).targets!.plays.map((p) => p[8])).toEqual([1, 1]);
    expect(of(QB).throws!.plays.map((p) => p[8])).toEqual([1, 2]);
    expect(o.strips.reg.receiving[WR]!.cells[0]).toEqual([[], [5, 2], [], []]);
  });
  it("a run finished by a teammate after a lateral is no touchdown of his (Z1-6)", () => {
    const o = build({ pbp: [run({ rush_touchdown: 1, yardline_100: 13, yards_gained: 13, rushing_yards: 1 }), run({ rush_touchdown: 1, yardline_100: 2, yards_gained: 2, rushing_yards: 2 })] });
    const rb = o.players.find((p) => p.id === RB)!;
    expect(rb.runs!.plays.map((t) => runPlay(rb, t))).toMatchObject([{ yards: 1, touchdown: false }, { yards: 2, touchdown: true }]);
    expect(o.strips.reg.rushing[RB]!.cells[0]).toEqual([[1, 1], [2]]);
  });
  it("lists a scramble as the quarterback's run, marked, and designed runs with their gap", () => {
    expect(qb.runs!.plays.map((t) => runPlay(qb, t))).toMatchObject([{ yards: 12, scramble: true, gap: "rightEnd", runner: { id: QB } }]);
    const rb = file(RB);
    expect(rb.runs!.plays.map((t) => runPlay(rb, t))).toMatchObject([{ yards: 4, gap: "leftEnd", touchdown: false, scramble: false }, { yards: -1, gap: "middle" }, { gap: null, touchdown: true }]);
    expect(rb.throws).toBeUndefined();
  });
  it("counts what it left out, by reason and season type, but not a play a penalty wiped out", () => {
    expect(qb.throws!.leftOut).toEqual({ reg: { ...none, sacks: 1, spikes: 1, twoPoint: 1 }, post: none });
    expect(file(WR).targets!.leftOut.reg).toEqual({ ...none, twoPoint: 1 });
    expect(qb.runs!.leftOut.reg).toEqual({ ...none, kneels: 1 });
    expect(file(RB).runs!.leftOut.reg).toEqual({ ...none, noEpa: 1 });
  });
  it("gives the team every throw and run, and no targets", () => {
    const kc = out.teams[0]!;
    expect(kc.id).toBe("KC");
    expect(kc.throws!.plays).toHaveLength(7);
    expect(kc.runs!.plays).toHaveLength(4);
    expect(kc.targets).toBeUndefined();
    expect(kc.throws!.leftOut.reg.sacks).toBe(1);
  });
  it("refuses a play that points outside the file's lists", () => {
    const bad = structuredClone(qb);
    bad.throws!.plays[0]![13] = 99;
    expect(playsFileSchema.safeParse(bad).success).toBe(false);
  });
});

describe("strips", () => {
  it("counts from the first yard, without zeros at the ends", () => {
    expect(yardCounts([])).toEqual([]);
    expect(yardCounts([3, -1, 3])).toEqual([-1, 1, 0, 0, 0, 2]);
    expect(yardEntries([-1, 1, 0, 0, 0, 2])).toEqual([[-1, 1], [3, 2]]);
  });
  it("counts per side and result for passers and receivers, per gap for runners, without scrambles", () => {
    const { reg, post } = build().strips;
    expect(reg.passing[QB]).toEqual({ cells: [[[], [5, 3], [], []], [[], [], [-2], []], [[], [], [], [25]]], unknown: 1 });
    expect(reg.receiving[WR]!.unknown).toBeUndefined();
    expect(reg.rushing[RB]).toEqual({ cells: [[[4, 1], []], [[], []], [[], []], [[-1, 1], []], [[], []], [[], []], [[], []]], unknown: 1 });
    expect(reg.league.passing).toEqual(reg.passing[QB]);
    expect(reg.league.rushing).toEqual(reg.rushing[RB]);
    expect(post!.passing[QB]!.cells[0]![1]).toEqual([5, 1]);
  });
  it("has qualified players only, and no playoffs before they start", () => {
    const { reg, post } = build({ qualified: (id) => id === QB, hasPost: false }).strips;
    expect(Object.keys(reg.passing)).toEqual([QB]);
    expect(reg.receiving).toEqual({});
    expect(post).toBeNull();
  });
});
