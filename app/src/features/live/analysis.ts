import { classify, estimateEpa, type PlayEpa, type PlayKind } from "../../../../shared/epa.ts";
import type { EpTable } from "../../../../shared/ep.ts";
import { matchable, matchOfficial, readRow, type OfficialGame, type OfficialPlay } from "../../../../shared/official.ts";
import { teamFromGamebook, type TeamId } from "../../../../shared/teams.ts";
import type { BoxPlayerGroup, LivePlay } from "../../lib/espn/game.ts";
import type { DriveView, GameView } from "../../lib/espn/timeshift.ts";
import { gainOn, giveaways, lostSnapAt, ruling } from "./ruling.ts";

// Everything the game page shows beyond ESPN's own numbers, derived from a delayed view
// (plan 9.3) and nothing else, so it can never be ahead of the viewer. Pure; tested in
// analysis.test.ts on the fixture game.

/** Explosive plays, as most public analytics count them: a pass of 20 or more yards, a run of 10 or more. */
export const EXPLOSIVE = { pass: 20, rush: 10 } as const;

export interface PlayRow {
  play: LivePlay;
  kind: PlayKind;
  /** The team with the ball at the snap. */
  offense: TeamId | null;
  /** EPA: nflverse's official value where the play was matched to its row, else the estimate (null without either, or for plays with no EPA). */
  epa: number | null;
  /** The play's nflverse row, when an official file was used and the play matched one. */
  official: OfficialPlay | null;
  /** Home win probability after the play, from `Analysis.wpSource`. */
  homeWp: number | null;
  /** A pass or a rush: the plays efficiency is measured on. */
  counts: boolean;
  success: boolean | null;
  /** Yards the offense gained as a box score credits them, penalties left out. Null on plays that are not a pass, a run or a kneel. */
  gain: number | null;
  explosive: boolean;
  /** The teams that lost the ball on it, once for each time. */
  giveaways: TeamId[];
  /** Change in the home team's win probability on this play, 0 to 1 scale. */
  wpa: number | null;
  /** Seconds of game time elapsed at the snap. */
  elapsed: number;
}

export interface TeamSummary {
  team: TeamId;
  /** Passes and runs: the plays EPA and success are measured on. */
  plays: number;
  /** Plays and yards as a box score counts them, kneels included: ESPN's own when the viewer has a box score, else added up from the plays. */
  total: { plays: number; yards: number };
  yardsPerPlay: number | null;
  epa: number | null;
  epaPerPlay: number | null;
  successRate: number | null;
  dropbacks: number;
  passEpa: number | null;
  carries: number;
  rushEpa: number | null;
  thirdDowns: { att: number; conv: number };
  explosive: number;
  turnovers: number;
}

export interface DriveRow {
  drive: DriveView;
  /** Yards from the offense's own goal line, 0 to 100, where the drive started and where it ended, before any kick. */
  from: number | null;
  to: number | null;
  /** Passes, runs and kneels, as ESPN counts a drive's plays: no kicks, no penalties without a play. */
  snaps: number;
}

/** How much of a game the official file covered. */
export interface OfficialCoverage {
  /** ESPN plays that can have an nflverse row (snaps, penalties, kickoffs), and how many found one. */
  matchable: number;
  matched: number;
  /** Passes and rushes, and how many carry official EPA. */
  counted: number;
  countedOfficial: number;
}

export interface Analysis {
  rows: PlayRow[];
  /** Whether there is EPA at all: an EP table to estimate it, or an official file. */
  hasEpa: boolean;
  /** "official" once nflverse's file is used (plays it could not match keep the estimate). */
  epaSource: "estimated" | "official";
  /** Whose win probability `homeWp` and the chart show. */
  wpSource: "espn" | "nflverse";
  official: OfficialCoverage | null;
  teams: { home: TeamSummary; away: TeamSummary };
  drives: DriveRow[];
  /** The plays that moved win probability most, biggest first. */
  swings: PlayRow[];
  /** Home win probability after each play that has one, by elapsed game time. A finished game ends on its result: 1, 0, or 0.5 for a tie. */
  wp: { elapsed: number; wp: number; row: PlayRow }[];
  /** The result as the home team's share, 1, 0 or 0.5; null until the game is final for the viewer. */
  result: number | null;
  /** Game length in seconds at its current period: 3600, or more with overtime. */
  length: number;
  /** Periods drawn (4, or more with overtime) and the length of an overtime period. */
  periods: number;
  ot: number;
}

