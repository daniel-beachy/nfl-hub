import { classify, estimateEpa, type PlayEpa, type PlayKind } from "../../../../shared/epa.ts";
import type { EpTable } from "../../../../shared/ep.ts";
import type { TeamId } from "../../../../shared/teams.ts";
import type { BoxPlayerGroup, LivePlay } from "../../lib/espn/game.ts";
import type { DriveView, GameView } from "../../lib/espn/timeshift.ts";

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
  /** Estimated EPA (null without an EP table, or for plays with no EPA). */
  epa: number | null;
  /** A pass or a rush: the plays efficiency is measured on. */
  counts: boolean;
  success: boolean | null;
  explosive: boolean;
  /** Change in the home team's win probability on this play, 0 to 1 scale. */
  wpa: number | null;
  /** Seconds of game time elapsed at the snap. */
  elapsed: number;
}

export interface TeamSummary {
  team: TeamId;
  plays: number;
  yards: number;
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
  /** Yards from the offense's own goal line, 0 to 100, where the drive started and the furthest line it reached. */
  from: number | null;
  to: number | null;
  /** Snaps by the offense (passes, rushes, kicks, penalties). */
  snaps: number;
}

export interface Analysis {
  rows: PlayRow[];
  /** Whether EPA was estimated (an EP table was available). */
  hasEpa: boolean;
  teams: { home: TeamSummary; away: TeamSummary };
  drives: DriveRow[];
  /** The plays that moved win probability most, biggest first. */
  swings: PlayRow[];
  /** Home win probability after each play that has one, by elapsed game time. */
  wp: { elapsed: number; wp: number; row: PlayRow }[];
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

const isTouchdown = (p: LivePlay, prev: LivePlay | undefined, offenseIsHome: boolean) => {
  const pts = offenseIsHome ? p.homeScore - (prev?.homeScore ?? 0) : p.awayScore - (prev?.awayScore ?? 0);
  return pts >= 6;
};

/**
 * A giveaway: ESPN's own flag, or a pass or run that ends with the other team holding the
 * ball without a score, short of fourth down (ESPN does not flag a fumble lost on a lateral).
 */
function isTurnover(r: PlayRow, prev: LivePlay | undefined): boolean {
  if (r.play.turnover) return true;
  if (!r.counts || !r.offense || !r.play.end.team || r.play.end.team === r.offense || r.play.start.down === 4) return false;
  const scored = r.play.homeScore !== (prev?.homeScore ?? 0) || r.play.awayScore !== (prev?.awayScore ?? 0);
  return !scored;
}

function summarize(team: TeamId, rows: readonly PlayRow[], home: TeamId, hasEpa: boolean): TeamSummary {
  const own = rows.filter((r) => r.counts && r.offense === team);
  const withEpa = own.filter((r) => r.epa !== null);
  const total = (rs: readonly PlayRow[]) => rs.reduce((s, r) => s + r.epa!, 0);
  const per = (rs: readonly PlayRow[]) => (hasEpa && rs.length ? total(rs) / rs.length : null);
  const passes = withEpa.filter((r) => r.kind === "pass");
  const rushes = withEpa.filter((r) => r.kind === "rush");
  const yards = own.reduce((s, r) => s + (r.play.yards ?? 0), 0);
  const third = { att: 0, conv: 0 };
  rows.forEach((r, i) => {
    if (!r.counts || r.offense !== team || r.play.start.down !== 3) return;
    third.att++;
    const prev = rows[i - 1]?.play;
    if (isTouchdown(r.play, prev, team === home) || (r.play.end.team === team && r.play.end.down === 1)) third.conv++;
  });
  return {
    team,
    plays: own.length,
    yards,
    yardsPerPlay: own.length ? yards / own.length : null,
    epa: hasEpa ? total(withEpa) : null,
    epaPerPlay: per(withEpa),
    successRate: hasEpa && withEpa.length ? withEpa.filter((r) => r.success).length / withEpa.length : null,
    dropbacks: own.filter((r) => r.kind === "pass").length,
    passEpa: per(passes),
    carries: own.filter((r) => r.kind === "rush").length,
    rushEpa: per(rushes),
    thirdDowns: third,
    explosive: own.filter((r) => r.explosive).length,
    turnovers: rows.filter((r, i) => r.offense === team && isTurnover(r, rows[i - 1]?.play)).length,
  };
}

function driveRow(drive: DriveView, home: TeamId): DriveRow {
  const team = drive.team;
  const snaps = drive.plays.filter((p) => p.start.team === team && classify(p) !== "none");
  const first = snaps[0];
  const last = snaps.at(-1);
  const spot = (y: number | null) => (y !== null && y >= 0 && y <= 100 ? 100 - y : null);
  let to: number | null = null;
  if (last && team) {
    const i = drive.plays.indexOf(last);
    if (isTouchdown(last, drive.plays[i - 1], team === home) && last.end.yardsToEndzone === 0) to = 100;
    else if (last.end.team === team && last.end.yardsToEndzone !== null && last.end.yardsToEndzone > 0) to = spot(last.end.yardsToEndzone);
    else to = spot(last.start.yardsToEndzone);
  }
  return { drive, from: spot(first?.start.yardsToEndzone ?? null), to, snaps: snaps.length };
}

export function analyze(view: GameView, table: EpTable | null): Analysis {
  const plays = view.plays;
  const epas: (PlayEpa | null)[] = table ? estimateEpa(plays, view.home, table) : plays.map(() => null);
  const ot = overtimeLength(plays);
  let prevWp: number | null = null;
  const rows: PlayRow[] = plays.map((play, i) => {
    const e = epas[i];
    const kind = e?.kind ?? classify(play);
    const counts = kind === "pass" || kind === "rush";
    const wpa = play.homeWp !== null && prevWp !== null ? play.homeWp - prevWp : null;
    if (play.homeWp !== null) prevWp = play.homeWp;
    const yards = play.yards ?? 0;
    return {
      play,
      kind,
      offense: play.start.team,
      epa: e?.epa ?? null,
      counts,
      success: e?.success ?? null,
      explosive: (kind === "pass" && yards >= EXPLOSIVE.pass) || (kind === "rush" && yards >= EXPLOSIVE.rush),
      wpa,
      elapsed: elapsedAt(play.period, play.clock, ot),
    };
  });
  const hasEpa = table !== null;
  const lastPeriod = plays.at(-1)?.period ?? 1;
  return {
    rows,
    hasEpa,
    teams: { home: summarize(view.home, rows, view.home, hasEpa), away: summarize(view.away, rows, view.home, hasEpa) },
    drives: view.drives.map((d) => driveRow(d, view.home)),
    swings: rows
      .filter((r) => r.wpa !== null && Math.abs(r.wpa) >= 0.005)
      .sort((a, b) => Math.abs(b.wpa!) - Math.abs(a.wpa!))
      .slice(0, 5),
    wp: rows.filter((r) => r.play.homeWp !== null).map((r) => ({ elapsed: r.elapsed, wp: r.play.homeWp!, row: r })),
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
// in the text are never credited.

export interface PlayerEpa {
  dropbacks: number;
  dropbackEpa: number;
  targets: number;
  targetEpa: number;
  carries: number;
  carryEpa: number;
}

/** "Brock Purdy" -> ["B.Purdy"]; "Marvin Harrison Jr." -> ["M.Harrison Jr.", "M.Harrison"]. */
export function shortNames(displayName: string): string[] {
  const parts = displayName.trim().split(/\s+/);
  if (parts.length < 2) return [displayName];
  const full = `${parts[0]![0]}.${parts.slice(1).join(" ")}`;
  const bare = full.replace(/\s+(Jr\.?|Sr\.?|II|III|IV|V)$/, "");
  return bare === full ? [full] : [full, bare];
}

/** Where a player's name first appears in `text` as a whole name, or -1. */
function find(text: string, names: readonly string[]): number {
  for (const name of names) {
    let at = text.indexOf(name);
    while (at !== -1) {
      const before = at === 0 ? " " : text[at - 1]!;
      const after = text[at + name.length] ?? " ";
      if (!/[A-Za-z.]/.test(before) && !/[A-Za-z]/.test(after)) return at;
      at = text.indexOf(name, at + 1);
    }
  }
  return -1;
}

/** Strips what is not the play itself: formation notes and "X reported in as eligible." */
const cleanText = (text: string) => text.replace(/\([^)]*\)/g, " ").replace(/[A-Z][\w.'-]* reported in as eligible\.?/g, " ");

export function playerEpa(rows: readonly PlayRow[], groups: readonly BoxPlayerGroup[]): Map<string, PlayerEpa> {
  const out = new Map<string, PlayerEpa>();
  const get = (id: string) => {
    let p = out.get(id);
    if (!p) out.set(id, (p = { dropbacks: 0, dropbackEpa: 0, targets: 0, targetEpa: 0, carries: 0, carryEpa: 0 }));
    return p;
  };
  const roster = (team: TeamId, group: string) => groups.filter((g) => g.team === team && g.name === group).flatMap((g) => g.players.map((pl) => ({ id: pl.id, names: shortNames(pl.name) })));
  for (const r of rows) {
    if (!r.counts || r.epa === null || !r.offense) continue;
    const text = cleanText(r.play.text);
    if (r.kind === "pass") {
      const passers = roster(r.offense, "passing")
        .map((p) => ({ ...p, at: find(text, p.names) }))
        .filter((p) => p.at !== -1)
        .sort((a, b) => a.at - b.at);
      const passer = passers[0];
      if (passer) {
        const s = get(passer.id);
        s.dropbacks++;
        s.dropbackEpa += r.epa;
      }
      if (passer && /\bpass\b/.test(text) && !/\bsacked\b|\bscrambles\b/.test(text)) {
        const after = text.slice(passer.at + 1);
        const target = roster(r.offense, "receiving")
          .filter((p) => p.id !== passer.id)
          .map((p) => ({ ...p, at: find(after, p.names) }))
          .filter((p) => p.at !== -1)
          .sort((a, b) => a.at - b.at)[0];
        if (target) {
          const s = get(target.id);
          s.targets++;
          s.targetEpa += r.epa;
        }
      }
    } else {
      const runner = roster(r.offense, "rushing")
        .map((p) => ({ ...p, at: find(text, p.names) }))
        .filter((p) => p.at !== -1)
        .sort((a, b) => a.at - b.at)[0];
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

export const signed = (v: number, digits = 2) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}`;
export const pct = (v: number) => `${Math.round(v * 100)}%`;

/** ESPN's text, with the space it sometimes drops between sentences ("SUCCEEDS.PENALTY") put back. */
export const playText = (p: Pick<LivePlay, "text" | "type">) => (p.text || p.type).replace(/\.(?=[A-Z]{2})/g, ". ").replace(/\s+/g, " ").trim();
