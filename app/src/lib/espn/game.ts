import { teamFromEspnId, teamFromGamebook, type TeamId } from "../../../../shared/teams.ts";
import type { EspnBoxscore, EspnDrive, EspnEvent, EspnPlay, EspnScoreboard, EspnSummary } from "./schemas.ts";

// ESPN's shapes turned into ours: canonical team ids, times as epoch milliseconds, plays
// in one flat ordered list. Pure functions; the feed (feed.ts) calls them.
//
// IMPORTANT: a LiveGame or LiveSlate is the newest data ESPN has. Pages must never draw
// one directly, or the spoiler delay leaks. They draw the views made from them in
// timeshift.ts (plan 9.3).

export type GameState = "pre" | "in" | "post";

export interface Spot {
  down: number | null;
  distance: number | null;
  /** 0 to 100 measured from one fixed end of the field, as ESPN sends it. */
  yardLine: number | null;
  yardsToEndzone: number | null;
  team: TeamId | null;
  /** "2nd & 5" */
  text: string | null;
  /** "SF 49" */
  possessionText: string | null;
}

export interface LivePlay {
  id: string;
  driveId: string;
  /**
   * When this play becomes visible to a delayed viewer, epoch ms. It is the play's
   * wallclock, made non-decreasing down the list so a play can never show before an
   * earlier one. A play with no wallclock borrows the next play's, or the time we first
   * saw it.
   */
  at: number;
  /** ESPN's own wallclock, epoch ms, or null when missing or unreadable. */
  wallclock: number | null;
  period: number;
  /** Game clock as ESPN prints it, "14:20". */
  clock: string;
  type: string;
  typeId: string | null;
  text: string;
  /** Score after the play. A touchdown play already includes its extra point or two-point try. */
  homeScore: number;
  awayScore: number;
  scoring: boolean;
  /** "touchdown", "field-goal", "safety" */
  scoringType: string | null;
  penalty: boolean;
  turnover: boolean;
  yards: number | null;
  start: Spot;
  end: Spot;
  /** ESPN's home win probability after the play, 0 to 1. */
  homeWp: number | null;
}

export interface LiveDrive {
  id: string;
  team: TeamId | null;
  /** ESPN's summary of the whole drive. Only safe to show once the drive is over for the viewer. */
  result: string | null;
  description: string | null;
  isScore: boolean;
}

export interface BoxTeam {
  team: TeamId;
  stats: { name: string; label: string; value: string }[];
}
export interface BoxPlayerGroup {
  team: TeamId;
  /** "passing", "rushing", ... */
  name: string;
  keys: string[];
  labels: string[];
  players: { id: string; name: string; jersey: string | null; stats: string[] }[];
}
export interface LiveBox {
  teams: BoxTeam[];
  players: BoxPlayerGroup[];
}

export interface LiveGame {
  id: string;
  /** When this copy was fetched, on the feed's clock. */
  fetchedAt: number;
  kickoff: number;
  /** False while the league has not set a time: `kickoff` is then midnight on a day that can still change. */
  timeSet: boolean;
  season: number | null;
  /** Neither team's own stadium: no home advantage in the pregame odds. */
  neutral: boolean;
  /** ESPN's state right now. Not for display: a delayed viewer may not be there yet. */
  state: GameState;
  /** ESPN's word when the game was called off ("Canceled", "Postponed"). */
  off: string | null;
  home: TeamId;
  away: TeamId;
  /** The header's score right now. Not for display; the view takes scores from plays. */
  score: { home: number; away: number } | null;
  plays: LivePlay[];
  drives: LiveDrive[];
  box: LiveBox | null;
  /** Items ESPN sent that did not match the schema and were left out. */
  dropped: number;
}

/**
 * ESPN's own word for a game that was not played ("Canceled", "Postponed"), or null. ESPN
 * gives such games the state "post" and the score 0 to 0, like a finished one.
 */
export function notPlayed(detail: string | null | undefined): string | null {
  return detail && /^(cancell?ed|postponed)\b/i.test(detail) ? detail : null;
}

/** A spot as the league writes it ("NO 29", "50") in yards from the offense's target end zone, or null when it can't be read. */
export function yardsToEndzone(spot: string, offense: TeamId): number | null {
  const m = /^(?:([A-Z]{2,3}) )?(-?\d+)$/.exec(spot);
  if (!m) return null;
  if (!m[1]) return m[2] === "50" ? 50 : null;
  const side = teamFromGamebook(m[1])?.id;
  return side ? (side === offense ? 100 - Number(m[2]) : Number(m[2])) : null;
}

