import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ModelPoint, ModelSeason } from "../shared/model.ts";
import type { AwardCandidate, Snapshot, SourceBlock, TeamValues } from "../shared/snapshot.ts";
import { TEAM_IDS, type TeamId } from "../shared/teams.ts";
import { candidateKey, cleanName, compileSeason, consensusValue, hubLookup, median, readable, weekPoints, wholeBoard } from "./compile.ts";

const now = new Date("2026-11-15T09:00:00Z");

/** A block with `value` for every team in `teams` (default all 32). */
function block(metric: keyof TeamValues, value: number, extra: Partial<SourceBlock> = {}, teams: readonly TeamId[] = TEAM_IDS): SourceBlock {
  return {
    status: "ok", fetchedAt: "2026-11-01T08:00:00Z", observedAt: null, durationMs: 1, error: null, issues: [],
    teams: Object.fromEntries(teams.map((t) => [t, { [metric]: value }])), awards: {}, coverage: { [metric]: teams.length }, raw: {},
    ...extra,
  };
}
function snap(date: string, sources: Snapshot["sources"], gamesInProgress = false): Snapshot {
  return { schemaVersion: 1, season: 2026, date, capturedAt: `${date}T08:00:00Z`, context: { phase: "regular", lastCompletedWeek: null, gamesInProgress }, sources };
}
function point(date: string, week: number, weekComplete: boolean, superBowl: number): ModelPoint {
  const teams = Object.fromEntries(TEAM_IDS.map((t) => [t, { rating: 1500, playoffs: 0.4, division: 0.25, seed1: 0.06, conference: 0.06, superBowl, wins: 8.5 }])) as ModelPoint["teams"];
  return { date, week, phase: week === 0 ? "preseason" : "regular", weekComplete, gamesPlayed: week * 16, gamesLeft: 272 - week * 16, teams };
}
function model(points: ModelPoint[], pendingDates: string[] | null): ModelSeason {
  return {
    schemaVersion: 1, season: 2026, generatedAt: now.toISOString(), sims: 1000, params: { k: 22, hfa: 52, regress: 0.45 }, inputHash: "x", gamesUpdatedAt: "x", points,
    current: pendingDates && {
      date: points.at(-1)!.date,
      winDist: Object.fromEntries(TEAM_IDS.map((t) => [t, Array(18).fill(1 / 18)])) as Record<TeamId, number[]>,
      games: pendingDates.map((date, i) => ({ id: `g${i}`, week: 9, date, home: "KC", away: "BUF", homeWinProb: 0.5 })),
    },
  };
}

describe("consensus", () => {
  it("median of two or more markets; nothing from one market; forecasts never count", () => {
    expect(median([0.1, 0.3, 0.2])).toBe(0.2);
    expect(median([0.1, 0.2])).toBeCloseTo(0.15);
    const s = snap("2026-11-01", { draftkings: block("superBowl", 0.03125), polymarket: block("superBowl", 0.03), "espn-fpi": block("superBowl", 0.9) });
    expect(consensusValue(s, "superBowl", "KC")).toBe(0.0306);
    expect(consensusValue(snap("2026-11-01", { draftkings: block("superBowl", 0.03), "espn-fpi": block("superBowl", 0.04) }), "superBowl", "KC")).toBeNull();
  });

  it("never mixes de-vigged and raw values", () => {
    // A complete Super Bowl group was de-vigged; Bovada with only KC listed is raw.
    const twoDevigOneRaw = snap("2026-11-01", {
      draftkings: block("superBowl", 0.03), kalshi: block("superBowl", 0.05), bovada: block("superBowl", 0.5, {}, ["KC"]),
    });
    expect(consensusValue(twoDevigOneRaw, "superBowl", "KC")).toBe(0.04);
    // Playoffs is de-vigged only where the block says so; here the raw pair wins.
    const oneDevigTwoRaw = snap("2026-11-01", {
      draftkings: block("playoffs", 0.6, { normalized: { playoffs: true } }), kalshi: block("playoffs", 0.7, { normalized: { playoffs: false } }), polymarket: block("playoffs", 0.8),
    });
    expect(consensusValue(oneDevigTwoRaw, "playoffs", "KC")).toBe(0.75);
    // One of each: no consensus.
    const oneEach = snap("2026-11-01", { draftkings: block("playoffs", 0.6, { normalized: { playoffs: true } }), kalshi: block("playoffs", 0.7) });
    expect(consensusValue(oneEach, "playoffs", "KC")).toBeNull();
  });

  it("a division counts as de-vigged only when its four teams are all in the block", () => {
    const afcWest: TeamId[] = ["KC", "LV", "LAC", "DEN"];
    const s = snap("2026-11-01", {
      draftkings: block("division", 0.5, {}, afcWest), polymarket: block("division", 0.6, {}, afcWest), kalshi: block("division", 0.9, {}, ["KC", "LV", "LAC"]),
    });
    expect(consensusValue(s, "division", "KC")).toBe(0.55);
  });

  it("wins have one basis; rounded to 2 decimals", () => {
    const s = snap("2026-11-01", { bovada: block("wins", 10.5), draftkings: block("wins", 11.25) });
    expect(consensusValue(s, "wins", "KC")).toBe(10.88);
  });
});

