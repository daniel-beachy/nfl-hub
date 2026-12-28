import { describe, expect, it } from "vitest";
import type { EpaPlay } from "./epa.ts";
import { matchOfficial, officialGameSchema, readRow, type OfficialPlay } from "./official.ts";

const spot = (team: string | null, down: number | null = 1, yards: number | null = 75) => ({ team, down, distance: 10, yardsToEndzone: yards });
const play = (period: number, clock: string, type: string, team: string, down: number | null = 1, yards: number | null = 75): EpaPlay => ({ type, text: "", period, clock, homeScore: 0, awayScore: 0, start: spot(team, down, yards), end: spot(team) });
const row = (period: number, clock: string, offense: string, down: number | null = 1, yards: number | null = 75, epa: number | null = 0.1): OfficialPlay => ({ period, clock, offense, down, yardsToEndzone: yards, epa, homeWp: 0.5, passer: null, rusher: null, receiver: null });

describe("matchOfficial", () => {
  it("pairs in order and skips what either side lacks", () => {
    const plays = [
      play(1, "15:00", "Kickoff", "H", null, 65),
      play(1, "14:55", "Rush", "A", 1, 75),
      play(1, "14:20", "Timeout", "A", 2, 0), // ESPN only
      play(1, "14:20", "Pass Reception", "A", 2, 72),
      play(1, "13:40", "Punt", "A", 3, 70), // no row (and the H row after it is too far off)
      play(2, "5:03", "Field Goal Good", "H", 4, 20), // ESPN's clock 4 s after the snap
    ];
    const rows = [row(1, "15:00", "H", null, null, null), row(1, "14:55", "A"), row(1, "14:20", "A", 2, 72), row(1, "12:30", "H", 1, 70), row(2, "5:07", "H", 4, 20)];
    expect(matchOfficial(plays, rows)).toEqual([0, 1, -1, 2, -1, 4]);
  });

  it("never pairs across quarters, offenses or more than 30 s of clock", () => {
    const rows = [row(1, "10:00", "A")];
    expect(matchOfficial([play(2, "10:00", "Rush", "A")], rows)).toEqual([-1]);
    expect(matchOfficial([play(1, "10:00", "Rush", "H")], rows)).toEqual([-1]);
    expect(matchOfficial([play(1, "9:29", "Rush", "A")], rows)).toEqual([-1]);
    expect(matchOfficial([play(1, "9:31", "Rush", "A")], rows)).toEqual([0]);
  });

  it("prefers the exact clock and down when two rows could fit", () => {
    const plays = [play(1, "8:05", "Penalty", "A", 1, 34)];
    const rows = [row(1, "8:11", "A", 3, 47), row(1, "8:05", "A", 1, 34)];
    expect(matchOfficial(plays, rows)).toEqual([1]);
  });

  it("pairs a touchdown with its own row, not with a penalty on the try at the same clock", () => {
    // PHI at DAL, 401873080: the touchdown reads "0.0" when it takes the penalty's row.
    const td = { ...play(4, "2:10", "Passing Touchdown", "PHI", 2, 24), text: "J.Milton pass deep right to M.Lemon for 24 yards, TOUCHDOWN." };
    const rows = [row(4, "2:17", "PHI", 2, 24, 2.708), row(4, "2:10", "PHI", null, 2, 0)];
    expect(matchOfficial([td], rows)).toEqual([0]);
    const penalty = { ...play(4, "2:10", "Penalty", "PHI", null, 2), text: "PENALTY on DAL-C.Beebe, False Start, 5 yards - No Play." };
    expect(matchOfficial([td, penalty], rows)).toEqual([0, 1]);
  });

  it("reads a row and refuses a broken file", () => {
    expect(readRow([2, "9:28", "KC", 3, 47, -0.5, 0.61, "P.Mahomes", null, "T.Kelce"])).toMatchObject({ period: 2, clock: "9:28", offense: "KC", down: 3, epa: -0.5, receiver: "T.Kelce" });
    const ok = { schemaVersion: 1, season: 2025, week: 1, gameId: "2025_01_ARI_NO", espnId: "401772718", home: "NO", away: "ARI", pbpUpdatedAt: "x", plays: [[1, "14:56", "ARI", 1, 78, -0.2, 0.58, null, "J.Conner", null]] };
    expect(officialGameSchema.safeParse(ok).success).toBe(true);
    expect(officialGameSchema.safeParse({ ...ok, plays: [[1, "14:56", "XYZ", 1, 78, -0.2, 0.58, null, null, null]] }).success).toBe(false);
    expect(officialGameSchema.safeParse({ ...ok, plays: [[1, "14:56", "ARI", 1, 78, -0.2, 1.4, null, null, null]] }).success).toBe(false);
    expect(officialGameSchema.safeParse({ ...ok, plays: [] }).success).toBe(false);
  });
});