type RawSpot = EspnPlay["start"];
const spotTeam = (raw: RawSpot) => (raw?.team && teamFromEspnId(raw.team.id)?.id) ?? null;

/**
 * Whether the spots in words name one team only, all game long: ESPN wrote "LV" for both ends of
 * Las Vegas against Cleveland (401772784, in 2025). Which end is meant can't be told from them.
 */
function oneEnd(spots: readonly RawSpot[]): boolean {
  const codes = spots.flatMap((s) => /^[A-Z]{2,3}(?= )/.exec(s?.possessionText ?? "")?.[0] ?? []);
  return codes.length > 60 && new Set(codes).size === 1;
}

/**
 * The spot in words ("TB 1") decides how far the ball is from the end zone: it is what the play's own
 * description says. ESPN's number counts nearly half of the punts from the wrong goal line, and
 * from 2020 to 2024 it is now and then plain wrong (72 for "WSH 11" with Buffalo at that 11).
 * Not on a goal line: "JAX 0" is an interception in the end zone, and the number has the touchback.
 */
function toSpot(raw: RawSpot, believeWords: boolean): Spot {
  const positive = (n: number | undefined) => (n !== undefined && n > 0 ? n : null);
  const team = spotTeam(raw);
  const words = (believeWords && raw?.possessionText) || null;
  const said = team && words ? yardsToEndzone(words, team) : null;
  return {
    down: positive(raw?.down),
    distance: raw?.distance ?? null,
    yardLine: raw?.yardLine ?? null,
    yardsToEndzone: said !== null && said > 0 && said < 100 ? said : (raw?.yardsToEndzone ?? said),
    team,
    text: raw?.shortDownDistanceText ?? null,
    possessionText: words,
  };
}

function toMs(iso: string | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function toBox(raw: EspnBoxscore | undefined): LiveBox | null {
  if (!raw) return null;
  const teams: BoxTeam[] = [];
  for (const t of raw.teams) {
    const team = teamFromEspnId(t.team.id)?.id;
    if (team && t.statistics.length) teams.push({ team, stats: t.statistics.map((s) => ({ name: s.name, label: s.label ?? s.name, value: s.displayValue })) });
  }
  const players: BoxPlayerGroup[] = [];
  for (const t of raw.players) {
    const team = teamFromEspnId(t.team.id)?.id;
    if (!team) continue;
    for (const g of t.statistics) {
      if (!g.athletes.length) continue;
      players.push({
        team,
        name: g.name,
        keys: g.keys ?? [],
        labels: g.labels,
        players: g.athletes.map((a) => ({ id: a.athlete.id, name: a.athlete.displayName, jersey: a.athlete.jersey ?? null, stats: a.stats })),
      });
    }
  }
  return teams.length || players.length ? { teams, players } : null;
}

function sides(competitors: { homeAway: "home" | "away"; team: { id: string }; score?: string }[]) {
  const home = competitors.find((c) => c.homeAway === "home");
  const away = competitors.find((c) => c.homeAway === "away");
  const homeTeam = home && teamFromEspnId(home.team.id)?.id;
  const awayTeam = away && teamFromEspnId(away.team.id)?.id;
  if (!home || !away || !homeTeam || !awayTeam) return null;
  const h = Number(home.score);
  const a = Number(away.score);
  const score = home.score !== undefined && away.score !== undefined && Number.isFinite(h) && Number.isFinite(a) ? { home: h, away: a } : null;
  return { home: homeTeam, away: awayTeam, score };
}

interface ScoreRow {
  homeScore: number;
  awayScore: number;
  scoringPlay?: boolean;
}

/**
 * The score after each play, with ESPN's slips ironed out: a timeout, a two-minute warning
 * or a penalty row can carry an older score or 0 to 0 (47 of 238 games in 2026). A lower
 * score is a slip when it comes back by itself. It is real when it stays, or when the
 * points are scored again (a touchdown taken back). At the end of the list, where nothing
 * comes after it yet, the header's score decides.
 */
export function settledScores(rows: readonly ScoreRow[], header: { home: number; away: number } | null): { home: number; away: number }[] {
  const out: { home: number; away: number }[] = [];
  let held = { home: 0, away: 0 };
  rows.forEach((row, i) => {
    const own = { home: row.homeScore, away: row.awayScore };
    if (own.home < held.home || own.away < held.away) {
      const j = rows.findIndex((r, k) => k > i && r.homeScore >= held.home && r.awayScore >= held.away);
      let slip: boolean;
      if (j === -1) slip = i >= rows.length - 3 && (header === null || (header.home >= held.home && header.away >= held.away));
      else {
        const home = rows[j]!.homeScore - rows[j - 1]!.homeScore;
        const away = rows[j]!.awayScore - rows[j - 1]!.awayScore;
        slip = !(rows[j]!.scoringPlay && (home === 0) !== (away === 0) && home + away <= 8);
      }
      if (slip) own.home = Math.max(own.home, held.home);
      if (slip) own.away = Math.max(own.away, held.away);
    }
    held = own;
    out.push(own);
  });
  return out;
}

/** A play cannot have happened this long after we asked: a wrong stamp, not a slow device clock. */
const FUTURE_MS = 10 * 60_000;

/**
 * Drops the times that do not fit the order of the plays, so one play stamped a day late
 * does not hold back every play after it. The longest run of times that never goes back is
 * believed; the others become null, like a play ESPN gave no time.
 */
export function believableTimes(times: readonly (number | null)[], askedAt = Infinity): (number | null)[] {
  const ends: number[] = [];
  const before: number[] = [];
  times.forEach((t, i) => {
    before[i] = -1;
    if (t === null || t > askedAt + FUTURE_MS) return;
    // The first run whose last time is later than this one's (binary search).
    let lo = 0;
    let hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[ends[mid]!]! <= t) lo = mid + 1;
      else hi = mid;
    }
    before[i] = lo > 0 ? ends[lo - 1]! : -1;
    ends[lo] = i;
  });
  const out: (number | null)[] = times.map(() => null);
  for (let i = ends.at(-1) ?? -1; i !== -1; i = before[i]!) out[i] = times[i]!;
  return out;
}

