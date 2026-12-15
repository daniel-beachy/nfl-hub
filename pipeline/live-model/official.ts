import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { seasonForDate } from "../../shared/ids.ts";
import { OFFICIAL_SCHEMA_VERSION, officialGameSchema, officialIndexSchema, type OfficialGame, type OfficialIndex, type OfficialRow } from "../../shared/official.ts";
import { isTeamId } from "../../shared/teams.ts";
import { isMain, parseArgs, readJsonIfExists, REPO_ROOT, writeFileAtomic } from "../lib/files.ts";
import { createHttp } from "../lib/http.ts";
import { DATASETS } from "../nflverse/datasets.ts";
import { listAssets } from "../nflverse/download.ts";
import type { Row } from "../nflverse/read.ts";
import { loadDataset, parseSeasons } from "../nflverse/stage.ts";

// Official nflverse EPA for finished games (plan 9.1, M2-8): one small file per game,
// derived/live/official/{season}/{espnEventId}.json (shared/official.ts), which the game
// page uses in place of its live estimate once the game is final for the viewer.
//   npm run official-epa                      2020 to the current season
//   npm run official-epa -- --seasons 2025    some seasons (--force rebuilds unchanged ones)
// A season is rebuilt only when nflverse rebuilt its play-by-play (the index records which
// copy it came from), so after the first run only the current season is read. Every file
// of a season is checked before any is written; a season that fails keeps its previous
// files, and the run exits 1 (reported as the live-model stage, which never fails its job).

export const FIRST_SEASON = 2020;
/** Bump when the files change shape or content rules, so every season is rebuilt once. */
export const BUILD_VERSION = 1;

export const OFFICIAL_COLUMNS = [
  "game_id", "play_id", "qtr", "time", "posteam", "defteam", "down", "yardline_100", "play_type", "epa", "home_wp_post",
  "touchdown", "two_point_attempt", "passer_player_name", "rusher_player_name", "receiver_player_name",
] as const;
const GAME_COLUMNS = ["game_id", "season", "week", "espn", "home_team", "away_team", "home_score", "away_score"] as const;

/** The rows kept: snaps, penalties and kickoffs, the plays ESPN lists with a state. */
const KEEP = new Set(["pass", "run", "punt", "field_goal", "no_play", "qb_kneel", "qb_spike", "kickoff"]);
/** Fewer kept rows than this and the game is taken as incomplete, and skipped. A full game has about 150. */
export const MIN_ROWS = 80;

const num = (v: Row[string] | undefined) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const str = (v: Row[string] | undefined) => (typeof v === "string" && v !== "" ? v : null);
const round = (v: number | null) => (v === null ? null : Math.round(v * 1000) / 1000);
/** "09:28" -> "9:28", as ESPN prints it. */
const clock = (v: Row[string] | undefined) => (typeof v === "string" && /^\d{1,2}:\d{2}$/.test(v) ? v.replace(/^0(\d)/, "$1") : null);
const isTry = (r: Row) => r.play_type === "extra_point" || r.two_point_attempt === 1;

export interface GameMeta {
  gameId: string;
  season: number;
  week: number;
  espnId: string;
  home: string;
  away: string;
}

/**
 * Pure: one game's nflverse rows as an official file, or null when too few rows survive
 * (a game nflverse has not finished). Rows are taken in `play_id` order; only snaps and
 * kickoffs are kept. A kickoff is listed under the kicking team with no EPA, as ESPN lists
 * it (nflverse puts it under the receiving team): it is there for its win probability, so
 * a kickoff return's swing lands on the kickoff. A try's win probability goes to the
 * touchdown play before it, because ESPN folds the try into that play and its win
 * probability is after the try. Throws if the result does not match the schema.
 */
export function buildOfficialGame(rows: readonly Row[], meta: GameMeta, pbpUpdatedAt: string): OfficialGame | null {
  const sorted = [...rows].sort((a, b) => Number(a.play_id) - Number(b.play_id));
  const plays: OfficialRow[] = [];
  let lastTouchdown = false;
  for (const r of sorted) {
    if (isTry(r)) {
      const wp = round(num(r.home_wp_post));
      if (lastTouchdown && wp !== null) plays.at(-1)![6] = wp;
      lastTouchdown = false;
      continue;
    }
    const kickoff = r.play_type === "kickoff";
    const team = str(kickoff ? r.defteam : r.posteam);
    const qtr = num(r.qtr);
    const time = clock(r.time);
    if (!KEEP.has(String(r.play_type)) || !team || !isTeamId(team) || qtr === null || time === null) {
      // A timeout or period marker between a touchdown and its try does not break the link.
      if (r.play_type !== null && r.play_type !== undefined) lastTouchdown = false;
      continue;
    }
    const down = num(r.down);
    plays.push([qtr, time, team, down !== null && down >= 1 && down <= 4 && !kickoff ? down : null, kickoff ? null : num(r.yardline_100), kickoff ? null : round(num(r.epa)), round(num(r.home_wp_post)), str(r.passer_player_name), str(r.rusher_player_name), str(r.receiver_player_name)]);
    lastTouchdown = r.touchdown === 1;
  }
  if (plays.length < MIN_ROWS) return null;
  return officialGameSchema.parse({ schemaVersion: OFFICIAL_SCHEMA_VERSION, season: meta.season, week: meta.week, gameId: meta.gameId, espnId: meta.espnId, home: meta.home, away: meta.away, pbpUpdatedAt, plays });
}

