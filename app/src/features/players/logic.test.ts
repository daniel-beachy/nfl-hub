import { describe, expect, it } from "vitest";
import { METRIC_BY_ID, METRICS, type PassPlay, type PlayerIndex, type RunPlay, type WeeklyLine } from "../../../../shared/players.ts";
import { comparable, findPlayers, rank } from "./search.ts";
import { runsNote, scramblesLeftOut, targetsNote } from "./notes.ts";
import { nextWeek, playFrom, weeksOf, weeksShown } from "./season.ts";
import { isTotal, trendMetrics, trendWeeks, usual, type TrendSide } from "./trend.ts";

const who = (id: string, name: string, seasons: Record<string, string[]>) => ({ id, name, positionGroup: "WR", position: "WR", headshot: null, espnId: null, seasons }) as unknown as PlayerIndex["players"][number];

describe("finding a player", () => {
  it("ignores dots, apostrophes, hyphens, accents and case", () => {
    expect(rank("A.J. Brown", "aj brown")).toBe(0);
    expect(rank("Ja'Marr Chase", "JaMarr")).not.toBeNull();
    expect(rank("Ja'Marr Chase", "ja’marr ch")).not.toBeNull();
    expect(rank("Amon-Ra St. Brown", "amon ra")).not.toBeNull();
    expect(rank("Amon-Ra St. Brown", "st brown")).not.toBeNull();
    expect(rank("José Núñez", "jose nunez")).toBe(0);
  });
  it("finds nothing for nothing, for another name, or for two letters inside a word", () => {
    expect(rank("Josh Allen", "")).toBeNull();
    expect(rank("Josh Allen", " . ")).toBeNull();
    expect(rank("Josh Allen", "josh a x")).toBeNull();
    expect(rank("Josh Allen", "le")).toBeNull();
  });
  it("puts a last name before a first name, then the most recent, and lists two men of one name", () => {
    const list = [who("1", "Allen Lazard", { 2024: ["NYJ"] }), who("2", "Josh Allen", { 2026: ["BUF"] }), who("3", "Keenan Allen", { 2025: ["LAC"] }), who("4", "Josh Johnson", { 2021: ["DEN"] }), who("5", "Josh Johnson", { 2025: ["WAS"] })];
    expect(findPlayers(list, "allen").map((p) => p.id)).toEqual(["2", "3", "1"]);
    expect(findPlayers(list, "josh johnson").map((p) => p.id)).toEqual(["5", "4"]);
    expect(findPlayers(list, "o", 1)).toHaveLength(0);
  });
  it("compares quarterbacks only with quarterbacks", () => {
    expect([comparable("QB", "QB"), comparable("RB", "TE"), comparable("QB", "RB"), comparable("WR", "QB")]).toEqual([true, true, false, false]);
  });
});

const line = (week: number, metrics: WeeklyLine["metrics"], seasonType: "reg" | "post" = "reg"): WeeklyLine => ({ week, seasonType, gameId: `2025_${week}_A_B`, team: "LA", opponent: "SF", metrics });
const side = (weeks: WeeklyLine[], season = {}): TrendSide => ({ id: "x", name: "X", weeks, season });

describe("week by week", () => {
  it("offers only numbers that every side has", () => {
    const a = side([line(1, { recYards: 50, targets: 5 }), line(2, { carries: 1 })]);
    const b = side([line(1, { recYards: 10 })]);
    expect(trendMetrics([a])).toEqual(["carries", "targets", "recYards"]);
    expect(trendMetrics([a, b])).toEqual(["recYards"]);
  });
  it("keeps weeks without a game, from week 1 in the regular season and from his first in the playoffs", () => {
    expect(trendWeeks([side([line(3, {}), line(5, {})])], "reg")).toEqual([1, 2, 3, 4, 5]);
    expect(trendWeeks([side([line(20, {}, "post")]), side([line(19, {}, "post"), line(21, {}, "post")])], "post")).toEqual([19, 20, 21]);
    expect(trendWeeks([side([])], "reg")).toEqual([]);
  });
  it("holds a total against the average a game and a rate against the season's rate", () => {
    expect(usual("recYards", { recYards: 1700, games: 17 })).toBe(100);
    expect(usual("catchRate", { catchRate: 0.7, games: 17 })).toBe(0.7);
    expect(usual("recYards", { recYards: 10 })).toBeNull();
    expect(usual("recYards", { games: 3 })).toBeNull();
  });
  it("knows which weekly metrics add up: every one that is a count, or a sum of yards or EPA", () => {
    const rates = ["snapShare", "compPct", "passerRating", "epaPerDropback", "dropbackSuccess", "cpoe", "adot", "epaPerCarry", "rushSuccess", "carryShare", "targetShare", "epaPerTarget", "adotTarget"];
    expect(METRICS.filter((m) => METRIC_BY_ID[m.id].weekly && !isTotal(m.id)).map((m) => m.id)).toEqual(rates);
  });
});

