import { existsSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { seasonForDate } from "../../shared/ids.ts";
import { FIRST_PLAYER_SEASON, PLAYERS_SCHEMA_VERSION, playerIndexSchema, type PlayerIndex, type PlayerIndexEntry, type PlayerLeaders } from "../../shared/players.ts";
import type { TeamId } from "../../shared/teams.ts";
import { isMain, parseArgs, readJsonIfExists, REPO_ROOT, writeFileAtomic } from "../lib/files.ts";
import { createHttp, type Http } from "../lib/http.ts";
import { DATASETS, FTN_FIRST_SEASON, PLAYER_DATASETS, type Dataset } from "../nflverse/datasets.ts";
import { listAssets, type Asset } from "../nflverse/download.ts";
import type { Row } from "../nflverse/read.ts";
import { loadDataset, parseSeasons } from "../nflverse/stage.ts";
import { buildSeason, PBP_COLUMNS, PLAYERS_COLUMNS, STATS_COLUMNS, type SeasonInputs, type SeasonOutput } from "./build.ts";

// The players stage (plan 10.1, M3-1): nflverse files to derived/players/ (shared/players.ts,
// docs/DATA-CONTRACT.md 10). Runs in the daily workflow's nflverse job, after its download.
//   npm run players                       2020 to the current season
//   npm run players -- --seasons 2025     some seasons (the index keeps the others)
//   npm run players -- --out tmp/players-check
// Each season is built whole in memory and validated, then swapped in as one directory, so a
// season that fails keeps its previous files. A season whose optional input (NGS, PFR, FTN,
// snap counts) fails to load also keeps its previous files when it has them; the first time,
// it is written without that input's metrics. Any failure exits 1 (the `players` stage in
// status.json, which opens a pipeline-broken issue).

const OPTIONAL_COLUMNS = (d: Dataset) => d.required;

/** One season's inputs. Required inputs throw; optional ones come back null with a reason. */
export async function loadSeason(
  http: Http,
  season: number,
  shared: { players: Row[]; ngs: SeasonInputs["ngs"]; pfr: SeasonInputs["pfr"]; ngsUpdated: string | null; pfrUpdated: string | null },
  assets: { ftn: Map<string, Asset> | null; snaps: Map<string, Asset> | null },
  generatedAt: string,
): Promise<{ inputs: SeasonInputs; missing: string[] }> {
  const missing: string[] = [];
  const pbp = await loadDataset(http, DATASETS.pbp, season, PBP_COLUMNS);
  const stats = await loadDataset(http, DATASETS.stats_player, season, STATS_COLUMNS);
  const optional = async (dataset: Dataset, list: Map<string, Asset> | null, applies: boolean) => {
    if (!applies) return { rows: null, updatedAt: null };
    if (!list) {
      missing.push(`${dataset.id}: release listing failed`);
      return { rows: null, updatedAt: null };
    }
    try {
      const { rows, file } = await loadDataset(http, dataset, season, OPTIONAL_COLUMNS(dataset), { assets: list });
      return { rows, updatedAt: file.updatedAt };
    } catch (err) {
      missing.push(`${dataset.id} ${season}: ${err instanceof Error ? err.message : String(err)}`);
      return { rows: null, updatedAt: null };
    }
  };
  const ftn = await optional(PLAYER_DATASETS.ftn, assets.ftn, season >= FTN_FIRST_SEASON);
  const snaps = await optional(PLAYER_DATASETS.snaps, assets.snaps, true);
  if (!shared.ngs) missing.push("ngs: not loaded");
  if (!shared.pfr) missing.push("pfr: not loaded");
  return {
    missing,
    inputs: {
      season, pbp: pbp.rows, stats: stats.rows, players: shared.players, ngs: shared.ngs, pfr: shared.pfr, ftn: ftn.rows, snaps: snaps.rows, generatedAt,
      sources: { pbp: pbp.file.updatedAt, stats_player: stats.file.updatedAt, ngs: shared.ngsUpdated, pfr: shared.pfrUpdated, ftn: ftn.updatedAt, snaps: snaps.updatedAt },
    },
  };
}

/** The season's files by path, as written. */
function seasonFiles(out: SeasonOutput): Map<string, unknown> {
  const files = new Map<string, unknown>([["leaders.json", out.leaders], ["league.json", out.league]]);
  for (const p of out.players) files.set(`players/${p.id}.json`, p);
  for (const t of out.teams) files.set(`teams/${t.team}.json`, t);
  for (const p of out.plays.players) files.set(`plays/${p.id}.json`, p);
  for (const t of out.plays.teams) files.set(`plays/team-${t.id}.json`, t);
  files.set("strips.json", out.plays.strips);
  return files;
}

/** Content without the build time and input timestamps, which change every run. */
const stable = (value: unknown) => JSON.stringify(value, (k, v: unknown) => (k === "generatedAt" || k === "sources" ? undefined : v));

/**
 * True when the season on disk already has exactly these files with this content (ignoring
 * build times). Then nothing is written, so a past season's files stay byte-identical and
 * the derived branch does not churn every run.
 */
export function seasonUnchanged(root: string, out: SeasonOutput): boolean {
  const dir = join(root, String(out.leaders.season));
  if (!existsSync(join(dir, "leaders.json"))) return false;
  const files = seasonFiles(out);
  const onDisk = [...readdirSync(dir, { recursive: true, withFileTypes: true })].filter((e) => e.isFile()).length;
  if (onDisk !== files.size) return false;
  for (const [path, value] of files) {
    try {
      if (stable(JSON.parse(readFileSync(join(dir, path), "utf8"))) !== stable(value)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** Write a season as one directory swap: build in `{season}.tmp-pid`, then rename over the old one. */
export function writeSeason(root: string, out: SeasonOutput): number {
  const season = String(out.leaders.season);
  const tmp = join(root, `${season}.tmp-${process.pid}`);
  rmSync(tmp, { recursive: true, force: true });
  let bytes = 0;
  const put = (path: string, value: unknown) => {
    const text = `${JSON.stringify(value)}\n`;
    bytes += text.length;
    writeFileAtomic(join(tmp, path), text);
  };
  for (const [path, value] of seasonFiles(out)) put(path, value);
  const final = join(root, season);
  const old = join(root, `${season}.old-${process.pid}`);
  if (existsSync(final)) renameSync(final, old);
  renameSync(tmp, final);
  rmSync(old, { recursive: true, force: true });
  return bytes;
}

/** The index from each season's player files: seasons rebuilt now replace their entries; others keep the previous index's. Pure. Exported for tests. */
export function mergeIndex(previous: PlayerIndex | undefined, built: Map<number, SeasonOutput>, espnIds: Map<string, string>, generatedAt: string): PlayerIndex {
  const byId = new Map<string, PlayerIndexEntry & { latest: number }>();
  const touch = (id: string, season: number, fields: Omit<PlayerIndexEntry, "id" | "seasons" | "espnId">, teams: TeamId[]) => {
    const e = byId.get(id) ?? { id, ...fields, espnId: espnIds.get(id) ?? null, seasons: {}, latest: season };
    if (season >= e.latest) Object.assign(e, fields, { latest: season });
    e.seasons[String(season)] = teams;
    byId.set(id, e);
  };
  for (const p of previous?.players ?? []) {
    for (const [s, teams] of Object.entries(p.seasons)) {
      if (built.has(Number(s))) continue;
      touch(p.id, Number(s), { name: p.name, positionGroup: p.positionGroup, position: p.position, headshot: p.headshot }, teams);
    }
  }
  for (const [season, out] of built) {
    for (const p of out.players) {
      const teams = [...new Set([...(p.reg?.teams ?? []), ...(p.post?.teams ?? [])])];
      touch(p.id, season, { name: p.name, positionGroup: p.positionGroup, position: p.position, headshot: p.headshot }, teams);
    }
  }
  const players = [...byId.values()]
    .filter((e) => Object.keys(e.seasons).length > 0)
    .map((e): PlayerIndexEntry => ({
      id: e.id, name: e.name, positionGroup: e.positionGroup, position: e.position, headshot: e.headshot, espnId: e.espnId,
      seasons: Object.fromEntries(Object.entries(e.seasons).sort(([a], [b]) => a.localeCompare(b))),
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const seasons = [...new Set(players.flatMap((p) => Object.keys(p.seasons).map(Number)))].sort((a, b) => a - b);
  return playerIndexSchema.parse({ schemaVersion: PLAYERS_SCHEMA_VERSION, generatedAt, seasons, players } satisfies PlayerIndex);
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const today = new Date().toISOString().slice(0, 10);
  const current = seasonForDate(today);
  const seasons = typeof args.seasons === "string" ? parseSeasons(args.seasons) : parseSeasons(`${FIRST_PLAYER_SEASON}-${current}`);
  const root = join(resolve(REPO_ROOT, typeof args.out === "string" ? args.out : "derived"), "players");
  const generatedAt = new Date().toISOString();
  const failures: string[] = [];
  const built = new Map<number, SeasonOutput>();
  const http = createHttp();
  const started = Date.now();

  // Inputs shared by every season (one file covers all seasons).
  // Required everywhere: without these nothing can be built, and every season keeps its files.
  let players: Awaited<ReturnType<typeof loadDataset>>;
  let pbpAssets: Map<string, Asset>;
  try {
    players = await loadDataset(http, DATASETS.players, null, PLAYERS_COLUMNS);
    pbpAssets = await listAssets(http, DATASETS.pbp.tag);
  } catch (err) {
    console.error(`players stage failed before building anything (all previous files kept): ${message(err)}`);
    process.exit(1);
  }
  const listing = async (tag: string) => {
    try {
      return await listAssets(http, tag);
    } catch (err) {
      failures.push(`listing release "${tag}": ${message(err)}`);
      return null;
    }
  };
  const ngsList = await listing("nextgen_stats");
  const pfrList = await listing("pfr_advstats");
  const assets = { ftn: await listing("ftn_charting"), snaps: await listing("snap_counts") };
  const many = async (ids: (keyof typeof PLAYER_DATASETS)[], list: Map<string, Asset> | null) => {
    if (!list) return null;
    try {
      const loaded = await Promise.all(ids.map((id) => loadDataset(http, PLAYER_DATASETS[id], null, PLAYER_DATASETS[id].required, { assets: list })));
      return { rows: loaded.map((l) => l.rows), updatedAt: loaded.map((l) => l.file.updatedAt).sort().at(-1)! };
    } catch (err) {
      failures.push(`${ids.join(", ")}: ${message(err)}`);
      return null;
    }
  };
  const ngs = await many(["ngs_passing", "ngs_receiving", "ngs_rushing"], ngsList);
  const pfr = await many(["pfr_pass", "pfr_rush", "pfr_rec"], pfrList);
  const shared = {
    players: players.rows,
    ngs: ngs && { passing: ngs.rows[0]!, receiving: ngs.rows[1]!, rushing: ngs.rows[2]! },
    pfr: pfr && { pass: pfr.rows[0]!, rush: pfr.rows[1]!, rec: pfr.rows[2]! },
    ngsUpdated: ngs?.updatedAt ?? null,
    pfrUpdated: pfr?.updatedAt ?? null,
  };

  for (const season of seasons) {
    const t0 = Date.now();
    if (!pbpAssets.has(DATASETS.pbp.file(season))) {
      console.log(`  ${season}: no play-by-play published yet`);
      continue;
    }
    try {
      const { inputs, missing } = await loadSeason(http, season, shared, assets, generatedAt);
      const out = buildSeason(inputs);
      const hasPrevious = existsSync(join(root, String(season), "leaders.json"));
      if (missing.length && hasPrevious) {
        failures.push(`${season}: kept the previous files because inputs failed: ${missing.join("; ")}`);
        continue;
      }
      if (missing.length) failures.push(`${season}: written without some inputs (no previous files): ${missing.join("; ")}`);
      built.set(season, out);
      if (seasonUnchanged(root, out)) {
        console.log(`  ${season}: unchanged, files kept (${Date.now() - t0} ms)`);
        continue;
      }
      const bytes = writeSeason(root, out);
      const qb = out.leaders.reg.rows.filter((r) => r.positionGroup === "QB" && r.qualified).length;
      console.log(`  ${season}: ${out.players.length} players (${qb} qualified QBs), ${out.teams.length} teams, through week ${out.leaders.reg.throughWeek}${out.leaders.post ? ` + playoffs` : ""}; ${(bytes / 1e6).toFixed(1)} MB (${Date.now() - t0} ms)`);
    } catch (err) {
      failures.push(`${season}: ${message(err)}`);
    }
  }

  // The index covers every season with files, rebuilt or kept.
  if (built.size > 0) {
    try {
      const indexPath = join(root, "index.json");
      const previous = playerIndexSchema.safeParse(readJsonIfExists(indexPath)).data;
      const espn = new Map(players.rows.filter((p) => typeof p.espn_id === "string" || typeof p.espn_id === "number").map((p) => [String(p.gsis_id), String(p.espn_id)]));
      // A season whose directory is gone (removed by hand) drops out of the index.
      const kept = previous && { ...previous, players: previous.players.map((p) => ({ ...p, seasons: Object.fromEntries(Object.entries(p.seasons).filter(([s]) => existsSync(join(root, s, "leaders.json")))) })) };
      const index = mergeIndex(kept, built, espn, generatedAt);
      writeFileAtomic(indexPath, `${JSON.stringify(index)}\n`);
      console.log(`  index: ${index.players.length} players, seasons ${index.seasons.join(", ")}`);
    } catch (err) {
      failures.push(`index: ${message(err)}`);
    }
  }
  // Leftovers of a run killed mid-swap.
  if (existsSync(root)) for (const e of readdirSync(root)) if (/\.(tmp|old)-\d+$/.test(e)) rmSync(join(root, e), { recursive: true, force: true });
  console.log(`players: ${built.size} season(s) built in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  if (failures.length) {
    console.error(`players stage problems:\n- ${failures.join("\n- ")}`);
    process.exitCode = 1;
  }
}

export type { PlayerLeaders };