describe("what is put right when old snapshots are read", () => {
  const odds = (values: Partial<Record<TeamId, number>>, extra: Partial<SourceBlock> = {}): SourceBlock =>
    ({ ...block("division", 0, extra, []), teams: Object.fromEntries(Object.entries(values).map(([t, v]) => [t, { division: v }])) });
  const fpi = odds({ KC: 0.3, LV: 0.001, LAC: 0, DEN: 0.699 });

  it("takes the margin out of a group that lacks only teams that are out (QA-M1-9)", () => {
    const s = readable(snap("2026-12-07", { "espn-fpi": fpi, draftkings: odds({ KC: 0.4, DEN: 0.8 }), polymarket: odds({ KC: 0.35, LV: 0, LAC: 0, DEN: 0.65 }) }));
    expect(s.sources.draftkings!.teams).toEqual({ KC: { division: 0.3333 }, DEN: { division: 0.6667 } });
    // Now on one basis with the complete market, so both count.
    expect(consensusValue(s, "division", "KC")).toBe(0.3417);
    expect(consensusValue(s, "division", "LV")).toBeNull();
    // The snapshot's own record of who is out counts too, without any other source.
    const own = readable(snap("2026-12-07", { bovada: odds({ KC: 0.4, DEN: 0.8 }, { raw: { "divisionSettled.LV": 0, "divisionSettled.LAC": 0 } }) }));
    expect(own.sources.bovada!.teams.DEN).toEqual({ division: 0.6667 });
  });

  it("leaves a group as quoted when a missing team may still be in it, or has won it, or too little is there", () => {
    const raw = { KC: { division: 0.4 }, DEN: { division: 0.8 } };
    expect(readable(snap("2026-12-07", { draftkings: odds({ KC: 0.4, DEN: 0.8 }) })).sources.draftkings!.teams).toEqual(raw);
    expect(readable(snap("2026-12-07", { "espn-fpi": odds({ LV: 0.2, LAC: 0 }), draftkings: odds({ KC: 0.4, DEN: 0.8 }) })).sources.draftkings!.teams).toEqual(raw);
    const won = readable(snap("2026-12-07", { "espn-fpi": odds({ LV: 0.99, LAC: 0 }), draftkings: odds({ KC: 0.4, DEN: 0.8 }) }));
    expect(won.sources.draftkings!.teams).toEqual(raw);
    expect(readable(snap("2026-12-07", { "espn-fpi": fpi, draftkings: odds({ KC: 0.4 }) })).sources.draftkings!.teams).toEqual({ KC: { division: 0.4 } });
    // A forecast is never rescaled, and a complete group already was.
    expect(readable(snap("2026-12-07", { "espn-fpi": odds({ KC: 0.6, DEN: 0.6 }), kalshi: odds({ KC: 0.5, LV: 0, LAC: 0, DEN: 0.5 }) })).sources["espn-fpi"]!.teams.KC).toEqual({ division: 0.6 });
  });

  it("leaves out Bovada's win totals from the old tracker, which measured something else (QA-M1-3)", () => {
    const s = { ...snap("2026-10-20", { bovada: block("wins", 9.5), "espn-fpi": block("wins", 12) }), imported: { from: "nfl-season-tracker-v3", importedAt: "2026-11-15T00:00:00.000Z", note: "x" } } as Snapshot;
    expect(readable(s).sources.bovada!.teams.KC!.wins).toBeUndefined();
    expect(readable(s).sources["espn-fpi"]!.teams.KC!.wins).toBe(12);
    expect(readable(snap("2026-12-20", { bovada: block("wins", 9.5) })).sources.bovada!.teams.KC!.wins).toBe(9.5);
    expect(s.sources.bovada!.teams.KC!.wins).toBe(9.5); // the snapshot itself is untouched
  });

  it("names a candidate without a code in brackets, and one player's odd spelling (QA-M1-10, 11)", () => {
    expect(cleanName("Mike Washington Jr. (LV).")).toBe("Mike Washington Jr.");
    expect(cleanName("Chris Johnson (CLEM)")).toBe("Chris Johnson");
    expect(cleanName("Jaxson Smith-Njigba")).toBe("Jaxon Smith-Njigba");
    expect(cleanName("Jaxson Dart")).toBe("Jaxson Dart");
  });
});