function clockSeconds(clock: string): number {
  const [m, s] = clock.split(":").map(Number);
  return (Number.isFinite(m) ? m! : 0) * 60 + (Number.isFinite(s) ? s! : 0);
}

/** Regular-season overtime is 10 minutes, playoff overtime 15: read it from the clocks seen. */
function overtimeLength(plays: readonly LivePlay[]): number {
  return plays.some((p) => p.period >= 5 && clockSeconds(p.clock) > 600) ? 900 : 600;
}

export function elapsedAt(period: number, clock: string, ot = 600): number {
  const left = clockSeconds(clock);
  if (period <= 4) return (period - 1) * 900 + Math.max(0, 900 - left);
  return 3600 + (period - 5) * ot + Math.max(0, ot - left);
}

/**
 * Six points for the offense on a play ESPN calls a score. The points alone don't do: a touchdown
 * taken back on review can keep them, and now and then the row before already has them.
 */
const isTouchdown = (p: LivePlay, prev: LivePlay | undefined, offenseIsHome: boolean) => {
  if (!p.scoring) return false;
  const [home, away] = [p.homeScore - (prev?.homeScore ?? 0), p.awayScore - (prev?.awayScore ?? 0)];
  if (home === 0 && away === 0) return p.scoringType === "touchdown" && !/\breturn\b/i.test(p.type);
  return (offenseIsHome ? home : away) >= 6;
};

/** ESPN's own third downs ("6-15": converted, tried), from the box score the viewer has. */
function boxThirds(view: GameView, team: TeamId): { att: number; conv: number } | null {
  const value = view.box.state === "ok" ? view.box.box.teams.find((t) => t.team === team)?.stats.find((s) => s.name === "thirdDownEff")?.value : undefined;
  const m = /^(\d+)-(\d+)$/.exec(value ?? "");
  return m ? { conv: Number(m[1]), att: Number(m[2]) } : null;
}

/** ESPN's own total plays and yards for a team, from the box score the viewer has. */
function boxTotals(view: GameView, team: TeamId): { plays: number; yards: number } | null {
  const stats = view.box.state === "ok" ? view.box.box.teams.find((t) => t.team === team)?.stats : undefined;
  const read = (name: string) => {
    const s = stats?.find((x) => x.name === name);
    return s && /^-?\d+$/.test(s.value) ? Number(s.value) : null;
  };
  const plays = read("totalOffensivePlays");
  const yards = read("totalYards");
  return plays === null || yards === null ? null : { plays, yards };
}

/** Whether a first down came from the defense's foul after a play that fell short: no conversion in a box score. */
const byPenalty = (r: PlayRow, team: TeamId) => (r.gain ?? 0) < (r.play.start.distance ?? 0) && [...ruling(r.play.text).matchAll(/\bpenalty on ([A-Z]{2,3})\b/gi)].some((m) => teamFromGamebook(m[1]!)?.id !== team);

