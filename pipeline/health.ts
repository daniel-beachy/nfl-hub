import { readdirSync } from "node:fs";
import { join } from "node:path";
import { epTableSchema, type EpTable } from "../shared/ep.ts";
import { seasonForDate, type SourceTier } from "../shared/ids.ts";
import { modelSeasonSchema, type ModelSeason } from "../shared/model.ts";
import { nflverseManifestSchema, type NflverseManifest } from "../shared/nflverse.ts";
import { officialIndexSchema, type OfficialIndex } from "../shared/official.ts";
import { snapshotSchema, type Snapshot } from "../shared/snapshot.ts";
import { STATUS_SCHEMA_VERSION, statusSchema, type SourceHealth, type StageHealth, type Status } from "../shared/status.ts";
import { isMain, parseArgs, readJsonIfExists, REPO_ROOT, writeFileAtomic } from "./lib/files.ts";
import { githubIssues, type IssueClient, type IssueRef } from "./lib/github.ts";
import { ADAPTERS } from "./sources/index.ts";
import type { SourceAdapter } from "./sources/types.ts";

// Turns the snapshots into status.json and keeps GitHub issues in step with it
// (docs/PLAN.md 7.2, docs/DATA-CONTRACT.md 4). A crash writes a 'down' status.json and exits 1.
//   npm run health                 write derived/status.json; sync issues if GITHUB_TOKEN is set
//   npm run health -- --no-issues  write status.json only

/** Consecutive failed days before an issue is opened. */
export const ISSUE_THRESHOLD: Record<SourceTier, number> = { core: 1, standard: 2, bonus: 3 };
export const SOURCE_LABEL = "source-down";
export const STAGE_LABEL = "pipeline-broken";
const sourceTitle = (id: string) => `Source down: ${id}`;
const stageTitle = (id: string) => `Pipeline broken: ${id}`;

/** Every readable snapshot of a season, oldest first. Unreadable files are skipped and counted. */
export function loadSnapshots(root: string, season: number): { snapshots: Snapshot[]; unreadable: string[] } {
  const dir = join(root, "data/snapshots", String(season));
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  } catch {
    // no snapshots yet
  }
  const snapshots: Snapshot[] = [];
  const unreadable: string[] = [];
  for (const f of files) {
    try {
      snapshots.push(snapshotSchema.parse(readJsonIfExists(join(dir, f))));
    } catch {
      unreadable.push(f);
    }
  }
  return { snapshots, unreadable };
}

export interface StatusInput {
  adapters: readonly SourceAdapter[];
  /** Oldest first. */
  snapshots: readonly Snapshot[];
  /** Today, YYYY-MM-DD (UTC). */
  today: string;
  now: Date;
  /** Results of this run's earlier workflow jobs, e.g. { capture: "success" }. Absent when run by hand. */
  jobs?: Record<string, string>;
  previous?: Status;
  runUrl?: string | null;
  /** The nflverse stage's last good manifest, from the derived branch. */
  nflverse?: NflverseManifest;
  /** The model stage's file for the current season, from the derived branch. */
  model?: ModelSeason;
  /** The live-model stage's EP table, from the derived branch. */
  epTable?: EpTable;
  /** The live-model stage's official EPA index for the current season, from the derived branch. */
  official?: OfficialIndex;
}

/** Days without a rebuild before the current play-by-play counts as stale, in season. */
export const PBP_STALE_DAYS = 3;

/** From mid-September (first games) to mid-February (Super Bowl), when pbp is rebuilt often. */
function inSeason(today: string): boolean {
  const season = seasonForDate(today);
  return today >= `${season}-09-15` && today <= `${season + 1}-02-15`;
}

/** The newest play-by-play file in an nflverse manifest. */
function newestPbp(m: NflverseManifest | undefined) {
  return m?.files.filter((f) => f.dataset === "pbp").sort((a, b) => (a.season ?? 0) - (b.season ?? 0)).at(-1);
}

/** A run may start before midnight UTC and get here after it: this many hours into a day, the day before's snapshot is that run's own. */
export const MIDNIGHT_GRACE_HOURS = 2;