describe("play the season", () => {
  const game = (week: number, seasonType: "reg" | "post", opponent: string, home = true) => ({ gameId: "g", week, seasonType, team: "LA", opponent, home }) as never;
  it("lists one player's weeks by opponent and two players' weeks together", () => {
    const a = { games: [game(1, "reg", "HOU"), game(3, "reg", "PHI", false), game(19, "post", "CAR")] };
    const b = { games: [game(2, "reg", "NYJ"), game(3, "reg", "NO")] };
    expect(weeksOf([a], "reg")).toEqual([{ week: 1, label: "Week 1 vs HOU" }, { week: 3, label: "Week 3 at PHI" }]);
    expect(weeksOf([a, b], "reg").map((w) => w.label)).toEqual(["Week 1", "Week 2", "Week 3"]);
    expect(weeksOf([a, b], "post").map((w) => w.week)).toEqual([19]);
  });
  it("goes on from the week shown, starts over at the end, and stops after the last", () => {
    expect(playFrom([1, 2, 4], null)).toBe(1);
    expect(playFrom([1, 2, 4], 2)).toBe(4);
    expect(playFrom([1, 2, 4], 4)).toBe(1);
    expect(playFrom([], null)).toBeNull();
    expect(nextWeek([1, 2, 4], 2)).toBe(4);
    expect(nextWeek([1, 2, 4], 4)).toBeNull();
  });
});

describe("the weeks the boxes name (Z1-9)", () => {
  it("never end before they start: an end that is not set follows one outside his weeks", () => {
    expect(weeksShown({ from: null, to: null }, 1, 15)).toEqual([1, 15]);
    expect(weeksShown({ from: 3, to: null }, 1, 15)).toEqual([3, 15]);
    expect(weeksShown({ from: 17, to: null }, 1, 15)).toEqual([17, 17]);
    expect(weeksShown({ from: null, to: 2 }, 5, 15)).toEqual([2, 2]);
    expect(weeksShown({ from: null, to: null }, null, null)).toEqual([null, null]);
  });
});

describe("what the notes under a field say", () => {
  const run = (yards: number, touchdown = false, scramble = false) => ({ yards, touchdown, scramble }) as RunPlay;
  const box = (yards: number, touchdowns: number, carries: number) => ({ targets: { yards, touchdowns }, runs: { yards, touchdowns, carries } });
  const none = { sacks: 0, spikes: 0, kneels: 0, twoPoint: 0, noEpa: 0 };
  it("explains yards and touchdowns after a lateral, for runs as for targets (Z1-6)", () => {
    // Le'Veon Bell in 2020 finished a run of Patrick Mahomes's, from 12 yards.
    expect(runsNote("His", box(20, 2, 2), [run(5, true), run(3)], none)).toBe("His official rushing total has 12 more yards and 1 more touchdown than these runs: after a lateral, yards count for whoever took the ball, not for the man who started the run.");
    expect(runsNote("His", box(9, 0, 2), [run(5), run(3, false, true)], none)).toContain("1 more yard than these runs and scrambles:");
    expect(targetsNote("His", box(20, 1, 0), [{ result: "complete", yards: 8 }, { result: "incomplete", yards: 0 }] as PassPlay[])).toContain("12 more yards and 1 more touchdown than these targets");
  });
  it("says nothing when they add up, or when a carry is missing for another reason", () => {
    expect(runsNote("His", box(8, 1, 2), [run(5, true), run(3)], none)).toBeNull();
    expect(runsNote("His", box(7, 1, 3), [run(5, true), run(3)], { ...none, kneels: 1 })).toBeNull();
    expect(runsNote("His", box(20, 1, 3), [run(5, true), run(3)], none)).toBeNull();
    expect(runsNote("His", undefined, [], none)).toBeNull();
  });
  it("counts the scrambles left out in one sentence (Z1-19)", () => {
    const [a, b] = [{ name: "Patrick Mahomes", scrambles: 52 }, { name: "Josh Allen", scrambles: 1 }];
    expect(scramblesLeftOut([a, b], true)).toBe("Patrick Mahomes's 52 scrambles and Josh Allen's one scramble are left out here");
    expect(scramblesLeftOut([a], false)).toBe("52 scrambles are left out here");
    expect(scramblesLeftOut([b], false)).toBe("One scramble is left out here");
    expect(scramblesLeftOut([{ ...a, scrambles: 0 }, b], true)).toBe("Josh Allen's one scramble is left out here");
    expect(scramblesLeftOut([{ ...a, scrambles: 0 }], false)).toBeNull();
  });
});