function summarize(team: TeamId, rows: readonly PlayRow[], view: GameView, hasEpa: boolean): TeamSummary {
  const own = rows.filter((r) => r.counts && r.offense === team);
  const withEpa = own.filter((r) => r.epa !== null);
  const sum = (rs: readonly PlayRow[]) => rs.reduce((s, r) => s + r.epa!, 0);
  const per = (rs: readonly PlayRow[]) => (hasEpa && rs.length ? sum(rs) / rs.length : null);
  const passes = withEpa.filter((r) => r.kind === "pass");
  const rushes = withEpa.filter((r) => r.kind === "rush");
  const credited = rows.filter((r) => r.gain !== null && r.offense === team);
  const total = boxTotals(view, team) ?? { plays: credited.length, yards: credited.reduce((s, r) => s + r.gain!, 0) };
  const third = { att: 0, conv: 0 };
  rows.forEach((r, i) => {
    if (r.gain === null || r.offense !== team || r.play.start.down !== 3) return;
    third.att++;
    const prev = rows[i - 1]?.play;
    if (isTouchdown(r.play, prev, team === view.home) || (r.play.end.team === team && r.play.end.down === 1 && !byPenalty(r, team))) third.conv++;
  });
  return {
    team,
    plays: own.length,
    total,
    yardsPerPlay: total.plays ? total.yards / total.plays : null,
    epa: hasEpa ? sum(withEpa) : null,
    epaPerPlay: per(withEpa),
    successRate: hasEpa && withEpa.length ? withEpa.filter((r) => r.success).length / withEpa.length : null,
    dropbacks: own.filter((r) => r.kind === "pass").length,
    passEpa: per(passes),
    carries: own.filter((r) => r.kind === "rush").length,
    rushEpa: per(rushes),
    thirdDowns: boxThirds(view, team) ?? third,
    explosive: own.filter((r) => r.explosive).length,
    turnovers: rows.reduce((n, r) => n + r.giveaways.filter((t) => t === team).length, 0),
  };
}

/**
 * A drive from its passes, runs, kneels and penalties. A kick ends a drive but is no part of
 * how far it got, and ESPN often gives a punt's spot from the wrong goal line (a punt from a
 * team's own 43 as 43 yards from the end zone, so a drive that lost 2 yards drew as 87).
 * `rows` are the whole game's, so the play before a drive's first one has its score.
 */
function driveRow(drive: DriveView, rows: readonly PlayRow[], indexOf: ReadonlyMap<string, number>, home: TeamId): DriveRow {
  const team = drive.team;
  const own = drive.plays.map((p) => rows[indexOf.get(p.id)!]!).filter((r) => r.offense === team && r.kind !== "none");
  const moves = own.filter((r) => r.kind !== "kick");
  const spot = (y: number | null) => (y !== null && y >= 0 && y <= 100 ? 100 - y : null);
  const scored = (r: PlayRow) => isTouchdown(r.play, rows[indexOf.get(r.play.id)! - 1]?.play, team === home);
  // The drive ends with its touchdown: a flag on the try comes after it, at the 15.
  const last = moves.find(scored) ?? moves.at(-1);
  // A drive that is only a kick (a field goal after a turnover) starts and ends where it was kicked.
  const from = spot((moves[0] ?? own[0])?.play.start.yardsToEndzone ?? null);
  let to = from;
  if (last && team) {
    const { start, end } = last.play;
    const began = spot(start.yardsToEndzone);
    if (scored(last)) to = 100;
    // After an interception ESPN names the offense at the spot of the catch.
    else if (end.team === team && !last.giveaways.includes(team) && end.yardsToEndzone !== null && end.yardsToEndzone > 0) to = spot(end.yardsToEndzone);
    // The ball was lost, or a half ended: as far as the play itself went.
    else to = spot(lostSnapAt(last.play)) ?? (began === null ? null : Math.min(100, Math.max(0, began + (last.gain ?? 0))));
  }
  return { drive, from, to, snaps: own.filter((r) => r.gain !== null).length };
}

/**
 * After a game's last snap the win probability is the result. The numbers themselves can stop
 * short: nflverse gives a touchdown the value from before its try, so a game lost on a failed
 * two-point pass ends at 49%. A last snap without a number (nflverse gives a kneel none)
 * stays without: the line then just runs on to the result.
 */
function settle(rows: PlayRow[], result: number): void {
  const last = rows.findLastIndex((r) => r.kind !== "none");
  const r = rows[last];
  if (!r || r.homeWp === null) return;
  rows[last] = { ...r, homeWp: result, wpa: r.wpa === null ? null : result - (r.homeWp - r.wpa) };
  for (let i = last + 1; i < rows.length; i++) if (rows[i]!.homeWp !== null) rows[i] = { ...rows[i]!, homeWp: result, wpa: 0 };
}