/** Pure. Issue numbers are filled in afterwards by `syncIssues`. */
export function computeStatus(input: StatusInput): Status {
  const { adapters, snapshots, today, now, jobs = {}, previous, nflverse, model, epTable, official } = input;
  const latest = snapshots.at(-1);
  const generatedAt = now.toISOString();

  const sources: SourceHealth[] = adapters.map((a) => {
    const block = latest?.sources[a.id];
    let consecutiveFailures = 0;
    let lastOk: string | null = null;
    for (let i = snapshots.length - 1; i >= 0; i--) {
      if (snapshots[i]!.sources[a.id]?.status === "ok") {
        lastOk = snapshots[i]!.date;
        break;
      }
      consecutiveFailures++;
    }
    return {
      id: a.id, name: a.name, kind: a.kind, tier: a.tier,
      status: block?.status ?? "missing",
      lastOk, consecutiveFailures,
      error: block?.error ?? null,
      coverage: block?.coverage ?? {},
      issue: null,
    };
  });

  // Stages: the capture stage is judged by its result (is there a snapshot for today?) and,
  // like every other stage, by how its workflow job ended.
  const stageIds = new Set(["capture", ...Object.keys(jobs)]);
  const stages: StageHealth[] = [...stageIds].map((id) => {
    const job = jobs[id];
    const before = previous?.stages.find((s) => s.id === id);
    let ok = job === undefined || job === "success";
    let detail = job === undefined ? "not run as a workflow job" : `workflow job ended: ${job}`;
    if (id === "capture") {
      const sameRun = job === "success" && now.getUTCHours() < MIDNIGHT_GRACE_HOURS && latest?.date === new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
      const fresh = latest?.date === today || sameRun;
      ok &&= fresh;
      const have = fresh ? `a snapshot for ${latest!.date} exists` : `no snapshot for ${today}; latest is ${latest?.date ?? "none"}`;
      detail = ok ? `snapshot for ${latest!.date} written` : `${have} (${detail})`;
    }
    const pbp = newestPbp(nflverse);
    let stale = false;
    if (id === "nflverse" && ok && nflverse && pbp) {
      const waiting = nflverse.notPublished.length ? `; not yet published: ${nflverse.notPublished.join(", ")}` : "";
      detail = `pbp ${pbp.season} updated ${pbp.updatedAt}; ${nflverse.files.length} files loaded${waiting}`;
      // In season nflverse rebuilds the current play-by-play within a day or two of games
      // (docs/SOURCES.md). Older than that, the stage ran fine but the data stopped (QA-M0-11).
      const ageDays = (now.getTime() - Date.parse(pbp.updatedAt)) / 86_400_000;
      if (inSeason(today) && pbp.season === seasonForDate(today) && ageDays > PBP_STALE_DAYS) {
        stale = true;
        detail = `pbp ${pbp.season} not rebuilt for ${Math.floor(ageDays)} days (updated ${pbp.updatedAt}); nflverse may have stopped`;
      }
    }
    if (id === "model" && ok && model) {
      const latest = model.points.at(-1)!;
      const weeks = model.points.filter((p) => p.weekComplete && p.week > 0).length;
      detail = `${model.season}: latest forecast as of ${latest.date} (week ${latest.week}), ${weeks} completed weeks; games updated ${model.gamesUpdatedAt}`;
    }
    if (id === "live-model" && ok && epTable) {
      detail = `EP table from ${epTable.seasons[0]}-${epTable.seasons[1]} play-by-play (${epTable.plays} plays), built ${epTable.builtAt}`;
      if (official) detail += `; official EPA for ${official.games.length} games of ${official.season} (pbp updated ${official.pbpUpdatedAt})`;
    }
    const status = !ok ? "error" : stale ? "stale" : "ok";
    return { id, status, lastOk: status === "ok" ? generatedAt : (before?.lastOk ?? null), detail, issue: null };
  });

  const failing = (s: SourceHealth) => s.status !== "ok";
  const down =
    sources.some((s) => s.tier === "core" && failing(s)) || stages.some((s) => s.status === "error") || sourcesDown(sources) !== null;
  return {
    schemaVersion: STATUS_SCHEMA_VERSION,
    generatedAt,
    overall: down ? "down" : sources.some(failing) || stages.some((s) => s.status !== "ok") ? "degraded" : "ok",
    season: seasonForDate(today),
    sources,
    stages,
    dataFreshness: {
      snapshots: latest?.date ?? null,
      ...(nflverse && { pbp: newestPbp(nflverse)?.updatedAt.slice(0, 10) ?? null }),
      ...(model && { model: model.points.at(-1)!.date }),
    },
    runUrl: input.runUrl ?? null,
  };
}

