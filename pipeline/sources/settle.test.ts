import { describe, expect, test } from "vitest";
import type { SourceBlock } from "../../shared/snapshot.ts";
import { TEAM_IDS } from "../../shared/teams.ts";
import { finalize } from "./finalize.ts";
import { awardDecided, settleCoverage, settledBy, settleSnapshot } from "./settle.ts";
import { fakeAdapter, fullTeams, parsed } from "./testing.ts";

const ctx = { season: 2026, date: "2026-12-09" };
const block = (teams = fullTeams(0.05), id: "draftkings" | "espn-fpi" | "kalshi" | "polymarket" = "draftkings"): SourceBlock => ({
  ...finalize(fakeAdapter({ id }), parsed({ teams }), ctx), fetchedAt: "2026-12-09T16:00:00.000Z", durationMs: 1,
});
/** A reference block with the given values on top of an even, healthy set. */
const reference = (over: Record<string, Partial<Record<"superBowl" | "division" | "playoffs", number>>>, id: "espn-fpi" | "kalshi" = "espn-fpi") => {
  const b = block(fullTeams(), id);
  for (const [t, v] of Object.entries(over)) Object.assign(b.teams[t as "MIA"]!, v);
  return b;
};

describe("settledBy", () => {
  test("every reference must agree", () => {
    const fpi = reference({ MIA: { superBowl: 0 }, NYJ: { superBowl: 0.001 } });
    const kalshi = reference({ MIA: { superBowl: 0.01 }, NYJ: { superBowl: 0.03 } }, "kalshi");
    expect(settledBy([fpi, kalshi], "superBowl", "MIA")).toBe(0);
    expect(settledBy([fpi, kalshi], "superBowl", "NYJ")).toBeUndefined();
    expect(settledBy([reference({ SF: { division: 1 } }), reference({ SF: { division: 0.985 } }, "kalshi")], "division", "SF")).toBe(1);
    expect(settledBy([], "division", "SF")).toBeUndefined();
  });

  test("a near-lock the markets price with a margin is settled in; a live long shot is not out", () => {
    // KC to make the playoffs on 2026-12-14 (issue #8), and DET to win the Super Bowl on 2026-12-15.
    const kc = [reference({ KC: { playoffs: 1 } }), reference({ KC: { playoffs: 0.975 } }, "kalshi"), reference({ KC: { playoffs: 0.9685 } }, "kalshi")];
    expect(settledBy(kc, "playoffs", "KC")).toBe(1);
    expect(settledBy([reference({ KC: { playoffs: 0.94 } })], "playoffs", "KC")).toBeUndefined();
    const det = [reference({ DET: { superBowl: 0.04 } }), reference({ DET: { superBowl: 0.0324 } }, "kalshi")];
    expect(settledBy(det, "superBowl", "DET")).toBeUndefined();
  });
});

describe("settleCoverage", () => {
  test("a book that pulled eliminated and clinched teams is ok, with nothing invented", () => {
    const teams = fullTeams(0.05);
    for (const t of ["MIA", "TEN"] as const) for (const m of ["superBowl", "conference", "division", "playoffs"] as const) delete teams[m]![t];
    delete teams.division!.SF;
    const dk = block(teams);
    expect(dk.status).toBe("partial");
    const fpi = reference({ MIA: { superBowl: 0, division: 0, playoffs: 0 }, TEN: { superBowl: 0, division: 0, playoffs: 0.001 }, SF: { division: 1 } });
    const fpiConference = { ...fpi, teams: { ...fpi.teams, MIA: { ...fpi.teams.MIA, conference: 0 }, TEN: { ...fpi.teams.TEN, conference: 0 } } };
    const b = settleCoverage(dk, [fpiConference]);
    expect([b.status, b.error, b.issues]).toEqual(["ok", null, []]);
    expect(b.teams.MIA?.superBowl).toBeUndefined();
    expect(b.coverage).toEqual(dk.coverage);
    expect(b.raw).toMatchObject({ "superBowlSettled.MIA": 0, "divisionSettled.SF": 1, "playoffsSettled.TEN": 0 });
  });

  test("a gap the references do not explain stays, naming the teams", () => {
    const teams = fullTeams(0.05);
    delete teams.division!.SF;
    delete teams.division!.BUF;
    const b = settleCoverage(block(teams), [reference({ SF: { division: 1 } })]);
    expect(b.status).toBe("partial");
    expect(b.error).toMatchObject({ kind: "team-coverage", detail: "division" });
    expect(b.error!.message).toBe("division has 30 of 32 teams; missing and not settled: BUF; 1 more missing but settled");
    expect(b.raw["divisionSettled.SF"]).toBeUndefined();
  });

  test("other issues are untouched; error and ok blocks pass through", () => {
    const teams = fullTeams(0.05);
    delete teams.division!.SF;
    const withAwards = finalize(fakeAdapter({ id: "draftkings", expects: { teams: ["division"], awards: ["mvp"] } }), parsed({ teams }), ctx);
    const b = settleCoverage({ ...withAwards, fetchedAt: "2026-12-09T16:00:00.000Z", durationMs: 1 }, [reference({ SF: { division: 1 } })]);
    expect(b.issues.map((i) => i.kind)).toEqual(["market-missing"]);
    expect(b.status).toBe("partial");
    const ok = block();
    expect(settleCoverage(ok, [])).toBe(ok);
  });
});

