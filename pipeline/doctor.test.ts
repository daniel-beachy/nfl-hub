import { describe, expect, test } from "vitest";
import { formatReport, probeSources, type SourceProbe } from "./doctor.ts";
import { fakeAdapter, fullTeams, noHttp, parsed } from "./sources/testing.ts";
import { SourceError } from "./lib/http.ts";

describe("doctor", () => {
  test("a book that only lacks a team that is out is ok, as in the pipeline (Z1-17)", async () => {
    const teams = fullTeams(0.05);
    delete teams.superBowl!.MIA;
    const book = fakeAdapter({ id: "draftkings", result: () => parsed({ teams }) });
    const out = { ...fullTeams(), superBowl: { ...fullTeams().superBowl, MIA: 0 } };
    const fpi = fakeAdapter({ id: "espn-fpi", kind: "forecast", result: () => parsed({ teams: out }) });
    const both = await probeSources([book, fpi], noHttp, "2026-12-20", false);
    expect(both[0]).toMatchObject({ id: "draftkings", status: "ok", short: [], issues: [], coverage: { superBowl: 31 } });
    // Asked for the book alone, the reference is still consulted, and not reported.
    const alone = await probeSources([book], noHttp, "2026-12-20", false, [fpi]);
    expect(alone.map((p) => [p.id, p.status])).toEqual([["draftkings", "ok"]]);
    const [without] = await probeSources([book], noHttp, "2026-12-20", false) as [SourceProbe];
    expect([without.status, without.short]).toEqual(["partial", ["superBowl"]]);
  });

  test("a healthy source is one OK line", async () => {
    const [probe] = await probeSources([fakeAdapter()], noHttp, "2026-11-13", false) as [SourceProbe];
    expect(probe.status).toBe("ok");
    expect(probe.short).toEqual([]);
    expect(formatReport([probe], [])).toMatch(/^polymarket\s+standard\s+OK\s+\S+\s+superBowl 32, conference 32, division 32, playoffs 32, wins 32$/m);
  });

  test("a failing source shows its kind, message and what is short", async () => {
    const adapter = fakeAdapter({ result: () => Promise.reject(new SourceError("empty-response", "Empty response from https://x")) });
    const [probe] = await probeSources([adapter], noHttp, "2026-11-13", false) as [SourceProbe];
    const report = formatReport([probe], [{ file: "pbp/play_by_play_2026.parquet", status: "missing", updatedAt: null, ageHours: null }]);
    expect(report).toContain("ERROR");
    expect(report).toContain("short of expected: superBowl, conference, division, playoffs");
    expect(report).toContain("empty-response: Empty response from https://x");
    expect(report).toMatch(/pbp\/play_by_play_2026\.parquet\s+MISSING\s+not in the release/);
  });
});