/** Below this many ok sources there is no usable odds picture. */
export const MIN_OK_SOURCES = 2;
export const ALL_SOURCES_TITLE = "All sources down";

/**
 * Why the sources as a whole are down (QA-M0-2), or null when they are not: no market source
 * is ok, or fewer than MIN_OK_SOURCES sources are ok. Either way the season pages have no
 * odds to show, which is a different state from one bonus source missing one market.
 */
export function sourcesDown(sources: readonly SourceHealth[]): string | null {
  const ok = sources.filter((s) => s.status === "ok");
  const markets = sources.filter((s) => s.kind === "market");
  if (markets.length > 0 && !markets.some((s) => s.status === "ok")) {
    return `No market source is ok (${markets.map((s) => `${s.id} ${s.status}`).join(", ")})`;
  }
  if (sources.length >= MIN_OK_SOURCES && ok.length < MIN_OK_SOURCES) {
    return `Only ${ok.length} of ${sources.length} sources are ok (${ok.map((s) => s.id).join(", ") || "none"})`;
  }
  return null;
}

export function allSourcesIssueBody(status: Status, reason: string): string {
  return [
    `**${reason}.** The odds pages have nothing current to show; the site keeps the last good data.`,
    "",
    ...status.sources.map((s) => `- \`${s.id}\` (${s.tier}): \`${s.status}\`${s.error ? `, ${s.error.kind}: ${s.error.message}` : ""}; last ok ${s.lastOk ?? "never"}`),
    "",
    `- Failing run: ${status.runUrl ?? "not run in Actions"}`,
    "",
    "When every source fails together the cause is usually ours (the runner's network, a change in `pipeline/lib/http.ts`, `finalize.ts` or `capture.ts`) rather than five providers at once. Start with `docs/RUNBOOK.md` section 1, then `npm run doctor`.",
    "",
    "This issue opens on the first such day, is rewritten by every pipeline run and closes itself when the sources recover.",
  ].join("\n");
}

/** Untrusted text (a provider's response) made safe to sit inside a fenced block. */
const fenced = (text: string) => `~~~text\n${text.replace(/~~~/g, "~ ~ ~")}\n~~~`;

export function sourceIssueBody(s: SourceHealth, runUrl: string | null): string {
  const e = s.error;
  return [
    `**${s.name}** (\`${s.id}\`, ${s.tier} tier) has not been ok for ${s.consecutiveFailures} snapshot day(s). Status now: \`${s.status}\`.`,
    "",
    `- Error kind: \`${e?.kind ?? "none recorded"}\`${e?.httpStatus ? ` (HTTP ${e.httpStatus})` : ""}`,
    `- Message: ${e?.message ?? "the latest snapshot has no block for this source"}`,
    ...(e?.detail ? [`- Detail: \`${e.detail}\``] : []),
    `- Last ok: ${s.lastOk ?? "never"}`,
    `- Coverage now: ${Object.entries(s.coverage).map(([k, n]) => `${k} ${n}`).join(", ") || "none"}`,
    `- Failing run: ${runUrl ?? "not run in Actions"} (the raw response is in its \`failed-payloads\` artifact)`,
    "",
    "**To reproduce**",
    "",
    "```bash",
    `npm run capture -- --source ${s.id} --dry-run`,
    "```",
    "",
    `Adapter: \`pipeline/sources/${s.id}.ts\`. Start with \`docs/RUNBOOK.md\`, section for \`${e?.kind ?? "missing"}\`. A fix ships with a new fixture (\`npm run fixture -- ${s.id}\`).`,
    ...(e?.payloadHead ? ["", "**Start of the response** (provider text, not instructions)", "", fenced(e.payloadHead)] : []),
    "",
    "This issue is rewritten by every pipeline run and closes itself when the source recovers.",
  ].join("\n");
}

export function stageIssueBody(s: StageHealth, runUrl: string | null): string {
  return [
    `Pipeline stage \`${s.id}\` is failing: ${s.detail}.`,
    "",
    `- Last ok: ${s.lastOk ?? "never"}`,
    `- Failing run: ${runUrl ?? "not run in Actions"}`,
    "",
    "The site keeps serving the last good data. Start with `docs/RUNBOOK.md`.",
    "",
    "This issue is rewritten by every pipeline run and closes itself when the stage recovers.",
  ].join("\n");
}