describe("hubLookup", () => {
  const m = model([point("2026-09-09", 0, true, 0.01), point("2026-09-11", 1, false, 0.02), point("2026-09-15", 1, true, 0.03)], ["2026-09-17", "2026-09-20"]);
  const at = hubLookup(m);

  it("the latest point on or before the date; preseason stands for earlier dates", () => {
    expect(at("2026-09-01")!.date).toBe("2026-09-09");
    expect(at("2026-09-09")!.date).toBe("2026-09-09");
    expect(at("2026-09-13")!.date).toBe("2026-09-11");
    expect(at("2026-09-17")!.date).toBe("2026-09-15");
  });

  it("no value once an unplayed game day has passed (the model stage is behind)", () => {
    expect(at("2026-09-18")).toBeNull();
    // A finished season has nothing pending: the last point holds.
    expect(hubLookup(model(m.points, null))("2027-03-01")!.date).toBe("2026-09-15");
    expect(hubLookup(null)("2026-09-15")).toBeNull();
  });
});

describe("daily series: alignment and gaps", () => {
  const snapshots = [
    snap("2026-11-01", { draftkings: block("superBowl", 0.03), polymarket: block("superBowl", 0.04) }),
    snap("2026-11-02", { draftkings: block("superBowl", 0.031) }),
    snap("2026-11-05", { draftkings: block("superBowl", 0.032), polymarket: block("superBowl", 0.05), bovada: block("wins", 9, {}, ["KC"]) }),
  ];
  const m = model([point("2026-09-09", 0, true, 0.01), point("2026-11-02", 8, true, 0.02)], ["2026-11-08"]);
  const { daily } = compileSeason({ season: 2026, snapshots, model: m }, now)!;

  it("one shared axis of snapshot dates; every array aligned to it, null where a source had nothing", () => {
    expect(daily.dates).toEqual(["2026-11-01", "2026-11-02", "2026-11-05"]);
    const sb = daily.metrics.superBowl!;
    expect(sb.draftkings!.teams.KC).toEqual([0.03, 0.031, 0.032]);
    expect(sb.polymarket!.teams.KC).toEqual([0.04, null, 0.05]);
    expect(sb.consensus!.teams.KC).toEqual([0.035, null, 0.041]);
    expect(sb.hub!.teams.KC).toEqual([0.01, 0.02, 0.02]);
    for (const s of Object.values(sb)) for (const v of Object.values(s!.teams)) expect(v).toHaveLength(3);
  });

  it("a source or team with no value at all is absent, so a tab exists exactly when there is data", () => {
    expect(daily.metrics.superBowl!.bovada).toBeUndefined();
    expect(daily.metrics.superBowl!.kalshi).toBeUndefined();
    expect(Object.keys(daily.metrics.wins!.bovada!.teams)).toEqual(["KC"]);
    expect(daily.metrics.wins!.consensus).toBeUndefined();
  });

  it("availability counts calendar days without a value in the 7 ending on the last date", () => {
    expect(daily.metrics.superBowl!.draftkings!.availability).toEqual({ firstDate: "2026-11-01", lastDate: "2026-11-05", daysMissingInLast7: 4 });
    expect(daily.metrics.superBowl!.polymarket!.availability).toEqual({ firstDate: "2026-11-01", lastDate: "2026-11-05", daysMissingInLast7: 5 });
    // The hub has a value for every day up to the next unplayed game day.
    expect(daily.metrics.superBowl!.hub!.availability.daysMissingInLast7).toBe(0);
  });

  it("a season with no snapshots uses the model's points as its axis", () => {
    const pre = compileSeason({ season: 2026, snapshots: [], model: m }, now)!;
    expect(pre.daily.dates).toEqual(["2026-09-09", "2026-11-02"]);
    expect(Object.keys(pre.daily.metrics.superBowl!)).toEqual(["hub"]);
    expect(compileSeason({ season: 2026, snapshots: [], model: null }, now)).toBeNull();
  });
});