/** Whether a play can be what moved a game: not a timeout, a period marker or a kneel, whatever number stands next to it. */
const canSwing = (r: PlayRow) => (r.kind !== "none" && r.kind !== "kneel") || r.play.scoring || /kickoff/i.test(r.play.type);

/** Below this share of matchable plays matched, ESPN's win probability is kept: a chart mixing two models would mislead. */
export const NFLVERSE_WP_MIN_SHARE = 0.9;

/**
 * Everything the game page shows, from the delayed view. `official` (nflverse's file for
 * the game) is used only when the game is final for the viewer, so it can reveal nothing
 * the viewer has not seen: matched plays take its EPA, and, when nearly every play
 * matched, its win probability (plays without a row then have none, rather than ESPN's).
 */
export function analyze(view: GameView, table: EpTable | null, official: OfficialGame | null = null): Analysis {
  const plays = view.plays;
  const epas: (PlayEpa | null)[] = table ? estimateEpa(plays, view.home, table) : plays.map(() => null);
  const ot = overtimeLength(plays);
  const use = official && view.status === "final" && official.home === view.home && official.away === view.away ? official : null;
  const officialRows = use ? use.plays.map(readRow) : [];
  const match = use ? matchOfficial(plays, officialRows) : plays.map(() => -1);
  const canMatch = use ? plays.filter((p) => matchable(p)).length : 0;
  const matched = match.filter((m) => m >= 0).length;
  const wpSource = use && canMatch > 0 && matched / canMatch >= NFLVERSE_WP_MIN_SHARE ? "nflverse" : "espn";
  let prevWp: number | null = null;
  const rows: PlayRow[] = plays.map((play, i) => {
    const e = epas[i];
    const o = match[i]! >= 0 ? officialRows[match[i]!]! : null;
    const kind = e?.kind ?? classify(play);
    const counts = kind === "pass" || kind === "rush";
    const homeWp = wpSource === "nflverse" ? (o?.homeWp ?? null) : play.homeWp;
    const wpa = homeWp !== null && prevWp !== null ? homeWp - prevWp : null;
    if (homeWp !== null) prevWp = homeWp;
    const gain = counts || kind === "kneel" ? gainOn(play) : null;
    const officialEpa = o && o.epa !== null && kind !== "none" ? o.epa : null;
    const epa = officialEpa ?? e?.epa ?? null;
    return {
      play,
      kind,
      offense: play.start.team,
      epa,
      official: o,
      homeWp,
      counts,
      success: officialEpa !== null ? (counts ? officialEpa > 0 : null) : (e?.success ?? null),
      gain,
      explosive: (kind === "pass" && (gain ?? 0) >= EXPLOSIVE.pass) || (kind === "rush" && (gain ?? 0) >= EXPLOSIVE.rush),
      giveaways: giveaways(play, view.home, view.away),
      wpa,
      elapsed: elapsedAt(play.period, play.clock, ot),
    };
  });
  const result = view.status === "final" && view.score && rows.length ? (Math.sign(view.score.home - view.score.away) + 1) / 2 : null;
  if (result !== null) settle(rows, result);
  const wp = rows.filter((r) => r.homeWp !== null).map((r) => ({ elapsed: r.elapsed, wp: r.homeWp!, row: r }));
  const end = rows.at(-1);
  if (result !== null && wp.length && end && wp.at(-1)!.wp !== result) wp.push({ elapsed: end.elapsed, wp: result, row: end });
  const indexOf = new Map(rows.map((r, i) => [r.play.id, i]));
  const countedRows = rows.filter((r) => r.counts);
  const hasEpa = table !== null || use !== null;
  const lastPeriod = plays.at(-1)?.period ?? 1;
  return {
    rows,
    hasEpa,
    epaSource: use ? "official" : "estimated",
    wpSource,
    official: use ? { matchable: canMatch, matched, counted: countedRows.length, countedOfficial: countedRows.filter((r) => r.official?.epa != null).length } : null,
    teams: { home: summarize(view.home, rows, view, hasEpa), away: summarize(view.away, rows, view, hasEpa) },
    drives: view.drives.map((d) => driveRow(d, rows, indexOf, view.home)),
    swings: rows
      .filter((r) => r.wpa !== null && Math.abs(r.wpa) >= 0.005 && canSwing(r))
      .sort((a, b) => Math.abs(b.wpa!) - Math.abs(a.wpa!))
      .slice(0, 5),
    wp,
    result,
    length: lastPeriod <= 4 ? 3600 : 3600 + (lastPeriod - 4) * ot,
    periods: Math.max(4, lastPeriod),
    ot,
  };
}