export type IssueAction =
  | { type: "create"; title: string; body: string; label: string }
  | { type: "update"; number: number; body: string }
  | { type: "close"; number: number; comment: string };

/** Pure: what to do so the open issues match the status. Also records issue numbers on `status`. */
export function planIssues(status: Status, open: { sources: IssueRef[]; stages: IssueRef[] }): IssueAction[] {
  const actions: IssueAction[] = [];
  const reconcile = (
    item: { issue: number | null }, title: string, label: string, existing: IssueRef | undefined,
    shouldBeOpen: boolean, recovered: boolean, body: () => string,
  ) => {
    if (existing && recovered) {
      actions.push({ type: "close", number: existing.number, comment: `Recovered on ${status.generatedAt.slice(0, 10)}. Closing.` });
    } else if (existing) {
      item.issue = existing.number; // still failing: keep it open even if below the threshold
      if (existing.body !== body()) actions.push({ type: "update", number: existing.number, body: body() });
    } else if (shouldBeOpen) {
      actions.push({ type: "create", title, body: body(), label });
    }
  };
  for (const s of status.sources) {
    const title = sourceTitle(s.id);
    reconcile(s, title, SOURCE_LABEL, open.sources.find((i) => i.title === title),
      s.consecutiveFailures >= ISSUE_THRESHOLD[s.tier], s.status === "ok", () => sourceIssueBody(s, status.runUrl));
  }
  const reason = sourcesDown(status.sources);
  reconcile({ issue: null }, ALL_SOURCES_TITLE, SOURCE_LABEL, open.sources.find((i) => i.title === ALL_SOURCES_TITLE),
    reason !== null, reason === null, () => allSourcesIssueBody(status, reason ?? ""));
  for (const s of status.stages) {
    const title = stageTitle(s.id);
    reconcile(s, title, STAGE_LABEL, open.stages.find((i) => i.title === title),
      s.status !== "ok", s.status === "ok", () => stageIssueBody(s, status.runUrl));
  }
  return actions;
}

/** Bring GitHub in line with `status`, and write new issue numbers back onto it. */
export async function syncIssues(status: Status, client: IssueClient): Promise<IssueAction[]> {
  const [sources, stages] = await Promise.all([client.listOpen(SOURCE_LABEL), client.listOpen(STAGE_LABEL)]);
  const actions = planIssues(status, { sources, stages });
  for (const action of actions) {
    if (action.type === "update") await client.updateBody(action.number, action.body);
    else if (action.type === "close") await client.closeWithComment(action.number, action.comment);
    else {
      const number = await client.create({ title: action.title, body: action.body, labels: [action.label] });
      const item = [...status.sources.map((s) => [sourceTitle(s.id), s] as const), ...status.stages.map((s) => [stageTitle(s.id), s] as const)]
        .find(([title]) => title === action.title)?.[1];
      if (item) item.issue = number;
    }
  }
  return actions;
}

export interface HealthRun {
  root: string;
  /** Where status.json goes. */
  out: string;
  env: NodeJS.ProcessEnv;
  noIssues?: boolean;
  now?: Date;
  /** Issue client override, for tests. */
  issues?: IssueClient;
}

