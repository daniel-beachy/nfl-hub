import {
  PLAYERS_SCHEMA_VERSION, playsFileSchema, stripsSchema,
  type LeftOut, type PassStrip, type PassTuple, type PlaysFile, type PlaysGame, type PositionGroup, type RunStrip, type RunTuple, type SeasonType, type Strips, type StripTable, type YardCounts,
} from "../../shared/players.ts";
import { isTeamId, type TeamId } from "../../shared/teams.ts";
import type { Row } from "../nflverse/read.ts";
import { classifyPlay, flag, get, n0, num, receiverOf, receiverScored, roundTo, runGapIndex, runnerScored, rusherOf, sideIndex, st, str } from "./rows.ts";

// The play lists the fields draw (docs/DATA-CONTRACT.md 10): every throw, target and run of
// each player and team, and the counts per yard behind a Leaders row. Pure, called by
// buildSeason. The plays are the ones the zone tables count (`classifyPlay`), plus scrambles
// among the runs, marked, so a quarterback's runs come close to his box score carries.

export interface PlaysInputs {
  season: number;
  generatedAt: string;
  pbp: readonly Row[];
  /** Everyone with a box score row. */
  people: ReadonlyMap<string, { name: string; positionGroup: PositionGroup | null }>;
  /** A name for someone in the play-by-play without a box score row. */
  nameOf: (id: string) => string;
  /** Whose files to write: the players and teams with a season file. */
  players: readonly string[];
  teams: readonly TeamId[];
  qualified: (id: string, type: SeasonType) => boolean;
  hasPost: boolean;
}
export interface PlaysOutput { players: PlaysFile[]; teams: PlaysFile[]; strips: Strips }

type Role = "throws" | "targets" | "runs";
interface Play { row: Row; game: PlaysGame }
interface List { plays: Play[]; leftOut: { reg: LeftOut; post: LeftOut } }
type Lists = Record<Role, List>;

const noneLeftOut = (): LeftOut => ({ sacks: 0, spikes: 0, kneels: 0, twoPoint: 0, noEpa: 0 });
const newList = (): List => ({ plays: [], leftOut: { reg: noneLeftOut(), post: noneLeftOut() } });
const newLists = (): Lists => ({ throws: newList(), targets: newList(), runs: newList() });

const who = (r: Row, role: "passer" | "receiver" | "rusher") => str(r[`${role}_player_id`]) ?? str(r[`${role}_id`]);

/** Why a play that is in the box score, or looks as if it should be, is not in the lists. Null when it is neither. */
function leftOutOf(r: Row): { reason: keyof LeftOut; roles: Role[] } | null {
  const type = r.play_type;
  if (type === "qb_spike") return { reason: "spikes", roles: ["throws"] };
  if (type === "qb_kneel") return { reason: "kneels", roles: ["runs"] };
  if (type !== "pass" && type !== "run") return null;
  const roles: Role[] = type === "pass" ? ["throws", "targets"] : ["runs"];
  if (flag(r.two_point_attempt)) return { reason: "twoPoint", roles };
  if (flag(r.sack)) return { reason: "sacks", roles: ["throws"] };
  return num(r.epa) === null ? { reason: "noEpa", roles } : null;
}

/** A touchdown after a lateral is one for the passer's list, and only a catch in the receiver's. (After a run it is in no list: `runnerScored`.) */
const resultOf = (r: Row, role: "throws" | "targets") =>
  flag(r.interception) ? 3 : (role === "throws" ? flag(r.pass_touchdown) : receiverScored(r)) ? 2 : flag(r.complete_pass) ? 1 : 0;
const clockOf = (r: Row) => {
  const t = str(r.time);
  return t !== null && /^\d{1,2}:\d{2}$/.test(t) ? t : null;
};
const gameOrder = (a: PlaysGame, b: PlaysGame) =>
  a.seasonType === b.seasonType ? a.week - b.week || a.gameId.localeCompare(b.gameId) : a.seasonType === "reg" ? -1 : 1;