/**
 * `firstSeen` remembers, across calls, when a play without a wallclock was first seen, so
 * its release time does not move with every poll. Pass the same map each time for a game.
 */
export function normalizeSummary(raw: EspnSummary, fetchedAt: number, dropped = 0, firstSeen: Map<string, number> = new Map()): LiveGame | null {
  const comp = raw.header.competitions[0]!;
  const teams = sides(comp.competitors);
  const kickoff = toMs(comp.date);
  // Two NFL teams and a start time, or it is not a game we can show (Pro Bowl, bad data).
  if (!teams || kickoff === null) return null;

  const rawDrives: EspnDrive[] = [...(raw.drives?.previous ?? [])];
  const current = raw.drives?.current;
  if (current) {
    const i = rawDrives.findIndex((d) => d.id === current.id);
    // The copy with more plays is the fresher one.
    if (i === -1) rawDrives.push(current);
    else if (current.plays.length > rawDrives[i]!.plays.length) rawDrives[i] = current;
  }

  const wp = new Map(raw.winprobability.map((p) => [p.playId, p.homeWinPercentage]));
  const believeWords = !oneEnd(rawDrives.flatMap((d) => d.plays.flatMap((p) => [p.start, p.end])));
  const plays: LivePlay[] = [];
  const drives: LiveDrive[] = [];
  const seen = new Set<string>();
  for (const d of rawDrives) {
    drives.push({ id: d.id, team: (d.team && teamFromEspnId(d.team.id)?.id) ?? null, result: d.displayResult ?? d.result ?? null, description: d.description ?? null, isScore: d.isScore ?? false });
    for (const p of d.plays) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      plays.push({
        id: p.id,
        driveId: d.id,
        at: 0,
        wallclock: toMs(p.wallclock),
        period: p.period.number,
        clock: p.clock.displayValue,
        type: p.type?.text ?? "Play",
        typeId: p.type?.id ?? null,
        text: p.text ?? "",
        homeScore: p.homeScore,
        awayScore: p.awayScore,
        scoring: p.scoringPlay ?? false,
        scoringType: p.scoringType?.name ?? null,
        penalty: p.isPenalty ?? false,
        turnover: p.isTurnover ?? false,
        yards: p.statYardage ?? null,
        start: toSpot(p.start, believeWords),
        end: toSpot(p.end, believeWords),
        homeWp: wp.get(p.id) ?? null,
      });
    }
  }

  const scores = settledScores(plays.map((p) => ({ homeScore: p.homeScore, awayScore: p.awayScore, scoringPlay: p.scoring })), teams.score);
  plays.forEach((p, i) => Object.assign(p, { homeScore: scores[i]!.home, awayScore: scores[i]!.away }));

  // Release times. Backwards: a play with no (believable) wallclock happened before the next
  // one that has one. Trailing ones use the time we first saw them. Then forwards: never earlier
  // than the play before.
  const times = believableTimes(plays.map((p) => p.wallclock), fetchedAt);
  let next: number | null = null;
  for (let i = plays.length - 1; i >= 0; i--) {
    const p = plays[i]!;
    const own = times[i]!;
    if (own !== null) next = own;
    // The last play of a list stamped before the one ahead of it ("END GAME", now and then): the floor below puts it there.
    const early = own === null && next === null && p.wallclock !== null && p.wallclock <= fetchedAt + FUTURE_MS ? p.wallclock : null;
    if (own === null && next === null && early === null && !firstSeen.has(p.id)) firstSeen.set(p.id, fetchedAt);
    p.at = own ?? next ?? early ?? firstSeen.get(p.id) ?? fetchedAt;
  }
  let floor = -Infinity;
  for (const p of plays) floor = p.at = Math.max(p.at, floor);

  return {
    id: raw.header.id,
    fetchedAt,
    kickoff,
    timeSet: raw.header.timeValid ?? true,
    season: raw.header.season?.year ?? null,
    neutral: comp.neutralSite ?? false,
    state: comp.status.type.state,
    off: notPlayed(comp.status.type.shortDetail ?? comp.status.type.detail),
    home: teams.home,
    away: teams.away,
    score: teams.score,
    plays,
    drives,
    box: toBox(raw.boxscore),
    dropped,
  };
}

