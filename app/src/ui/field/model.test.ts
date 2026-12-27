import { describe, expect, it } from "vitest";
import type { PassPlay, PassZones } from "../../../../shared/players.ts";
import { describePass, leftOutText, placed, zoneDifference, zoneNumbers } from "./model.ts";

const pass = (o: Partial<PassPlay> = {}): PassPlay => ({
  game: { gameId: "2025_02_KC_DEN", week: 2, seasonType: "reg", team: "KC", opponent: "DEN", home: false },
  quarter: 3, clock: "04:07", down: 3, distance: 7, toEndZone: 40, airYards: 12, side: "left", result: "complete", yards: 15, yac: 3, epa: 1.234,
  passer: { id: "00-0000001", name: "Q One", positionGroup: "QB" }, receiver: { id: "00-0000002", name: "W Two", positionGroup: "WR" }, ...o,
});

describe("describePass", () => {
  it("says what happened, who, where, when and what it was worth", () => {
    expect(describePass(pass())).toEqual({ title: "Complete, 15 yards", who: "Q One to W Two", where: "12 yd downfield, left, 3 after the catch", when: "Week 2 at DEN, Q3 4:07, 3rd and 7", epa: "EPA +1.23" });
  });
  it("reads right for a loss, no gain, a throw away, a sideline and a playoff overtime", () => {
    expect(describePass(pass({ yards: -1, airYards: -4, yac: 3 }))).toMatchObject({ title: "Complete, loss of 1 yard", where: "4 yd behind the line, left, 3 after the catch" });
    expect(describePass(pass({ yards: 0, airYards: 0, yac: 0 }))).toMatchObject({ title: "Complete, no gain", where: "At the line, left" });
    expect(describePass(pass({ result: "incomplete", yards: 0, yac: null, airYards: null, side: null, receiver: null, epa: -0.4 }))).toMatchObject({ title: "Incomplete", who: "Q One", where: "", epa: "EPA −0.40" });
    const g = { ...pass().game, seasonType: "post" as const, home: true };
    expect(describePass(pass({ game: g, quarter: 5, down: null })).when).toBe("Playoffs vs DEN, OT 4:07");
  });
});

describe("zones", () => {
  const league = { unknown: 0, cells: Array.from({ length: 12 }, () => ({ att: 10, compPct: 0.6, epaPerAtt: 0.1 })) } as unknown as PassZones;
  const at = (airYards: number | null, side: PassPlay["side"], o: Partial<PassPlay> = {}) => placed(pass({ airYards, side, ...o }));

  it("places only throws with a depth and a side", () => {
    expect(at(null, "left")).toBeNull();
    expect(at(5, null)).toBeNull();
    expect(at(0, "right")).toMatchObject({ depth: 0, side: 2 });
  });
  it("splits depth at 0, 10 and 20 yards, like the pipeline", () => {
    const zones = zoneNumbers([-1, 0, 9, 10, 19, 20].map((d) => at(d, "middle")!), null);
    expect(zones.map((z) => z.throws)).toEqual([0, 1, 0, 0, 2, 0, 0, 2, 0, 0, 1, 0]);
    expect(zones[0]).toMatchObject({ compPct: null, epaEach: null, league: null });
  });
  it("compares a zone's share with the league's, and its EPA only with five throws or more", () => {
    const four = zoneNumbers(Array.from({ length: 4 }, () => at(5, "left")!), league)[3]!;
    expect(zoneDifference(four, "share")).toBe(1);
    expect(zoneDifference(four, "epa")).toBeNull();
    const five = zoneNumbers(Array.from({ length: 5 }, () => at(5, "left", { epa: 0.35 })!), league)[3]!;
    expect(zoneDifference(five, "epa")).toBeCloseTo(0.5, 6);
  });
});

describe("leftOutText", () => {
  const none = { sacks: 0, spikes: 0, kneels: 0, twoPoint: 0, noEpa: 0 };
  it("names only what there is", () => {
    expect(leftOutText(none)).toBeNull();
    expect(leftOutText({ ...none, sacks: 1 })).toBe("1 sack");
    expect(leftOutText({ ...none, sacks: 23, spikes: 1, twoPoint: 2 })).toBe("23 sacks, 1 spike and 2 two-point tries");
  });
});