// --- Players ---------------------------------------------------------------------------
// ESPN's play text names players as "B.Purdy"; the box score as "Brock Purdy". A player is
// credited with a play when his short name is in its text in the right place: the passer
// before "pass", "sacked" or "scrambles", the target after the passer on a pass, the
// runner first on a run. Only the offense's own players are searched, so defenders named
// in the text are never credited. Once nflverse's file is used, its own passer, rusher
// and receiver names come first (`sameName`), and the text is the fallback.

export interface PlayerEpa {
  dropbacks: number;
  dropbackEpa: number;
  targets: number;
  targetEpa: number;
  carries: number;
  carryEpa: number;
}

const withoutSuffix = (name: string) => name.replace(/\s+(Jr\.?|Sr\.?|II|III|IV|V)$/i, "").trim();
/** "Marvin Harrison Jr." -> { first: "Marvin", last: "Harrison" }. */
function nameParts(displayName: string): { first: string; last: string } | null {
  const [first, ...rest] = displayName.trim().split(/\s+/);
  return first && rest.length ? { first, last: withoutSuffix(rest.join(" ")) } : null;
}
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Where a player first appears in the league's text, or -1: "B.Robinson", or with more letters
 * where two men would be the same, "Bi.Robinson". `anyFirst` takes any letters before the dot, for a man the
 * box score calls something else ("Bam Knight" is "Z.Knight"). `before` is what must stand in front.
 */
export function findPlayer(text: string, displayName: string, { anyFirst = false, before = "" } = {}): number {
  const name = nameParts(displayName);
  if (!name) return -1;
  for (const m of text.matchAll(new RegExp(`${before}(?<![A-Za-z.])([A-Z][A-Za-z'-]*)\\.\\s?${literal(name.last)}(?![A-Za-z]|-[A-Z])`, "g"))) {
    if (anyFirst || name.first.toLowerCase().startsWith(m[1]!.toLowerCase())) return m.index;
  }
  return -1;
}

