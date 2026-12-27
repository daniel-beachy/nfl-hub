import { describe, expect, it } from "vitest";
import type { PassTuple, PlaysFile, RunTuple, TeamSeasonType } from "../../../../shared/players.ts";
import { rangesText, weeksThrown, whoGetsTheBall } from "./team.ts";

const people = [{ id: "q1", name: "First Passer", positionGroup: "QB" }, { id: "w", name: "Wide", positionGroup: "WR" }, { id: "c", name: "Corner", positionGroup: null }, { id: "q2", name: "Second Passer", positionGroup: "QB" }, { id: "r", name: "Runner", positionGroup: "RB" }];
const games = [1, 2, 3, 19].map((week) => ({ gameId: `g${week}`, week, seasonType: week === 19 ? "post" : "reg", team: "LA", opponent: "SF", home: true }));
/** A throw: which game, how it ended, yards, EPA, from whom, to whom. */
const pass = (g: number, result: number, yards: number, epa: number, from: number, to: number | null): PassTuple => [g, 1, "10:00", 1, 10, 50, 5, 0, result, yards, null, epa, from, to];
const run = (g: number, yards: number, epa: number, who: number, scramble: 0 | 1 = 0): RunTuple => [g, 1, "10:00", 1, 10, 50, yards, 3, 0, scramble, epa, who];
const file = {
  id: "LA", season: 2025, games, people,
  throws: { plays: [pass(0, 1, 10, 0.5, 0, 1), pass(0, 0, 0, -0.5, 0, 1), pass(1, 2, 20, 3, 0, 2), pass(2, 3, 0, -4, 3, 1), pass(2, 0, 0, -0.4, 3, null), pass(3, 1, 7, 1, 3, 2)] },
  runs: { plays: [run(0, 4, 0.1, 4), run(1, -1, -0.5, 4), run(1, 9, 1, 0, 1), run(2, 6, 0.4, 1), run(2, 3, 0.2, 0)] },
} as unknown as PlaysFile;
const part = { players: [{ id: "w", metrics: { recYards: 14, catchRate: 0.333, epaPerTarget: -1.33 } }, { id: "r", metrics: { rushYards: 3 } }, { id: "q1", metrics: { rushYards: 12 } }] } as unknown as TeamSeasonType;

describe("who gets the ball", () => {
  const { receivers, runners } = whoGetsTheBall(file, part, "reg");
  it("shares the whole season's targets out to 100%, with the man who has no page", () => {
    expect(receivers.map((r) => [r.name, r.plays, r.share, r.linked])).toEqual([["Wide", 3, 0.75, true], ["Corner", 1, 0.25, false]]);
  });
  it("takes a man's numbers from the team file, and works them out for the one who is not in it", () => {
    expect(receivers[0]).toMatchObject({ yards: 14, rate: 0.333, epaEach: -1.33 });
    expect(receivers[1]).toMatchObject({ yards: 20, rate: 1, epaEach: 3 });
  });
  it("counts called runs only, so a quarterback's scramble is in neither his runs nor his yards", () => {
    expect(runners.map((r) => [r.name, r.plays, r.share, r.yards])).toEqual([["Runner", 2, 0.5, 3], ["First Passer", 1, 0.25, 3], ["Wide", 1, 0.25, 6]]);
  });
  it("keeps the playoffs apart", () => {
    expect(whoGetsTheBall(file, part, "post")).toMatchObject({ receivers: [{ name: "Corner", share: 1 }], runners: [] });
  });
});

it("a change of quarterback shows in the weeks each one threw", () => {
  const weeks = weeksThrown(file, "reg");
  expect([weeks.get("q1"), weeks.get("q2")]).toEqual([[1, 2], [3]]);
  expect(rangesText([1, 2, 3, 5, 7, 8])).toBe("1 to 3, 5, 7 to 8");
  expect(rangesText([])).toBe("");
});