describe("a market that is gone altogether (Z1-1)", () => {
  const adapter = fakeAdapter({ id: "draftkings", expects: { teams: ["superBowl", "division"], awards: ["mvp"] } });
  const book = (over: { division?: boolean; mvp?: boolean }): SourceBlock => {
    const teams = fullTeams(0.05);
    if (!over.division) delete teams.division;
    const awards = over.mvp ? { mvp: [{ playerId: null, name: "Josh Allen", team: null, prob: 0.6 }] } : {};
    return { ...finalize(adapter, parsed({ teams, awards }), ctx), fetchedAt: "2027-01-11T16:00:00.000Z", durationMs: 1 };
  };
  const winners = new Set(["BUF", "BAL", "HOU", "KC", "PHI", "DET", "TB", "SF"]);
  const decided = (open: Record<string, number> = {}) => reference(Object.fromEntries(TEAM_IDS.map((t) => [t, { division: open[t] ?? (winners.has(t) ? 1 : 0) }])));

  test("is no failure once it is decided for every team", () => {
    const dk = book({ mvp: true });
    expect(dk.issues).toMatchObject([{ kind: "market-missing", detail: "division" }]);
    const b = settleCoverage(dk, [decided()]);
    expect([b.status, b.error, b.issues]).toEqual(["ok", null, []]);
    expect(b.raw).toMatchObject({ "divisionSettled.SF": 1, "divisionSettled.SEA": 0 });
    expect(b.coverage.division).toBeUndefined(); // nothing is invented
  });

  test("is one while a division is open, or when nobody else can say", () => {
    const dk = book({ mvp: true });
    expect(settleCoverage(dk, [decided({ CHI: 0.6, DET: 0.4 })])).toMatchObject({ status: "partial", error: { kind: "market-missing", message: "No division values" } });
    expect(settleCoverage(dk, []).status).toBe("partial");
  });

  test("an award is decided when every board that lists it has a winner", () => {
    const board = (prob: number, id: "kalshi" | "espn-fpi" = "kalshi") => ({ ...reference({}, id), awards: { mvp: [{ playerId: null, name: "Josh Allen", team: null, prob }] } });
    expect([awardDecided([board(0.99)], "mvp"), awardDecided([board(0.99), board(0.7)], "mvp"), awardDecided([reference({})], "mvp")]).toEqual([true, false, false]);
    expect(settleCoverage(book({ division: true }), [board(0.99)]).status).toBe("ok");
    expect(settleCoverage(book({ division: true }), [board(0.7)]).status).toBe("partial");
  });
});

describe("settleSnapshot", () => {
  test("a source is never its own reference, and error blocks are not references", () => {
    const kalshiTeams = fullTeams(0.05);
    delete kalshiTeams.superBowl!.MIA;
    const kalshi = block(kalshiTeams, "kalshi");
    const down: SourceBlock = { ...block(fullTeams(), "espn-fpi"), status: "error", error: { kind: "network", message: "x", httpStatus: null }, teams: {}, coverage: {} };
    expect(settleSnapshot({ kalshi, "espn-fpi": down }).kalshi!.status).toBe("partial");
    const fpi = reference({ MIA: { superBowl: 0 } });
    expect(settleSnapshot({ kalshi, "espn-fpi": fpi }).kalshi!.status).toBe("ok");
  });
});
