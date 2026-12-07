import { describe, expect, it } from "vitest";
import { epTableSchema } from "../../shared/ep.ts";
import type { Row } from "../nflverse/read.ts";
import { compareGame, espnType, pearson, summarize, toEpaPlays } from "./validate.ts";

/** A made-up table: closer to the end zone is better. */
const testTable = () => epTableSchema.parse({ schemaVersion: 1, builtAt: "now", seasons: [2016, 2025], plays: 0, ep: [0, 1].map(() => [1, 2, 3, 4].map((d) => [0, 1, 2, 3].map(() => Array.from({ length: 99 }, (_, i) => 6 - 0.07 * (i + 1) - 0.5 * (d - 1))))) });
const base = { game_id: "G", home_team: "H", away_team: "A", qtr: 1, time: "10:00", epa: 0.1, pass: 0, rush: 0, sack: 0, interception: 0, complete_pass: 0, touchdown: 0, td_team: null, field_goal_result: null, two_point_attempt: 0 };
let id = 0;
const row = (more: Partial<Row>): Row => ({ ...base, play_id: ++id, posteam: "H", down: 1, ydstogo: 10, yardline_100: 75, play_type: "run", desc: "", total_home_score: 0, total_away_score: 0, ...more }) as Row;

describe("nflverse rows as ESPN plays", () => {
  it("names plays with ESPN's words", () => {
    expect(espnType(row({ play_type: "pass", sack: 1 }))).toBe("Sack");
    expect(espnType(row({ play_type: "pass", interception: 1 }))).toBe("Pass Interception Return");
    expect(espnType(row({ play_type: "pass", interception: 1, touchdown: 1, td_team: "A" }))).toBe("Interception Return Touchdown");
    expect(espnType(row({ play_type: "pass", touchdown: 1, td_team: "H", complete_pass: 1 }))).toBe("Passing Touchdown");
    expect(espnType(row({ play_type: "pass", complete_pass: 1 }))).toBe("Pass Reception");
    expect(espnType(row({ play_type: "pass" }))).toBe("Pass Incompletion");
    expect(espnType(row({ play_type: "run", touchdown: 1, td_team: "H" }))).toBe("Rushing Touchdown");
    expect(espnType(row({ play_type: "qb_kneel" }))).toBe("Rush");
    expect(espnType(row({ play_type: "field_goal", field_goal_result: "made" }))).toBe("Field Goal Good");
    expect(espnType(row({ play_type: "field_goal", field_goal_result: "blocked" }))).toBe("Field Goal Missed");
    expect(espnType(row({ play_type: "no_play" }))).toBe("Penalty");
    expect([" END QUARTER 2", "END QUARTER 4", "END GAME", "END QUARTER 1", "Two-Minute Warning", "Timeout #1 by H"].map((desc) => espnType(row({ play_type: null, desc })))).toEqual(["End of Half", "End of Game", "End of Game", "End Period", "Two-minute warning", "Timeout"]);
  });

  it("ends a play at the next snap, folds the extra point into the touchdown, and keeps a defensive conversion apart", () => {
    const rows = [
      row({ desc: "GAME", play_type: null, posteam: null, down: null }),
      row({ play_type: "run", down: 1, ydstogo: 10, yardline_100: 20 }),
      row({ play_type: null, desc: "Timeout #1 by A", down: null }),
      row({ play_type: "pass", down: 2, ydstogo: 4, yardline_100: 14, touchdown: 1, td_team: "H", total_home_score: 6 }),
      row({ play_type: null, desc: "Timeout #2 by A", down: null, total_home_score: 6 }),
      row({ play_type: "extra_point", down: null, total_home_score: 7 }),
      row({ play_type: "kickoff", posteam: "A", down: null, total_home_score: 7, total_away_score: 6 }),
      row({ play_type: "extra_point", posteam: "A", down: null, total_home_score: 7, total_away_score: 7 }),
      row({ play_type: "kickoff", posteam: "H", down: null, total_home_score: 7, total_away_score: 7 }),
      row({ play_type: "run", posteam: "H", down: 1, ydstogo: 10, yardline_100: 1, touchdown: 1, td_team: "H", total_home_score: 13, total_away_score: 7 }),
      row({ play_type: null, posteam: "H", two_point_attempt: 1, down: null, desc: "TWO-POINT CONVERSION ATTEMPT ... returned", total_home_score: 13, total_away_score: 9 }),
    ];
    const { plays, rows: kept } = toEpaPlays(rows);
    expect(plays.map((p) => p.type)).toEqual(["Rush", "Timeout", "Passing Touchdown", "Timeout", "Kickoff", "Kickoff", "Rushing Touchdown", "Play"]);
    expect(kept).toHaveLength(plays.length);
    // The rush ends where the next snap starts, past the timeout.
    expect(plays[0]!.end).toEqual({ team: "H", down: 2, distance: 4, yardsToEndzone: 14 });
    // The touchdown and the timeout after it carry the extra point; a kickoff returned for a
    // touchdown carries its own and nothing before it; the defense's 2 points stay on their own play.
    expect(plays.map((p) => `${p.homeScore}-${p.awayScore}`)).toEqual(["0-0", "0-0", "7-0", "7-0", "7-7", "7-7", "13-7", "13-9"]);
    expect(plays[2]!.start).toEqual({ team: "H", down: 2, distance: 4, yardsToEndzone: 14 });
    expect(plays[4]!.start.down).toBeNull();
  });

  it("never lets the score go down, as an out-of-order timeout row would make it", () => {
    const rows = [
      row({ play_type: "run", down: 1, ydstogo: 10, yardline_100: 30, total_home_score: 14, total_away_score: 37 }),
      row({ play_type: null, desc: "Timeout #2 by A", down: null, total_home_score: 14, total_away_score: 30 }),
      row({ play_type: "run", down: 2, ydstogo: 6, yardline_100: 26, total_home_score: 14, total_away_score: 37 }),
    ];
    expect(toEpaPlays(rows).plays.map((p) => `${p.homeScore}-${p.awayScore}`)).toEqual(["14-37", "14-37", "14-37"]);
  });

  it("compares the plays the estimator counts, per play and per team", () => {
    const rows = [
      row({ play_type: "run", rush: 1, down: 1, ydstogo: 10, yardline_100: 75, epa: 0.2 }),
      row({ play_type: "pass", pass: 1, down: 2, ydstogo: 6, yardline_100: 71, epa: -0.5 }),
      row({ play_type: "no_play", pass: 1, down: 3, ydstogo: 6, yardline_100: 71, epa: 1 }),
      row({ play_type: "punt", down: 3, ydstogo: 1, yardline_100: 56, epa: -0.1 }),
      row({ play_type: "run", rush: 1, posteam: "A", down: 1, ydstogo: 10, yardline_100: 80, epa: 0 }),
    ];
    const c = compareGame("G", toEpaPlays(rows), "H", "A", testTable());
    // The last rush has no next snap, so no end state and no estimate.
    expect(c.pairs.map((p) => p.kind)).toEqual(["rush", "pass"]);
    expect(c.noEstimate).toBe(1);
    expect(c.kicks).toMatchObject([{ kind: "punt", tags: ["change of possession"] }]);
    const h = c.teams.find((t) => t.team === "H")!;
    expect(h.off).toBeCloseTo(-0.3);
    expect(h.offAll).toBeCloseTo(0.7); // nflverse's usual total takes the penalty play too
    expect(h.est).toBeCloseTo(c.pairs[0]!.est + c.pairs[1]!.est);
  });

  it("measures agreement", () => {
    expect(pearson([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
    expect(pearson([1, 2, 3], [3, 2, 1])).toBeCloseTo(-1);
    expect(summarize([{ est: 1, off: 0, kind: "pass", tags: [] }, { est: 0, off: 1, kind: "pass", tags: [] }, { est: 2, off: 2, kind: "rush", tags: [] }])).toMatchObject({ n: 3, mae: 2 / 3, bias: 0 });
  });
});
