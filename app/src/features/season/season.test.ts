import { describe, expect, it } from "vitest";
import type { ModelPoint } from "../../../../shared/model.ts";
import { TEAM_IDS } from "../../../../shared/teams.ts";
import { weekUnderWay } from "./Leaders.tsx";
import { standingsNote } from "./Standings.tsx";

describe("the leaders' week (Z1-13)", () => {
  const file = (sourceUpdatedAt: string, generatedAt = "2026-12-29T08:30:00Z") => ({ dates: ["2026-12-21", "2026-12-28"], sourceUpdatedAt, generatedAt });
  it("is under way until nflverse has Monday's game, however late our own file is", () => {
    expect(weekUnderWay(file("2026-12-28T10:02:35Z"))).toBe(true);
    expect(weekUnderWay(file("2026-12-29T00:20:00Z"))).toBe(true);
    expect(weekUnderWay(file("2026-12-29T10:01:00Z"))).toBe(false);
  });
  it("goes by our own time when nflverse gives none, and is not under way before the season", () => {
    expect(weekUnderWay(file("unknown"))).toBe(false);
    expect(weekUnderWay({ ...file("2026-09-01T10:00:00Z"), dates: [] })).toBe(false);
  });
});

describe("what Standings says (Z1-14)", () => {
  const note = (p: Partial<ModelPoint>, superBowl = 0.03, season = 2026) => {
    const teams = Object.fromEntries(TEAM_IDS.map((t) => [t, { rating: 1500, playoffs: 0.4, division: 0.25, seed1: 0.06, conference: 0.06, superBowl, wins: 8.5 }])) as ModelPoint["teams"];
    const point: ModelPoint = { date: "2027-01-19", week: 19, phase: "postseason", weekComplete: true, gamesPlayed: 272, gamesLeft: 0, teams, ...p };
    return standingsNote({ season, points: [point], standings: { date: point.date, records: {}, order: { AFC: [], NFC: [] } } as never }).text;
  };
  it("speaks of a season that could end today only while games of it are left", () => {
    const during = note({ week: 17, phase: "regular", gamesLeft: 16 });
    expect(during).toContain("as if the season ended today");
    expect(during).toContain("after week 17: the wins it projects");
  });
  it("is final from the last regular-season game on, and names the playoff round", () => {
    for (const p of [{ week: 18, phase: "regular" as const }, {}, { week: 21, weekComplete: false }]) {
      expect(note(p)).toContain("Final regular-season records and seeds");
      expect(note(p)).not.toContain("today");
    }
    expect(note({ week: 18, phase: "regular" })).toContain("after week 18");
    expect(note({})).toContain("after the wild card round");
    expect(note({ week: 21, weekComplete: false })).toContain("with the conference round under way");
    expect(note({ week: 18 }, 0.03, 2020)).toContain("after the wild card round"); // 17 weeks then
    expect(note({ week: 22 }, 1)).toContain("after the Super Bowl");
  });
});