describe("weekly series", () => {
  const m = model(
    [point("2026-09-09", 0, true, 0.01), point("2026-09-11", 1, false, 0.015), point("2026-09-15", 1, true, 0.02), point("2026-09-22", 2, true, 0.03), point("2026-09-29", 3, true, 0.04)],
    null,
  );
  const snapshots = [
    snap("2026-09-08", { draftkings: block("superBowl", 0.1) }),
    snap("2026-09-11", { draftkings: block("superBowl", 0.11) }),
    snap("2026-09-15", { draftkings: block("superBowl", 0.12) }, true), // games in progress: skipped
    snap("2026-09-16", { draftkings: block("superBowl", 0.13) }),
    snap("2026-09-30", { draftkings: block("superBowl", 0.15) }),
  ];

  it("week 0 is the last snapshot before kickoff; each week the first clean snapshot after it ends", () => {
    const w = weekPoints(snapshots, m);
    expect(w.map((p) => [p.week, p.date, p.snapshot?.date ?? null])).toEqual([
      [0, "2026-09-08", "2026-09-08"],
      [1, "2026-09-16", "2026-09-16"],
      [2, "2026-09-22", null], // no snapshot before week 3 ended: hub only, dated the week's end
      [3, "2026-09-30", "2026-09-30"],
    ]);
  });

  it("a snapshot from before the week's last game is not that week's point, whatever its UTC date (QA-M1-1)", () => {
    const at = (date: string, time: string, lastCompletedWeek: number | null, phase: "regular" | "postseason" = "regular"): Snapshot => ({
      ...snap(date, { draftkings: block("superBowl", 0.1) }), capturedAt: `${date}T${time}:00.000Z`, context: { phase, lastCompletedWeek, gamesInProgress: false },
    });
    // 01:12 UTC on Tuesday is Monday evening, before kickoff; 04:22 can be after the game, and the context knows.
    expect(weekPoints([at("2026-09-22", "01:12", 1), at("2026-09-23", "15:28", 2)], m).find((p) => p.week === 2)!.date).toBe("2026-09-23");
    expect(weekPoints([at("2026-09-22", "04:22", 2), at("2026-09-23", "15:28", 2)], m).find((p) => p.week === 2)!.date).toBe("2026-09-22");
    // Without a week count the time decides.
    expect(weekPoints([at("2026-09-22", "01:12", null), at("2026-09-23", "01:12", null)], m).find((p) => p.week === 2)!.date).toBe("2026-09-23");
    expect(weekPoints([at("2026-09-22", "08:00", 18, "postseason")], m).find((p) => p.week === 2)!.date).toBe("2026-09-22");
    expect(weekPoints([at("2026-09-22", "01:12", 18, "postseason")], m).find((p) => p.week === 2)!.snapshot).toBeUndefined();
  });

  it("the weekly file: week numbers aligned with dates, the hub from each week's own point", () => {
    const { weekly, daily } = compileSeason({ season: 2026, snapshots, model: m }, now)!;
    expect(weekly.weeks).toEqual([0, 1, 2, 3]);
    expect(weekly.metrics.superBowl!.draftkings!.teams.KC).toEqual([0.1, 0.13, null, 0.15]);
    expect(weekly.metrics.superBowl!.hub!.teams.KC).toEqual([0.01, 0.02, 0.03, 0.04]);
    expect(weekly.metrics.superBowl!.draftkings!.availability).toEqual(daily.metrics.superBowl!.draftkings!.availability);
  });

  it("without a model file the calendar comes from the snapshots' lastCompletedWeek", () => {
    const withContext = [
      { ...snap("2026-09-08", { draftkings: block("superBowl", 0.1) }), context: { phase: "preseason" as const, lastCompletedWeek: null, gamesInProgress: false } },
      { ...snap("2026-09-15", { draftkings: block("superBowl", 0.12) }), context: { phase: "regular" as const, lastCompletedWeek: 1, gamesInProgress: false } },
      { ...snap("2026-09-16", { draftkings: block("superBowl", 0.13) }), context: { phase: "regular" as const, lastCompletedWeek: 1, gamesInProgress: false } },
    ];
    expect(weekPoints(withContext, null).map((p) => [p.week, p.date])).toEqual([[0, "2026-09-08"], [1, "2026-09-15"]]);
  });
});

