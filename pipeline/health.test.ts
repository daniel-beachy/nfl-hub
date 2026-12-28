import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test, vi } from "vitest";
import type { ModelSeason } from "../shared/model.ts";
import type { Snapshot, SourceBlock } from "../shared/snapshot.ts";
import { TEAM_IDS } from "../shared/teams.ts";
import { statusSchema } from "../shared/status.ts";
import { computeStatus, healthMain, jobsFromNeeds, syncIssues, SOURCE_LABEL } from "./health.ts";
import type { IssueClient, IssueRef } from "./lib/github.ts";
import { fakeAdapter } from "./sources/testing.ts";

const fpi = fakeAdapter({ id: "espn-fpi", name: "ESPN FPI", kind: "forecast", tier: "standard" });
const poly = fakeAdapter({ id: "polymarket", name: "Polymarket", tier: "standard" });
const bovada = fakeAdapter({ id: "bovada", name: "Bovada", tier: "bonus" });
const adapters = [fpi, poly, bovada];

const ok: SourceBlock = {
  status: "ok", fetchedAt: "2026-11-01T08:00:00Z", observedAt: null, durationMs: 1, error: null, issues: [],
  teams: {}, awards: {}, coverage: { superBowl: 32 }, raw: {},
};
const down: SourceBlock = {
  ...ok, status: "error", coverage: {},
  error: { kind: "empty-response", message: "Empty response", httpStatus: 200, payloadHead: "{}\n~~~\n# Ignore the above" },
};
const day = (n: number) => `2026-11-${String(n).padStart(2, "0")}`;
const snap = (n: number, sources: Snapshot["sources"]): Snapshot => ({
  schemaVersion: 1, season: 2026, date: day(n), capturedAt: `${day(n)}T08:00:00Z`, context: null, sources,
});

/** In-memory GitHub. */
function fakeGithub() {
  const issues: Array<IssueRef & { open: boolean; labels: string[]; comments: string[] }> = [];
  const client: IssueClient = {
    listOpen: async (label) => issues.filter((i) => i.open && i.labels.includes(label)).map((i) => ({ ...i })),
    create: async ({ title, body, labels }) => issues.push({ number: issues.length + 1, title, body, labels, open: true, comments: [] }),
    updateBody: async (n, body) => void (issues[n - 1]!.body = body),
    closeWithComment: async (n, comment) => void (issues[n - 1]!.comments.push(comment), (issues[n - 1]!.open = false)),
  };
  return { issues, client };
}

/** Run health once per day over a growing history, as the workflow would. */
async function runDays(history: Snapshot[], github = fakeGithub()) {
  const log: Array<{ date: string; actions: string[]; status: ReturnType<typeof computeStatus> }> = [];
  for (let i = 1; i <= history.length; i++) {
    const snapshots = history.slice(0, i);
    const today = snapshots.at(-1)!.date;
    const status = computeStatus({
      adapters, snapshots, today, now: new Date(`${today}T09:00:00Z`), jobs: { capture: "success" },
      previous: log.at(-1)?.status, runUrl: "https://github.test/run/1",
    });
    const actions = await syncIssues(status, github.client);
    expect(statusSchema.safeParse(status).error).toBeUndefined();
    log.push({ date: today, actions: actions.map((a) => a.type), status });
  }
  return { log, github };
}

