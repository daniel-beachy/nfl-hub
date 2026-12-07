import { describe, expect, it } from "vitest";
import { epTableSchema, expectedPoints, type ScoreValues } from "../../shared/ep.ts";
import type { Row } from "../nflverse/read.ts";
import { buildEpTable, EpAccumulator, fallbacks, measureScores, MIN_PLAYS, sanityProblems } from "./build.ts";

const SCORES: ScoreValues = { season: 2025, touchdown: [5.81, 6.15], fieldGoal: [1.86, 2.6], safety: -3.51, plays: { touchdowns: 1382, fieldGoals: 976, safeties: 12 } };

const row = (ep: number | null, down: number | null, ydstogo: number | null, yards: number | null, seconds: number | null = 1500): Row => ({
  ep, down, ydstogo, yardline_100: yards, half_seconds_remaining: seconds,
});
const many = (n: number, ...args: Parameters<typeof row>) => Array.from({ length: n }, () => row(...args));
/** One play on every down far from where the tests look, so every down has a play. */
const others = () => [1, 2, 3, 4].map((down) => row(-0.5, down, 10, 95));
const at = (t: ReturnType<typeof buildEpTable>, down: number, distance: number, yards: number, seconds = 1500) => expectedPoints(t, { down, distance, yardsToEndzone: yards, secondsLeftInHalf: seconds });

describe("EP table builder", () => {
  it("keeps only usable rows", () => {
    const acc = new EpAccumulator();
    acc.add([row(1, 1, 10, 75), row(null, 1, 10, 75), row(Number.NaN, 1, 10, 75), row(1, 0, 10, 75), row(1, 5, 10, 75), row(1, 1, 0, 75), row(1, 1, 10, 0), row(1, 1, 10, 100), row(1, 1, 10, 75, null), row(1, null, 10, 75)]);
    expect(acc.plays).toBe(1);
  });

  it("averages a cell over its window of plus and minus 3 yards, weighted by count", () => {
    const acc = new EpAccumulator();
    acc.add([...others(), ...many(30, 2, 1, 10, 50), ...many(10, 4, 1, 10, 53), ...many(50, 6, 1, 10, 54)]);
    const t = buildEpTable(acc, [2016, 2025], "now");
    // Yard 50 sees 47-53: 30 plays of 2 and 10 of 4.
    expect(at(t, 1, 10, 50)).toBeCloseTo((30 * 2 + 10 * 4) / 40, 3);
    // Yard 51 sees 48-54: all 90.
    expect(at(t, 1, 10, 51)).toBeCloseTo((30 * 2 + 10 * 4 + 50 * 6) / 90, 3);
    // Yard 57 sees 54-60: only the plays of 6.
    expect(at(t, 1, 10, 57)).toBe(6);
  });

  it("separates late in the half (120 s or less) and the distance buckets", () => {
    const acc = new EpAccumulator();
    acc.add([...others(), ...many(40, 3, 1, 10, 40, 1500), ...many(40, 1, 1, 10, 40, 120), ...many(40, 4, 1, 3, 40, 1500)]);
    const t = buildEpTable(acc, [2016, 2025], "now");
    expect(at(t, 1, 10, 40)).toBe(3);
    expect(at(t, 1, 10, 40, 100)).toBe(1);
    expect(at(t, 1, 3, 40)).toBe(4);
  });

  it("borrows from the other late value first, then the nearest distance bucket, when a window has under 30 plays", () => {
    expect(fallbacks(0, 1)).toEqual([[0, 1], [1, 1], [0, 0], [1, 0], [0, 2], [1, 2], [0, 3], [1, 3]]);
    const acc = new EpAccumulator();
    // 1st & 7-10 at 40: 29 early plays (too few), 30 late ones. 1st & 1-2 at 40: 5 early plays.
    acc.add([...others(), ...many(MIN_PLAYS - 1, 5, 1, 8, 40, 1500), ...many(MIN_PLAYS, 2, 1, 8, 40, 60), ...many(5, 6, 1, 1, 40, 1500)]);
    const t = buildEpTable(acc, [2016, 2025], "now");
    expect(at(t, 1, 8, 40)).toBe(2); // the late cell of the same bucket
    expect(at(t, 1, 8, 40, 60)).toBe(2);
    // 3-6 is empty; 1-2 is nearer than 7-10 but has only 5, so 7-10 (late) it is.
    expect(at(t, 1, 4, 40)).toBe(2);
    expect(at(t, 1, 1, 40)).toBe(2);
    // With 30 plays, the 1-2 bucket stands on its own.
    acc.add(many(MIN_PLAYS - 5, 6, 1, 2, 41, 1500));
    expect(at(buildEpTable(acc, [2016, 2025], "now"), 1, 1, 40)).toBe(6);
  });

  it("fills every one of the 3,168 cells from real plays, even where a down hardly happens", () => {
    const acc = new EpAccumulator();
    acc.add([row(1.5, 1, 10, 75), row(-1, 4, 15, 98), row(2, 2, 5, 30), row(3, 3, 1, 10)]);
    const t = buildEpTable(acc, [2016, 2025], "now");
    expect(epTableSchema.safeParse(t).success).toBe(true);
    expect(t.ep.flat(3).every((v) => Number.isFinite(v))).toBe(true);
    expect(t.ep.flat(3)).toHaveLength(3168);
    expect(t.plays).toBe(4);
    expect(at(t, 1, 10, 75)).toBe(1.5);
    expect(at(t, 1, 10, 5)).toBe(1.5); // nothing else on first down anywhere
  });

  it("refuses to build with a down that has no plays at all", () => {
    const acc = new EpAccumulator();
    acc.add([row(1, 1, 10, 75)]);
    expect(() => buildEpTable(acc, [2016, 2025], "now")).toThrow(/down 2/);
  });
});