// ---------------------------------------------------------------- strips

/** Counts by yard as [first yard, count, ...] with no zeros at either end. Exported for tests. */
export function yardCounts(yards: readonly number[]): YardCounts {
  if (yards.length === 0) return [];
  const lo = Math.min(...yards);
  const counts = Array.from({ length: Math.max(...yards) - lo + 1 }, () => 0);
  for (const y of yards) counts[y - lo]!++;
  return [lo, ...counts];
}
const sorted = (yards: readonly number[]) => [...yards].sort((a, b) => a - b);
function passStrip(plays: readonly Play[], role: "throws" | "targets"): PassStrip {
  const cells = [0, 1, 2].map(() => [[], [], [], []] as number[][]);
  let unknown = 0;
  for (const { row } of plays) {
    const side = sideIndex(row);
    const air = num(row.air_yards);
    if (side === null || air === null) unknown++;
    else cells[side]![resultOf(row, role)]!.push(air);
  }
  return { cells: cells.map(([inc, comp, td, int]) => [yardCounts(inc!), yardCounts(comp!), sorted(td!), sorted(int!)]), ...(unknown > 0 && { unknown }) };
}
const runYards = (r: Row) => num(r.rushing_yards) ?? n0(r.yards_gained);
function runStrip(plays: readonly Play[]): RunStrip {
  const cells = Array.from({ length: 7 }, () => [[], []] as number[][]);
  let unknown = 0;
  for (const { row } of plays) {
    if (flag(row.qb_scramble)) continue;
    const gap = runGapIndex(row);
    if (gap === null) unknown++;
    else cells[gap]![runnerScored(row) ? 1 : 0]!.push(runYards(row));
  }
  return { cells: cells.map(([runs, td]) => [yardCounts(runs!), sorted(td!)]), ...(unknown > 0 && { unknown }) };
}

// ---------------------------------------------------------------- the build