describe("awards", () => {
  const cand = (name: string, prob: number, team: TeamId | null = null): AwardCandidate => ({ playerId: null, name, team, prob });
  const awardBlock = (list: AwardCandidate[]): SourceBlock => ({ ...block("superBowl", 0.03), awards: { mvp: list } });

  it("the same person across sources: case, punctuation and suffixes ignored", () => {
    expect(candidateKey({ playerId: null, name: "Marvin Harrison Jr." })).toBe(candidateKey({ playerId: null, name: "marvin harrison" }));
    expect(candidateKey({ playerId: "00-1", name: "X" })).toBe("id:00-1");
  });

  it("candidates aligned to the axis, consensus only where two markets list the player", () => {
    const snapshots = [
      snap("2026-11-01", { draftkings: awardBlock([cand("Josh Allen", 0.5, "BUF"), cand("Joe Burrow", 0.4)]), polymarket: awardBlock([cand("josh allen", 0.6)]) }),
      snap("2026-11-02", { draftkings: awardBlock([cand("Joe Burrow", 0.55)]) }),
    ];
    const { daily } = compileSeason({ season: 2026, snapshots, model: null }, now)!;
    const dk = daily.awards.mvp!.draftkings!;
    expect(dk.candidates).toEqual([
      { playerId: null, name: "Joe Burrow", team: null, values: [0.4, 0.55] },
      { playerId: null, name: "Josh Allen", team: "BUF", values: [0.5, null] },
    ]);
    expect(daily.awards.mvp!.consensus!.candidates).toEqual([{ playerId: null, name: "Josh Allen", team: "BUF", values: [0.55, null] }]);
    expect(daily.awards.mvp!.consensus!.availability).toEqual({ firstDate: "2026-11-01", lastDate: "2026-11-01", daysMissingInLast7: 6 });
  });

  it("one person is one candidate under one name in every source (QA-M1-10)", () => {
    const snapshots = [
      snap("2026-11-01", {
        draftkings: awardBlock([cand("Jaxon Smith-Njigba", 0.5), cand("A.J. Brown", 0.2)]), polymarket: awardBlock([cand("Jaxson Smith-Njigba", 0.7), cand("AJ Brown", 0.3)]), kalshi: awardBlock([cand("Jaxon Smith-Njigba", 0.6)]),
      }),
    ];
    const mvp = compileSeason({ season: 2026, snapshots, model: null }, now)!.daily.awards.mvp!;
    expect(mvp.consensus!.candidates.map((c) => [c.name, c.values[0]])).toEqual([["Jaxon Smith-Njigba", 0.6], ["A.J. Brown", 0.25]]);
    expect(mvp.polymarket!.candidates.map((c) => c.name)).toEqual(["Jaxon Smith-Njigba", "A.J. Brown"]);
  });

  it("drops unnamed slots from old snapshots, and ranks by the source's newest board (B8)", () => {
    const slots = [cand("Player A", 0.5), cand("Player AB", 0.5), cand("Other", 0.5)];
    const snapshots = [
      snap("2026-11-01", { polymarket: awardBlock([...slots, cand("Aaron Donald", 0.9), cand("Josh Allen", 0.3)]), kalshi: awardBlock(slots) }),
      snap("2026-11-02", { polymarket: awardBlock([cand("Joe Burrow", 0.2), cand("Josh Allen", 0.4)]) }),
      snap("2026-11-03", { draftkings: awardBlock([cand("Josh Allen", 0.4)]) }),
    ];
    const { daily } = compileSeason({ season: 2026, snapshots, model: null }, now)!;
    expect(daily.awards.mvp!.polymarket!.candidates.map((c) => c.name)).toEqual(["Josh Allen", "Joe Burrow", "Aaron Donald"]);
    // A source with nothing but slots has no odds, and two sources' slots make no consensus.
    expect(daily.awards.mvp!.kalshi).toBeUndefined();
    expect(daily.awards.mvp!.consensus).toBeUndefined();
  });

  it("leaves out a board when someone who is not on it may be the favorite (Z1-5)", () => {
    // DraftKings through ESPN on 2026-12-28: Shanahan and Tate were on no list.
    expect(wholeBoard([cand("Dan Campbell", 0.09), cand("Kellen Moore", 0.01), cand("Aaron Glenn", 0.01)])).toBe(false);
    expect(wholeBoard([cand("Fernando Mendoza", 0.4082), cand("Jeremiyah Love", 0.05), cand("KC Concepcion", 0.04)])).toBe(false);
    // Short of 1, but nobody can be ahead of the leader; unnamed slots don't count.
    expect(wholeBoard([cand("Patrick Mahomes", 0.66), cand("George Kittle", 0.11)])).toBe(true);
    expect(wholeBoard([cand("Coach A", 0.5), cand("Coach B", 0.5), cand("Jim Harbaugh", 0.23)])).toBe(false);
    const snapshots = [snap("2026-12-28", { draftkings: awardBlock([cand("Dan Campbell", 0.09)]), kalshi: awardBlock([cand("Kyle Shanahan", 0.7), cand("Dan Campbell", 0.01)]), polymarket: awardBlock([cand("Kyle Shanahan", 0.7), cand("Dan Campbell", 0.01)]) })];
    const mvp = compileSeason({ season: 2026, snapshots, model: null }, now)!.daily.awards.mvp!;
    expect(mvp.draftkings).toBeUndefined();
    expect(mvp.consensus!.candidates.map((c) => [c.name, c.values[0]])).toEqual([["Kyle Shanahan", 0.7], ["Dan Campbell", 0.01]]);
  });

  it("gives DraftKings' coaches no team: ESPN has the last one they played for (Z1-12)", () => {
    const list = [cand("Kellen Moore", 0.6, "DAL"), cand("Aaron Glenn", 0.4, "NO")];
    const s = readable(snap("2026-12-28", { draftkings: { ...awardBlock(list), awards: { coy: list, mvp: [cand("Josh Allen", 0.9, "BUF")] } } }));
    expect(s.sources.draftkings!.awards.coy!.map((c) => c.team)).toEqual([null, null]);
    expect(s.sources.draftkings!.awards.mvp![0]!.team).toBe("BUF");
  });

  it("the real snapshots compile without a placeholder", () => {
    const dir = join(import.meta.dirname, "../data/snapshots/2026");
    // Every tenth day is enough to cover the weeks with placeholders (to 2026-11-10) and those after.
    const snapshots = readdirSync(dir).filter((f, i) => f.endsWith(".json") && i % 10 === 0).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Snapshot);
    expect(snapshots.some((s) => Object.values(s.sources.polymarket?.awards ?? {}).some((l) => l.some((c) => c.name === "Player A")))).toBe(true);
    const { daily, weekly } = compileSeason({ season: 2026, snapshots, model: null }, now)!;
    for (const f of [daily, weekly]) for (const m of Object.values(f.awards)) for (const s of Object.values(m!)) expect(s!.candidates.filter((c) => /^(player|coach|team) [a-z]{1,2}$|^other$/i.test(c.name))).toEqual([]);
  });
});