describe("sanity checks for the real table", () => {
  // A football-shaped made-up table passes; break each property and it fails.
  function table(value: (down: number, yards: number) => number) {
    const ep = [0, 1].map(() => [1, 2, 3, 4].map((down) => [0, 1, 2, 3].map(() => Array.from({ length: 99 }, (_, i) => value(down, i + 1)))));
    return epTableSchema.parse({ schemaVersion: 1, builtAt: "now", seasons: [2016, 2025], plays: 400_000, ep, scores: SCORES });
  }
  const good = (down: number, yards: number) => 6 - 0.07 * yards - 0.5 * (down - 1);
  it("passes a sensible table", () => expect(sanityProblems(table(good))).toEqual([]));
  it("catches a weak goal line, a positive own 1, a fourth down that beats first, and too few plays", () => {
    expect(sanityProblems(table((d, y) => good(d, y) - 1.2))).toHaveLength(1);
    expect(sanityProblems(table((d, y) => good(d, y) + 1)).join()).toMatch(/own 1/);
    expect(sanityProblems(table((d, y) => 6 - 0.07 * y + 0.3 * (d - 1))).join()).toMatch(/does not beat 4th/);
    expect(sanityProblems({ ...table(good), plays: 10 }).join()).toMatch(/only 10 plays/);
  });
  it("catches missing score values, values from another season, too few scoring plays, and late scores worth less", () => {
    expect(sanityProblems({ ...table(good), scores: undefined }).join()).toMatch(/no score values/);
    expect(sanityProblems({ ...table(good), scores: { ...SCORES, season: 2024 } }).join()).toMatch(/not the table's last season/);
    expect(sanityProblems({ ...table(good), scores: { ...SCORES, plays: { ...SCORES.plays, safeties: 1 } } }).join()).toMatch(/too few plays/);
    expect(sanityProblems({ ...table(good), scores: { ...SCORES, touchdown: [6.2, 5.8] } }).join()).toMatch(/late in a half/);
  });
});

describe("score values", () => {
  const s = (more: Record<string, unknown>) => ({ ep: 2, epa: 1, half_seconds_remaining: 1000, touchdown: 0, safety: 0, posteam: "A", td_team: null, play_type: "pass", field_goal_result: null, ...more });
  it("are the median of ep + epa per kind of score and late-half flag, offensive touchdowns on passes and runs only", () => {
    const rows = [
      s({ touchdown: 1, td_team: "A", ep: 3, epa: 2.8 }), s({ touchdown: 1, td_team: "A", ep: 1, epa: 4.9 }), s({ touchdown: 1, td_team: "A", ep: 4, epa: 2, play_type: "run" }),
      s({ touchdown: 1, td_team: "A", ep: 4, epa: 2.3, half_seconds_remaining: 100 }),
      s({ touchdown: 1, td_team: "B", ep: 2, epa: -8 }), // the defense scored
      s({ touchdown: 1, td_team: "A", ep: 0, epa: 9, play_type: "kickoff" }), // a return
      s({ play_type: "field_goal", field_goal_result: "made", ep: 2, epa: -0.1 }), s({ play_type: "field_goal", field_goal_result: "made", ep: 2, epa: 0.1 }),
      s({ play_type: "field_goal", field_goal_result: "missed", ep: 2, epa: -2 }),
      s({ play_type: "field_goal", field_goal_result: "made", ep: 1, epa: 1.8, half_seconds_remaining: 5 }),
      s({ safety: 1, ep: -0.5, epa: -3 }),
      s({ touchdown: 1, td_team: "A", ep: Number.NaN, epa: 1 }),
    ];
    expect(measureScores(rows, 2025)).toEqual({ season: 2025, touchdown: [5.9, 6.3], fieldGoal: [2, 2.8], safety: -3.5, plays: { touchdowns: 4, fieldGoals: 3, safeties: 1 } });
  });
  it("are null when a kind of score is missing, and go into the table", () => {
    expect(measureScores([s({ touchdown: 1, td_team: "A" })], 2025)).toBeNull();
    const acc = new EpAccumulator();
    acc.add([1, 2, 3, 4].map((d) => row(1, d, 10, 50)));
    expect(buildEpTable(acc, [2016, 2025], "now", SCORES).scores).toEqual(SCORES);
  });
});
