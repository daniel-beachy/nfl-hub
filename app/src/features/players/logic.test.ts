import { describe, expect, it } from "vitest";
import { METRIC_BY_ID, METRICS, type PlayerIndex, type WeeklyLine } from "../../../../shared/players.ts";
import { comparable, findPlayers, rank } from "./search.ts";
import { nextWeek, playFrom, weeksOf } from "./season.ts";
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