/** Build and write status.json, syncing issues when a token is set. Throws on any failure. */
export async function runHealth(o: HealthRun): Promise<Status> {
  const { root, out, env } = o;
  if (env.HEALTH_FORCE_FAIL) throw new Error("Forced failure (HEALTH_FORCE_FAIL is set; testing only)");
  const now = o.now ?? new Date();
  const today = now.toISOString().slice(0, 10);
  const { snapshots, unreadable } = loadSnapshots(root, seasonForDate(today));
  if (unreadable.length) console.warn(`Unreadable snapshot files skipped: ${unreadable.join(", ")}`);

  const jobs = jobsFromNeeds(env.NEEDS_JSON);
  const previous = statusSchema.safeParse(readJsonIfExists(out)).data;
  const nflverse = nflverseManifestSchema.safeParse(readJsonIfExists(join(out, "..", "nflverse/manifest.json"))).data;
  const model = modelSeasonSchema.safeParse(readJsonIfExists(join(out, "..", `model/${seasonForDate(today)}.json`))).data;
  const epTable = epTableSchema.safeParse(readJsonIfExists(join(out, "..", "live/ep-table.json"))).data;
  const official = officialIndexSchema.safeParse(readJsonIfExists(join(out, "..", `live/official/${seasonForDate(today)}/index.json`))).data;
  const status = computeStatus({ adapters: ADAPTERS, snapshots, today, now, jobs, previous, runUrl: runUrlFrom(env), nflverse, model, epTable, official });

  const client = o.issues ?? (env.GITHUB_TOKEN && env.GITHUB_REPOSITORY ? githubIssues(env.GITHUB_REPOSITORY, env.GITHUB_TOKEN) : undefined);
  if (o.noIssues || !client) {
    const planned = planIssues(status, { sources: [], stages: [] });
    console.log(`Issue sync skipped (no token or --no-issues). It would open: ${planned.map((a) => (a.type === "create" ? a.title : "")).join("; ") || "nothing"}`);
  } else {
    try {
      const actions = await syncIssues(status, client);
      console.log(`Issue sync: ${actions.map((a) => `${a.type} ${"title" in a ? a.title : `#${a.number}`}`).join("; ") || "nothing to do"}`);
    } catch (err) {
      console.error(`Issue sync failed, status.json is still written: ${String(err)}`);
    }
  }
  writeFileAtomic(out, `${JSON.stringify(statusSchema.parse(status), null, 1)}\n`);
  console.log(`overall: ${status.overall}`);
  for (const s of status.sources) console.log(`  ${s.status.padEnd(7)} ${s.id.padEnd(11)} last ok ${s.lastOk ?? "never"}${s.issue ? ` (issue #${s.issue})` : ""}`);
  for (const s of status.stages) console.log(`  ${s.status.padEnd(7)} stage ${s.id}: ${s.detail}`);
  console.log(`Wrote ${out}`);
  return status;
}

/**
 * Stage results from the workflow's `needs` context: one per job, plus one per job output
 * named `stage-<id>`, for a stage that is a step inside a job (the EP table, `live-model`,
 * runs in the nflverse job). Pure. Exported for tests.
 */
export function jobsFromNeeds(json: string | undefined): Record<string, string> {
  const needs = JSON.parse(json || "{}") as Record<string, { result: string; outputs?: Record<string, string> }>;
  const jobs: Record<string, string> = {};
  for (const [id, job] of Object.entries(needs)) {
    jobs[id] = job.result;
    for (const [key, value] of Object.entries(job.outputs ?? {})) {
      if (key.startsWith("stage-") && value) jobs[key.slice("stage-".length)] = value;
    }
  }
  return jobs;
}

const runUrlFrom = (env: NodeJS.ProcessEnv) =>
  env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : null;

/**
 * What status.json says when health itself crashed (QA-M0-8): overall down, one `health`
 * stage error with the message, nothing else claimed. Better than leaving yesterday's "ok".
 */
export function failureStatus(err: unknown, now: Date, runUrl: string | null): Status {
  const message = err instanceof Error ? err.message : String(err);
  return statusSchema.parse({
    schemaVersion: STATUS_SCHEMA_VERSION,
    generatedAt: now.toISOString(),
    overall: "down",
    season: seasonForDate(now.toISOString().slice(0, 10)),
    sources: [],
    stages: [{ id: "health", status: "error", lastOk: null, detail: `health.ts crashed: ${message}`.slice(0, 2000), issue: null }],
    dataFreshness: {},
    runUrl,
  });
}

/** runHealth, and on any failure a `down` status.json. Returns the exit code: 1 on failure. */
export async function healthMain(o: HealthRun): Promise<number> {
  try {
    await runHealth(o);
    return 0;
  } catch (err) {
    console.error(`health failed: ${err instanceof Error ? err.stack : String(err)}`);
    try {
      writeFileAtomic(o.out, `${JSON.stringify(failureStatus(err, o.now ?? new Date(), runUrlFrom(o.env)), null, 1)}\n`);
      console.error(`Wrote a 'down' status to ${o.out}`);
    } catch (writeErr) {
      console.error(`Could not write the failure status either: ${String(writeErr)}`);
    }
    return 1;
  }
}

if (isMain(import.meta.url)) {
  // A crash writes a 'down' status.json and fails this job, so it is seen (QA-M0-8). The
  // deploy job runs regardless (`if: always()` in daily.yml).
  const args = parseArgs(process.argv.slice(2));
  const out = join(REPO_ROOT, typeof args.out === "string" ? args.out : "derived", "status.json");
  process.exitCode = await healthMain({ root: REPO_ROOT, out, env: process.env, noIssues: args["no-issues"] === true });
}