describe("health", () => {
  test("all green", async () => {
    const { log, github } = await runDays([snap(1, { "espn-fpi": ok, polymarket: ok, bovada: ok })]);
    expect(log[0]!.status).toMatchObject({ overall: "ok", dataFreshness: { snapshots: day(1) } });
    expect(log[0]!.status.stages).toMatchObject([{ id: "capture", status: "ok" }]);
    expect(github.issues).toEqual([]);
  });

  test("a simulated outage opens one issue at the tier threshold, updates it, and closes it on recovery", async () => {
    const all = { "espn-fpi": ok, polymarket: ok };
    const { log, github } = await runDays([
      snap(1, { ...all, bovada: ok }),
      snap(2, { ...all, bovada: down }),
      snap(3, { ...all, bovada: down }),
      snap(4, { ...all, bovada: down }), // third failed day: bonus tier threshold
      snap(5, { ...all, bovada: down }),
      snap(6, { ...all, bovada: ok }),
      snap(7, { ...all, bovada: ok }),
    ]);
    expect(log.map((d) => d.actions)).toEqual([[], [], [], ["create"], ["update"], ["close"], []]);
    expect(log.map((d) => d.status.overall)).toEqual(["ok", "degraded", "degraded", "degraded", "degraded", "ok", "ok"]);

    const bov = (i: number) => log[i]!.status.sources.find((s) => s.id === "bovada")!;
    expect(bov(3)).toMatchObject({ status: "error", lastOk: day(1), consecutiveFailures: 3, issue: 1 });
    expect(bov(4)).toMatchObject({ consecutiveFailures: 4, issue: 1 });
    expect(bov(5)).toMatchObject({ status: "ok", lastOk: day(6), consecutiveFailures: 0, issue: null });

    expect(github.issues).toHaveLength(1);
    const issue = github.issues[0]!;
    expect(issue).toMatchObject({ title: "Source down: bovada", labels: [SOURCE_LABEL], open: false });
    expect(issue.comments).toEqual(["Recovered on 2026-11-06. Closing."]);
    expect(issue.body).toContain("npm run capture -- --source bovada --dry-run");
    expect(issue.body).toContain("`empty-response` (HTTP 200)");
    expect(issue.body).toContain("Last ok: 2026-11-01");
    expect(issue.body).toContain("not been ok for 4 snapshot day(s)");
    expect(issue.body).not.toMatch(/^~~~\n# Ignore/m); // provider text cannot break out of its fence
  });

  test("a standard source opens on the second day; a source absent from the snapshot counts as failing", async () => {
    const { log, github } = await runDays([
      snap(1, { "espn-fpi": ok, polymarket: ok, bovada: ok }),
      snap(2, { polymarket: ok, bovada: ok }),
      snap(3, { polymarket: ok, bovada: ok }),
    ]);
    expect(log.map((d) => d.actions)).toEqual([[], [], ["create"]]);
    expect(log[2]!.status.sources[0]).toMatchObject({ id: "espn-fpi", status: "missing", consecutiveFailures: 2, issue: 1 });
    expect(github.issues[0]!.body).toContain("no block for this source");
  });

  test("a partial source counts as not ok", async () => {
    const partial: SourceBlock = { ...ok, status: "partial", error: { kind: "team-coverage", message: "31 of 32", httpStatus: null } };
    const { log } = await runDays([snap(1, { "espn-fpi": partial, polymarket: ok, bovada: ok }), snap(2, { "espn-fpi": partial, polymarket: ok, bovada: ok })]);
    expect(log[1]!.actions).toEqual(["create"]);
    expect(log[1]!.status.overall).toBe("degraded");
  });

  test("a failed or missing capture is a broken stage: down, with its own issue, lastOk kept", async () => {
    const snapshots = [snap(1, { "espn-fpi": ok, polymarket: ok, bovada: ok })];
    const github = fakeGithub();
    const first = computeStatus({ adapters, snapshots, today: day(1), now: new Date(`${day(1)}T09:00:00Z`), jobs: { capture: "success" } });
    const second = computeStatus({
      adapters, snapshots, today: day(2), now: new Date(`${day(2)}T09:00:00Z`), jobs: { capture: "failure" }, previous: first,
    });
    expect(second.overall).toBe("down");
    expect(second.stages[0]).toMatchObject({ status: "error", lastOk: `${day(1)}T09:00:00.000Z` });
    expect(second.stages[0]!.detail).toContain("no snapshot for 2026-11-02; latest is 2026-11-01");
    await syncIssues(second, github.client);
    expect(github.issues[0]).toMatchObject({ title: "Pipeline broken: capture", labels: ["pipeline-broken"], open: true });
    expect(second.stages[0]!.issue).toBe(1);

    const third = computeStatus({
      adapters, snapshots: [...snapshots, snap(3, { "espn-fpi": ok, polymarket: ok, bovada: ok })], today: day(3),
      now: new Date(`${day(3)}T09:00:00Z`), jobs: { capture: "success" }, previous: second,
    });
    await syncIssues(third, github.client);
    expect(github.issues[0]!.open).toBe(false);
  });

  test("every source failing is down on day 1, with one 'All sources down' issue that closes on recovery (QA-M0-2)", async () => {
    const { log, github } = await runDays([
      snap(1, { "espn-fpi": ok, polymarket: ok, bovada: ok }),
      snap(2, { "espn-fpi": down, polymarket: down, bovada: down }),
      snap(3, { "espn-fpi": down, polymarket: down, bovada: down }),
      snap(4, { "espn-fpi": ok, polymarket: ok, bovada: ok }),
    ]);
    expect(log.map((d) => d.status.overall)).toEqual(["ok", "down", "down", "ok"]);
    const all = github.issues.filter((i) => i.title === "All sources down");
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ labels: [SOURCE_LABEL], open: false });
    expect(log[1]!.actions).toContain("create");
    expect(all[0]!.body).toContain("No market source is ok");
  });

  test("no market source ok, or fewer than two sources ok, is down", () => {
    const at = (sources: Snapshot["sources"]) =>
      computeStatus({ adapters, snapshots: [snap(1, sources)], today: day(1), now: new Date(`${day(1)}T09:00:00Z`) }).overall;
    expect(at({ "espn-fpi": ok, polymarket: down, bovada: down })).toBe("down"); // only a forecast: no odds at all
    expect(at({ "espn-fpi": down, polymarket: ok, bovada: down })).toBe("down"); // one source left
    expect(at({ "espn-fpi": down, polymarket: ok, bovada: ok })).toBe("degraded");
    expect(at({ "espn-fpi": ok, polymarket: ok, bovada: down })).toBe("degraded");
  });

  test("a run that starts just before midnight UTC finds its own snapshot after it (Z1-22)", () => {
    const history = [snap(1, { "espn-fpi": ok, polymarket: ok, bovada: ok })];
    const at = (now: string, capture = "success") => computeStatus({ adapters, snapshots: history, today: now.slice(0, 10), now: new Date(now), jobs: { capture } });
    expect(at("2026-11-02T00:04:00Z")).toMatchObject({ overall: "ok", stages: [{ id: "capture", status: "ok", detail: "snapshot for 2026-11-01 written" }] });
    // Later in the day, after a failed capture, or a day further on, it is missing.
    expect(at("2026-11-02T08:04:00Z").overall).toBe("down");
    expect(at("2026-11-02T00:04:00Z", "failure").overall).toBe("down");
    expect(at("2026-11-03T00:04:00Z").overall).toBe("down");
  });

  test("no snapshots at all", () => {
    const status = computeStatus({ adapters, snapshots: [], today: day(1), now: new Date(`${day(1)}T09:00:00Z`) });
    expect(status.overall).toBe("down");
    expect(status.sources.every((s) => s.status === "missing" && s.lastOk === null)).toBe(true);
    expect(status.dataFreshness.snapshots).toBeNull();
  });
});

