import { describe, expect, test } from "vitest";
import type { LeaderRow, MetricValues, PositionGroup } from "../../../../shared/players.ts";
import { averageOf, barText, bestFirst, columnsOf, formatAverage, ranked, readChoice, setsOf, sortBy } from "./leaders.ts";

const row = (name: string, group: PositionGroup, metrics: MetricValues, qualified = true): LeaderRow => ({ id: name, name, positionGroup: group, position: group, team: "KC", headshot: null, qualified, metrics });
const rows = [
  row("Bo", "QB", { dropbacks: 400, epaPerDropback: 0.1, interceptions: 9, sackRate: 0.05, adot: 7 }),
  row("Al", "QB", { dropbacks: 300, epaPerDropback: 0.1, interceptions: 3, adot: 8 }),
  row("Cy", "QB", { dropbacks: 500, epaPerDropback: 0.2, interceptions: 12, sackRate: 0.09, adot: 6 }),
  row("One", "QB", { dropbacks: 1, epaPerDropback: 3, interceptions: 0, sackRate: 0 }, false),
  row("Di", "WR", { targets: 100, recYards: 900, targetShare: 0.2, fumblesLost: 1 }),
];
const read = (query: string) => readChoice(new URLSearchParams(query), rows);
const names = (query: string) => ranked(rows, read(query)).map((r) => `${r.place ?? "-"} ${r.row.name}`);

describe("order", () => {
  test("best first, equal numbers share a place, and nobody short of the bar", () => {
    expect(names("")).toEqual(["1 Cy", "2 Al", "2 Bo"]);
    expect(names("who=all")).toEqual(["1 One", "2 Cy", "3 Al", "3 Bo"]);
  });
  test("fewer is better for interceptions", () => {
    expect(names("sort=interceptions")).toEqual(["1 Al", "2 Bo", "3 Cy"]);
    expect(names("sort=interceptions&dir=desc")).toEqual(["1 Cy", "2 Bo", "3 Al"]);
  });
  test("a player without the number is last either way round, with no place", () => {
    expect(names("sort=sackRate")).toEqual(["1 Bo", "2 Cy", "- Al"]);
    expect(names("sort=sackRate&dir=desc")).toEqual(["1 Cy", "2 Bo", "- Al"]);
  });
});

describe("the address", () => {
  test("wrong values are the defaults", () => {
    expect(read("pos=K&cols=x&sort=nope&dir=up")).toMatchObject({ group: "QB", set: "main", sort: "epaPerDropback", dir: "desc", everyone: false });
    // Another position's number, and a direction with nothing to go with.
    expect(read("sort=recYards&dir=asc")).toMatchObject({ sort: "epaPerDropback", dir: "desc" });
  });
  test("pressing a column sorts best first, pressing again turns it round", () => {
    const p = new URLSearchParams();
    const press = (id: "interceptions" | "dropbacks") => {
      sortBy(p, readChoice(p, rows), id);
      return readChoice(p, rows);
    };
    expect(press("interceptions")).toMatchObject({ sort: "interceptions", dir: "asc" });
    expect(press("interceptions").dir).toBe("desc");
    expect(press("interceptions").dir).toBe("asc");
    press("interceptions");
    expect(press("dropbacks")).toMatchObject({ sort: "dropbacks", dir: "desc" });
    expect(p.toString()).toBe("sort=dropbacks");
  });
});

test("columns nobody at the position has are not there, nor is a set of one", () => {
  expect(columnsOf("main", "QB", rows)).toEqual(["dropbacks", "epaPerDropback", "interceptions", "sackRate"]);
  expect(columnsOf("rushing", "WR", rows)).toEqual(["fumblesLost"]);
  expect(setsOf("WR", rows)).toEqual(["main", "receiving"]);
  expect(bestFirst("adot")).toBe("desc");
});

test("the bar in words, and averages of whole numbers", () => {
  const t = { qualify: { QB: 88.9, RB: 53.3, WR: 26.7, TE: 26.7 }, qualifyScale: 0.889 };
  expect(barText(t, "QB", "reg", "dropbacks", 100)).toBe("at least 89 dropbacks so far (100 over a full season)");
  expect(barText({ ...t, qualifyScale: 0.222 }, "WR", "post", "targets", 30)).toBe("at least 27 targets in the playoffs");
  // Not the one short of the bar, nor anyone without the number.
  expect(averageOf(rows, "QB", "interceptions")).toBe(8);
  expect(averageOf(rows, "QB", "sackRate")).toBeCloseTo(0.07);
  expect(averageOf(rows, "RB", "carries")).toBeNull();
  expect(formatAverage("fumblesLost", 0.82)).toBe("0.8");
  expect(formatAverage("passYards", 2569.4)).toBe("2,569");
  expect(formatAverage("epaPerDropback", 0.0512)).toBe("+0.05");
});