export interface SlateGame {
  id: string;
  kickoff: number;
  /** False while the league has not set a time. */
  timeSet?: boolean;
  neutral?: boolean;
  state: GameState;
  home: TeamId;
  away: TeamId;
  score: { home: number; away: number } | null;
  period: number | null;
  clock: string | null;
  /** ESPN's short status line: "Final", "11/16 - 8:15 PM EST", "Halftime". */
  detail: string | null;
  situation: { possession: TeamId | null; text: string | null; spot: string | null; redZone: boolean; homeWp: number | null } | null;
}

export interface LiveSlate {
  fetchedAt: number;
  season: number | null;
  /** ESPN's season type: 2 regular season, 3 postseason. */
  seasonType: number | null;
  week: number | null;
  games: SlateGame[];
  dropped: number;
  /** Games whose teams are not known yet (the playoffs, before the round is set). */
  undecided?: number;
}

function toSlateGame(e: EspnEvent): SlateGame | null {
  const comp = e.competitions[0]!;
  const teams = sides(comp.competitors);
  const kickoff = toMs(e.date);
  if (!teams || kickoff === null) return null;
  const s = comp.situation;
  const gameState = comp.status.type.state;
  return {
    id: e.id,
    kickoff,
    ...(comp.timeValid === false ? { timeSet: false } : {}),
    neutral: comp.neutralSite ?? false,
    state: gameState,
    home: teams.home,
    away: teams.away,
    score: gameState === "pre" || notPlayed(comp.status.type.shortDetail) ? null : teams.score,
    period: comp.status.period || null,
    clock: comp.status.displayClock ?? null,
    detail: comp.status.type.shortDetail ?? null,
    situation:
      s && gameState === "in"
        ? {
            possession: (s.possession && teamFromEspnId(s.possession)?.id) || null,
            text: s.shortDownDistanceText ?? null,
            spot: s.possessionText ?? null,
            redZone: s.isRedZone ?? false,
            homeWp: s.lastPlay?.probability?.homeWinPercentage ?? null,
          }
        : null,
  };
}

/** ESPN's "teams" of the Pro Bowl: AFC and NFC. */
const ALL_STARS: ReadonlySet<string> = new Set(["31", "32"]);

export function normalizeScoreboard(raw: EspnScoreboard, fetchedAt: number, dropped = 0): LiveSlate {
  const games: SlateGame[] = [];
  let undecided = 0;
  for (const e of raw.events) {
    const g = toSlateGame(e);
    if (g) games.push(g);
    // ESPN's stand-ins for "TBD" are teams -1 and -2.
    else if (e.competitions[0]!.competitors.some((c) => c.team.id.startsWith("-"))) undecided++;
    // The Pro Bowl, AFC against NFC, is no game of the season: the week before the Super Bowl has none.
    else if (e.competitions[0]!.competitors.every((c) => ALL_STARS.has(c.team.id))) continue;
    else dropped++;
  }
  games.sort((a, b) => a.kickoff - b.kickoff || a.id.localeCompare(b.id));
  return { fetchedAt, season: raw.season?.year ?? null, seasonType: raw.season?.type ?? null, week: raw.week?.number ?? null, games, dropped, undecided };
}