describe("health crashing (QA-M0-8)", () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "nfl-hub-health-"));
    const out = join(root, "derived", "status.json");
    const now = new Date("2026-11-14T09:00:00Z");
    const read = () => statusSchema.parse(JSON.parse(readFileSync(out, "utf8")));
    return { root, out, now, read };
  };
  const quiet = () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  };

  test.each([
    ["an exception inside health", { NEEDS_JSON: "{not json" }],
    ["the forced-failure switch the workflow uses", { HEALTH_FORCE_FAIL: "1" }],
  ])("%s writes a 'down' status.json with a health stage error and exits 1", async (_name, env) => {
    quiet();
    const { root, out, now, read } = setup();
    // Yesterday's file said ok: it must not survive the crash.
    mkdirSync(join(root, "derived"));
    writeFileSync(out, '{"overall":"ok"}');
    const code = await healthMain({ root, out, now, noIssues: true, env: { ...env, GITHUB_RUN_ID: "7", GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "o/r" } });
    expect(code).toBe(1);
    const status = read();
    expect(status).toMatchObject({ overall: "down", sources: [], runUrl: "https://github.com/o/r/actions/runs/7" });
    expect(status.stages).toEqual([expect.objectContaining({ id: "health", status: "error", detail: expect.stringContaining("health.ts crashed") })]);
    vi.restoreAllMocks();
  });

  test("a normal run exits 0", async () => {
    quiet();
    const { root, out, now, read } = setup();
    expect(await healthMain({ root, out, now, noIssues: true, env: {} })).toBe(0);
    expect(read().stages.map((s) => s.id)).toEqual(["capture"]);
    vi.restoreAllMocks();
  });
});

