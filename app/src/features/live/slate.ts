import { homeDiff, winProb, type ModelSeason } from "../../../../shared/model.ts";
import type { TeamId } from "../../../../shared/teams.ts";
import type { WeekQuery } from "../../lib/espn/source.ts";
import { notPlayed } from "../../lib/espn/game.ts";
import type { SlateGameView, SlateView } from "../../lib/espn/timeshift.ts";

// The slate's order (plan 9.1): the favorite team's game pinned first, then live,
// upcoming and final games. Pure; tested in slate.test.ts on a real scoreboard.

export interface SlateGroups {
  pinned: SlateGameView | null;
  live: SlateGameView[];
  upcoming: SlateGameView[];
  final: SlateGameView[];
  /** Cancelled and postponed games. */
  off: SlateGameView[];
}

export function groupSlate(slate: SlateView, favorite: TeamId | null): SlateGroups {
  const pinned = (favorite && slate.games.find((g) => g.home === favorite || g.away === favorite)) || null;
  const off = slate.games.filter((g) => g !== pinned && notPlayed(g.detail));
  const rest = slate.games.filter((g) => g !== pinned && !off.includes(g));
  const byKickoff = (a: SlateGameView, b: SlateGameView) => a.kickoff - b.kickoff || a.id.localeCompare(b.id);
  return {
    pinned,
    live: rest.filter((g) => g.state === "in").sort(byKickoff),
    upcoming: rest.filter((g) => g.state === "pre").sort(byKickoff),
    // Most recent first: the game that just ended is the one Dan looks for.
    final: rest.filter((g) => g.state === "post").sort((a, b) => byKickoff(b, a)),
    off: off.sort(byKickoff),
  };
}

const KICKOFF_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });

/**
 * The hub model's pregame chance for the home team (plan 8.3), or null without a model file.
 * `current.games` has the games not yet played when the model last ran, matched on the two
 * teams and a kickoff within two days. For a game since played, the same number comes from
 * the ratings as they stood that morning: the latest point on or before the game's date.
 */
export function hubHomeWin(model: ModelSeason | null, game: { home: TeamId; away: TeamId; kickoff: number; neutral?: boolean }): number | null {
  if (!model) return null;
  const match = (model.current?.games ?? []).find((m) => m.home === game.home && m.away === game.away && Math.abs(Date.parse(`${m.date}T12:00:00Z`) - game.kickoff) <= 2 * 86_400_000);
  if (match) return match.homeWinProb;
  const date = KICKOFF_DATE.format(game.kickoff);
  const points = model.points ?? [];
  const teams = points.findLast((p) => p.date <= date)?.teams;
  // After the newest point the ratings may be behind: only games the model has already counted.
  if (!teams || date >= points.at(-1)!.date) return null;
  return winProb(homeDiff(teams[game.home].rating, teams[game.away].rating, game.neutral ?? false, model.params));
}

// --- Finding past games (M2-8) ---------------------------------------------------------
// The slate shows ESPN's current week, or a week chosen by season and week, kept in the
// address as `?season=2025&week=3` (or `week=wc`, `div`, `conf`, `sb` for the playoffs),
// so a game page and its "All games" link keep the choice.

/** The first season the Live pages offer: nflverse's official EPA files start here too. */
export const FIRST_SEASON = 2020;

/** ESPN's postseason weeks; its week 4 is the Pro Bowl, left out. */
export const POSTSEASON = [
  { key: "wc", week: 1, label: "Wild Card" },
  { key: "div", week: 2, label: "Divisional" },
  { key: "conf", week: 3, label: "Conference" },
  { key: "sb", week: 5, label: "Super Bowl" },
] as const;

/** Regular-season weeks: 17 until 2020, 18 since. */
export const regularWeeks = (season: number) => (season <= 2020 ? 17 : 18);

export interface WeekOption {
  key: string;
  label: string;
  query: WeekQuery;
}

/** Every week of a season, regular season then playoffs. Pure. */
export function weekOptions(season: number): WeekOption[] {
  const regular = Array.from({ length: regularWeeks(season) }, (_, i) => ({ key: String(i + 1), label: `Week ${i + 1}`, query: { season, seasonType: 2 as const, week: i + 1 } }));
  return [...regular, ...POSTSEASON.map((p) => ({ key: p.key, label: p.label, query: { season, seasonType: 3 as const, week: p.week } }))];
}

/** The address's week key for a query, or null for one the pages do not offer. */
export function weekKey(q: { seasonType: number | null; week: number | null } | null): string | null {
  if (!q || q.week === null) return null;
  if (q.seasonType === 3) return POSTSEASON.find((p) => p.week === q.week)?.key ?? null;
  return q.seasonType === 2 || q.seasonType === null ? String(q.week) : null;
}

/** "Week 3", "Wild Card"; null when unknown. ESPN counts the preseason's weeks from the Hall of Fame game on. */
export function weekLabel(q: { seasonType: number | null; week: number | null }): string | null {
  if (q.seasonType === 1 && q.week !== null) return q.week === 1 ? "Hall of Fame Game" : `Preseason Week ${q.week - 1}`;
  if (q.seasonType === 3 && q.week === 4) return "Pro Bowl week";
  const key = weekKey(q);
  return key === null ? null : (weekOptions(2021).find((o) => o.key === key)?.label ?? null);
}

/** The week in the address, or null (ESPN's current week) when absent or not one offered. Pure. */
export function parseWeek(season: string | null, week: string | null, currentSeason: number): WeekQuery | null {
  const s = Number(season);
  if (!season || !Number.isInteger(s) || s < FIRST_SEASON || s > currentSeason || !week) return null;
  return weekOptions(s).find((o) => o.key === week)?.query ?? null;
}