/** Strips what is not the play itself: formation notes, defenders in brackets, "X reported in as eligible." and who got hurt. */
const cleanText = (text: string) =>
  text.replace(/\([^)]*\)|\[[^\]]*\]/g, " ").replace(/[A-Z][\w.'-]* reported in as eligible\.?/g, " ").replace(/\b[A-Z]{2,3}-[A-Z][\w'-]*\.[\w.' -]*? was injured during the play\.?/g, " ");

/**
 * Whether nflverse's short name ("K.Murray", "Mi.Wilson", "A.St. Brown") is this box
 * score player ("Kyler Murray", "Michael Wilson", "Amon-Ra St. Brown"): the part before
 * the dot starts his first name, the rest is his last name, suffix aside.
 */
export function sameName(short: string, displayName: string): boolean {
  const dot = short.indexOf(".");
  const name = nameParts(displayName);
  return dot >= 1 && name !== null && name.first.toLowerCase().startsWith(short.slice(0, dot).toLowerCase()) && sameLast(short, displayName);
}
const sameLast = (short: string, displayName: string) => withoutSuffix(short.slice(short.indexOf(".") + 1)).toLowerCase() === nameParts(displayName)?.last.toLowerCase();

export function playerEpa(rows: readonly PlayRow[], groups: readonly BoxPlayerGroup[]): Map<string, PlayerEpa> {
  const out = new Map<string, PlayerEpa>();
  const get = (id: string) => {
    let p = out.get(id);
    if (!p) out.set(id, (p = { dropbacks: 0, dropbackEpa: 0, targets: 0, targetEpa: 0, carries: 0, carryEpa: 0 }));
    return p;
  };
  const roster = (team: TeamId, group: string) => groups.filter((g) => g.team === team && g.name === group).flatMap((g) => g.players);
  /** The box score player nflverse names, when exactly one fits: by first letters and last name, or when nobody does by last name alone. */
  const named = (team: TeamId, group: string, short: string | null | undefined) => {
    if (!short) return undefined;
    const all = roster(team, group);
    const fits = all.filter((p) => sameName(short, p.name));
    const found = fits.length ? fits : all.filter((p) => sameLast(short, p.name));
    return found.length === 1 ? found[0] : undefined;
  };
  /** The first of these players in the text. One the text calls by another first name counts only as the first man named at all, and when nobody fits. */
  const firstIn = (text: string, players: readonly { id: string; name: string }[], before = "") => {
    const at = (anyFirst: boolean) => players.map((p) => ({ ...p, at: findPlayer(text, p.name, { anyFirst, before }) })).filter((p) => p.at !== -1).sort((a, b) => a.at - b.at);
    const fits = at(false);
    if (fits.length) return fits[0];
    const nobody = text.search(new RegExp(`${before}(?<![A-Za-z.])[A-Z][A-Za-z'-]*\\.\\s?[A-Z]`));
    const alike = at(true).filter((p) => p.at === nobody);
    return alike.length === 1 ? alike[0] : undefined;
  };
  for (const r of rows) {
    if (!r.counts || r.epa === null || !r.offense) continue;
    const text = cleanText(r.play.text);
    // nflverse's own credit when the play has its row (a scramble's runner is the passer), else ESPN's play text.
    const o = r.official;
    if (r.kind === "pass") {
      const fromText = firstIn(text, roster(r.offense, "passing"));
      const passer = named(r.offense, "passing", o?.passer ?? o?.rusher) ?? fromText;
      if (passer) {
        const s = get(passer.id);
        s.dropbacks++;
        s.dropbackEpa += r.epa;
      }
      let target: { id: string } | undefined = o?.receiver ? named(r.offense, "receiving", o.receiver) : undefined;
      if (!target && fromText && /\bpass\b/.test(text) && !/\bsacked\b|\bscrambles\b/.test(text)) {
        // "pass short right to G.Kittle", "intended for G.Kittle INTERCEPTED by ...": nobody else in the text is the target.
        target = firstIn(text.slice(fromText.at + 1), roster(r.offense, "receiving").filter((p) => p.id !== fromText.id), "\\b(?:to|for) ");
      }
      if (target) {
        const s = get(target.id);
        s.targets++;
        s.targetEpa += r.epa;
      }
    } else {
      const runner = named(r.offense, "rushing", o?.rusher) ?? firstIn(text, roster(r.offense, "rushing"));
      if (runner) {
        const s = get(runner.id);
        s.carries++;
        s.carryEpa += r.epa;
      }
    }
  }
  return out;
}

// --- Formatting ------------------------------------------------------------------------

export const signed = (v: number, digits = 2) => {
  const size = Math.abs(v).toFixed(digits);
  return `${Number(size) === 0 ? "" : v > 0 ? "+" : "−"}${size}`;
};
export const pct = (v: number) => `${Math.round(v * 100)}%`;

/** ESPN's text, with the space it sometimes drops between sentences ("SUCCEEDS.PENALTY") put back, and without the clock older games start it with: it stands beside the text already. */
export const playText = (p: Pick<LivePlay, "text" | "type">) => (p.text || p.type).replace(/^\s*\(\d{0,2}:\d{2}\)\s*(?=\S)/, "").replace(/\.(?=[A-Z]{2})/g, ". ").replace(/\s+/g, " ").trim();