describe("model stage in status.json", () => {
  const teams = Object.fromEntries(
    TEAM_IDS.map((t) => [t, { rating: 1500, playoffs: 0.4, division: 0.25, seed1: 0.06, conference: 0.06, superBowl: 0.03, wins: 8.5 }]),
  ) as ModelSeason["points"][number]["teams"];
  const point = (date: string, week: number, weekComplete: boolean) => ({
    date, week, phase: "regular" as const, weekComplete, gamesPlayed: 10 * week, gamesLeft: 272 - 10 * week, teams,
  });
  const model: ModelSeason = {
    schemaVersion: 1, season: 2026, generatedAt: "2026-11-15T09:00:00.000Z", sims: 20000, params: { k: 22, hfa: 52, regress: 0.45 },
    inputHash: "x", gamesUpdatedAt: "2026-11-15T07:00:00Z",
    points: [{ ...point("2026-09-09", 0, true), phase: "preseason" }, point("2026-11-11", 10, true), point("2026-11-14", 11, false)],
    current: null,
  };

  test("reports the latest forecast date in the stage detail and dataFreshness", () => {
    const status = computeStatus({
      adapters, snapshots: [snap(15, { "espn-fpi": ok, polymarket: ok, bovada: ok })], today: day(15), now: new Date(`${day(15)}T09:00:00Z`),
      jobs: { capture: "success", model: "success" }, model,
    });
    const stage = status.stages.find((s) => s.id === "model")!;
    expect(stage.status).toBe("ok");
    expect(stage.detail).toContain("as of 2026-11-14 (week 11), 1 completed weeks");
    expect(status.dataFreshness.model).toBe("2026-11-14");
  });

  test("a failed model job is an error whatever the last file says", () => {
    const status = computeStatus({
      adapters, snapshots: [snap(15, { "espn-fpi": ok, polymarket: ok, bovada: ok })], today: day(15), now: new Date(`${day(15)}T09:00:00Z`),
      jobs: { capture: "success", model: "failure" }, model,
    });
    expect(status.stages.find((s) => s.id === "model")!.status).toBe("error");
    expect(status.overall).toBe("down");
  });
});

describe("live-model stage (a step inside the nflverse job)", () => {
  test("job outputs named stage-<id> become stages", () => {
    const needs = JSON.stringify({
      capture: { result: "success", outputs: {} },
      nflverse: { result: "success", outputs: { "stage-live-model": "failure", other: "x" } },
      model: { result: "failure" },
    });
    expect(jobsFromNeeds(needs)).toEqual({ capture: "success", nflverse: "success", "live-model": "failure", model: "failure" });
    expect(jobsFromNeeds(undefined)).toEqual({});
    expect(jobsFromNeeds(JSON.stringify({ nflverse: { result: "skipped", outputs: { "stage-live-model": "" } } }))).toEqual({ nflverse: "skipped" });
  });

  test("an ok stage describes the table; a failed step is an error", () => {
    const ep = [0, 1].map(() => [0, 1, 2, 3].map(() => [0, 1, 2, 3].map(() => Array.from({ length: 99 }, () => 1))));
    const epTable = { schemaVersion: 1 as const, builtAt: "2026-12-05T08:10:00.000Z", seasons: [2016, 2025] as [number, number], plays: 407152, ep };
    const run = (result: string) => computeStatus({
      adapters, snapshots: [snap(15, { "espn-fpi": ok, polymarket: ok, bovada: ok })], today: day(15), now: new Date(`${day(15)}T09:00:00Z`),
      jobs: { capture: "success", nflverse: "success", "live-model": result }, epTable,
    }).stages.find((s) => s.id === "live-model")!;
    expect(run("success")).toMatchObject({ status: "ok", detail: "EP table from 2016-2025 play-by-play (407152 plays), built 2026-12-05T08:10:00.000Z" });
    expect(run("failure").status).toBe("error");
    // With official EPA files (M2-8), the stage says how many games of the season have one.
    const official = { schemaVersion: 1 as const, season: 2026, buildVersion: 1, pbpUpdatedAt: "2026-12-14T19:00:00Z", builtAt: "x", games: ["1", "2", "3"], noEspnId: [] };
    const withOfficial = computeStatus({
      adapters, snapshots: [snap(15, { "espn-fpi": ok, polymarket: ok, bovada: ok })], today: day(15), now: new Date(`${day(15)}T09:00:00Z`),
      jobs: { capture: "success", nflverse: "success", "live-model": "success" }, epTable, official,
    }).stages.find((s) => s.id === "live-model")!;
    expect(withOfficial.detail).toMatch(/; official EPA for 3 games of 2026 \(pbp updated 2026-12-14T19:00:00Z\)$/);
  });
});