export interface SeasonResult {
  files: OfficialGame[];
  noEspnId: string[];
  /** Games in the play-by-play that are not final in games.parquet or have too few rows. */
  skipped: string[];
}

/** Pure: every game of a season's play-by-play that can have a file. Throws when too many games fail, which means a broken file rather than a few unfinished games. */
export function buildSeason(pbp: readonly Row[], games: readonly Row[], season: number, pbpUpdatedAt: string): SeasonResult {
  const byGame = new Map<string, Row[]>();
  for (const r of pbp) {
    const id = String(r.game_id);
    if (!byGame.has(id)) byGame.set(id, []);
    byGame.get(id)!.push(r);
  }
  const meta = new Map(games.filter((g) => g.season === season).map((g) => [String(g.game_id), g]));
  const out: SeasonResult = { files: [], noEspnId: [], skipped: [] };
  for (const [id, rows] of byGame) {
    const g = meta.get(id);
    if (!g || num(g.home_score) === null || num(g.away_score) === null) {
      out.skipped.push(id);
      continue;
    }
    const espn = str(g.espn) ?? (typeof g.espn === "number" ? String(g.espn) : null);
    if (!espn || !/^\d+$/.test(espn)) {
      out.noEspnId.push(id);
      continue;
    }
    const file = buildOfficialGame(rows, { gameId: id, season, week: Number(g.week), espnId: espn, home: String(g.home_team), away: String(g.away_team) }, pbpUpdatedAt);
    if (file) out.files.push(file);
    else out.skipped.push(id);
  }
  if (byGame.size > 0 && out.files.length < byGame.size * 0.9) {
    throw new Error(`${season}: only ${out.files.length} of ${byGame.size} games could be built (no ESPN id: ${out.noEspnId.length}; not final or too few rows: ${out.skipped.join(", ")})`);
  }
  out.files.sort((a, b) => a.week - b.week || a.gameId.localeCompare(b.gameId));
  return out;
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const current = seasonForDate(new Date().toISOString().slice(0, 10));
  const seasons = typeof args.seasons === "string" ? parseSeasons(args.seasons) : parseSeasons(`${FIRST_SEASON}-${current}`);
  const root = join(resolve(REPO_ROOT, typeof args.out === "string" ? args.out : "derived"), "live/official");
  const failures: string[] = [];
  try {
    const http = createHttp();
    const assets = await listAssets(http, DATASETS.pbp.tag);
    const { rows: games } = await loadDataset(http, DATASETS.games, null, GAME_COLUMNS);
    for (const season of seasons) {
      const started = Date.now();
      const asset = assets.get(DATASETS.pbp.file(season));
      if (!asset) {
        console.log(`  ${season}: no play-by-play published yet`);
        continue;
      }
      const indexPath = join(root, String(season), "index.json");
      const index = officialIndexSchema.safeParse(readJsonIfExists(indexPath)).data;
      if (!args.force && index && index.pbpUpdatedAt === asset.updated_at && index.buildVersion === BUILD_VERSION && index.games.every((id) => existsSync(join(root, String(season), `${id}.json`)))) {
        console.log(`  ${season}: unchanged (pbp updated ${asset.updated_at}), ${index.games.length} games kept`);
        continue;
      }
      try {
        const { rows, file } = await loadDataset(http, DATASETS.pbp, season, OFFICIAL_COLUMNS, { assets });
        const result = buildSeason(rows, games, season, file.updatedAt);
        let bytes = 0;
        for (const g of result.files) {
          const text = `${JSON.stringify(g)}\n`;
          bytes += text.length;
          writeFileAtomic(join(root, String(season), `${g.espnId}.json`), text);
        }
        const next: OfficialIndex = officialIndexSchema.parse({ schemaVersion: OFFICIAL_SCHEMA_VERSION, season, buildVersion: BUILD_VERSION, pbpUpdatedAt: file.updatedAt, builtAt: new Date().toISOString(), games: result.files.map((g) => g.espnId), noEspnId: result.noEspnId });
        writeFileAtomic(indexPath, `${JSON.stringify(next)}\n`);
        const extra = [result.noEspnId.length && `${result.noEspnId.length} with no ESPN id`, result.skipped.length && `${result.skipped.length} not final or incomplete`].filter(Boolean).join(", ");
        console.log(`  ${season}: ${result.files.length} games, ${Math.round(bytes / 1024)} KB${extra ? ` (${extra})` : ""} (${Date.now() - started} ms)`);
      } catch (err) {
        failures.push(`${season}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } catch (err) {
    failures.push(err instanceof Error ? err.message : String(err));
  }
  if (failures.length) {
    console.error(`Official EPA failed; those seasons keep their previous files:\n- ${failures.join("\n- ")}`);
    process.exitCode = 1;
  }
}