export function buildPlays(inp: PlaysInputs): PlaysOutput {
  const byPlayer = new Map<string, Lists>(inp.players.map((id) => [id, newLists()]));
  const byTeam = new Map<string, Lists>(inp.teams.map((id) => [id, newLists()]));
  const games = new Map<string, PlaysGame>(); // game|team

  for (const r of inp.pbp) {
    const team = str(r.posteam);
    const opponent = str(r.defteam);
    if (!team || !isTeamId(team) || !opponent || !isTeamId(opponent)) continue;
    const type = st(r.season_type);
    const out = leftOutOf(r);
    if (out) {
      for (const role of out.roles) {
        const id = who(r, role === "throws" ? "passer" : role === "targets" ? "receiver" : "rusher");
        if (role === "targets" && id === null) continue;
        for (const l of [byTeam.get(team), id === null ? undefined : byPlayer.get(id)]) if (l) l[role].leftOut[type][out.reason]++;
      }
      continue;
    }
    const c = classifyPlay(r);
    if (!c) continue;
    const gameId = String(r.game_id);
    const game = get(games, `${gameId}|${team}`, () => ({ gameId, week: n0(r.week), seasonType: type, team, opponent, home: gameId.endsWith(`_${team}`) }));
    const play: Play = { row: r, game };
    const add = (role: Role, id: string) => {
      byPlayer.get(id)?.[role].plays.push(play);
      if (role !== "targets") byTeam.get(team)?.[role].plays.push(play);
    };
    if (c.attempt) add("throws", r.passer_id as string);
    if (c.target) add("targets", receiverOf(r)!);
    // A scramble is a dropback, credited to the passer; nflverse gives it no runner of its own.
    if (c.run) add("runs", rusherOf(r)!);
    else if (c.dropback && r.play_type === "run" && flag(r.qb_scramble)) add("runs", r.passer_id as string);
  }

  const file = (id: string, lists: Lists, roles: Role[]): PlaysFile => {
    const gameList = [...new Set(roles.flatMap((k) => lists[k].plays.map((p) => p.game)))].sort(gameOrder);
    const gameIndex = new Map(gameList.map((g, i) => [g, i]));
    const people: PlaysFile["people"] = [];
    const peopleIndex = new Map<string, number>();
    const person = (pid: string) =>
      get(peopleIndex, pid, () => people.push({ id: pid, name: inp.people.get(pid)?.name ?? inp.nameOf(pid), positionGroup: inp.people.get(pid)?.positionGroup ?? null }) - 1);
    // The sort is stable, so plays keep the play-by-play's order within a game.
    const inOrder = (k: Role) => lists[k].plays.map((p) => ({ ...p, g: gameIndex.get(p.game)! })).sort((a, b) => a.g - b.g);
    const passes = (k: "throws" | "targets"): PassTuple[] => inOrder(k).map(({ row: r, g }) => {
      const caught = flag(r.complete_pass);
      // The passer keeps yards after a lateral; the receiver's own count stops there.
      const yards = caught ? num(k === "throws" ? r.passing_yards : r.receiving_yards) ?? n0(r.yards_gained) : 0;
      return [
        g, n0(r.qtr), clockOf(r), num(r.down), num(r.ydstogo), num(r.yardline_100),
        num(r.air_yards), sideIndex(r), resultOf(r, k), yards, caught ? num(r.yards_after_catch) : null, roundTo(n0(r.epa), 2),
        person(r.passer_id as string), receiverOf(r) === null ? null : person(receiverOf(r)!),
      ];
    });
    const runs = (): RunTuple[] => inOrder("runs").map(({ row: r, g }) => {
      const scramble = flag(r.qb_scramble);
      return [
        g, n0(r.qtr), clockOf(r), num(r.down), num(r.ydstogo), num(r.yardline_100),
        runYards(r), runGapIndex(r), runnerScored(r) ? 1 : 0, scramble ? 1 : 0, roundTo(n0(r.epa), 2),
        person(scramble ? (r.passer_id as string) : rusherOf(r)!),
      ];
    });
    const has = (k: Role) => roles.includes(k) && lists[k].plays.length > 0;
    return playsFileSchema.parse({
      schemaVersion: PLAYERS_SCHEMA_VERSION, season: inp.season, generatedAt: inp.generatedAt, id: id as PlaysFile["id"], games: gameList, people,
      ...(has("throws") && { throws: { plays: passes("throws"), leftOut: lists.throws.leftOut } }),
      ...(has("targets") && { targets: { plays: passes("targets"), leftOut: lists.targets.leftOut } }),
      ...(has("runs") && { runs: { plays: runs(), leftOut: lists.runs.leftOut } }),
    } satisfies PlaysFile);
  };

  const table = (type: SeasonType): StripTable => {
    const of = (plays: readonly Play[]) => plays.filter((p) => p.game.seasonType === type);
    const everyone = (role: "throws" | "runs") => of([...byTeam.values()].flatMap((l) => l[role].plays));
    const t: StripTable = { league: { passing: passStrip(everyone("throws"), "throws"), rushing: runStrip(everyone("runs")) }, passing: {}, receiving: {}, rushing: {} };
    for (const [id, l] of byPlayer) {
      if (!inp.qualified(id, type)) continue;
      const group = inp.people.get(id)?.positionGroup;
      if (group === "QB") t.passing[id] = passStrip(of(l.throws.plays), "throws");
      else if (group === "RB") t.rushing[id] = runStrip(of(l.runs.plays));
      else t.receiving[id] = passStrip(of(l.targets.plays), "targets");
    }
    return t;
  };
  const strips = stripsSchema.parse({
    schemaVersion: PLAYERS_SCHEMA_VERSION, season: inp.season, generatedAt: inp.generatedAt, reg: table("reg"), post: inp.hasPost ? table("post") : null,
  } satisfies Strips);

  return {
    players: [...byPlayer].map(([id, l]) => file(id, l, ["throws", "targets", "runs"])),
    teams: [...byTeam].map(([id, l]) => file(id, l, ["throws", "runs"])), // its targets are its throws
    strips,
  };
}
