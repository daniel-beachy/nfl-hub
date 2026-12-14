import type { ModelSeason } from "../../../../shared/model.ts";
import type { TeamId } from "../../../../shared/teams.ts";
import type { SlateGameView, SlateView } from "../../lib/espn/timeshift.ts";

// The slate's order (plan 9.1): the favorite team's game pinned first, then live,
// upcoming and final games. Pure; tested in slate.test.ts on a real scoreboard.

export interface SlateGroups {
  pinned: SlateGameView | null;
  live: SlateGameView[];
  upcoming: SlateGameView[];
  final: SlateGameView[];
}

export function groupSlate(slate: SlateView, favorite: TeamId | null): SlateGroups {
  const pinned = (favorite && slate.games.find((g) => g.home === favorite || g.away === favorite)) || null;
  const rest = slate.games.filter((g) => g !== pinned);
  const byKickoff = (a: SlateGameView, b: SlateGameView) => a.kickoff - b.kickoff || a.id.localeCompare(b.id);
  return {
    pinned,
    live: rest.filter((g) => g.state === "in").sort(byKickoff),
    upcoming: rest.filter((g) => g.state === "pre").sort(byKickoff),
    // Most recent first: the game that just ended is the one Dan looks for.
    final: rest.filter((g) => g.state === "post").sort((a, b) => byKickoff(b, a)),
  };
}

/**
 * The hub model's pregame chance for the home team (plan 8.3), or null when the model has
 * no forecast for this game: it forecasts only games not yet final when it last ran.
 * Matched on the two teams and a kickoff within two days of the model's game date.
 */
export function hubHomeWin(model: ModelSeason | null, game: { home: TeamId; away: TeamId; kickoff: number }): number | null {
  const games = model?.current?.games ?? [];
  const match = games.find((m) => m.home === game.home && m.away === game.away && Math.abs(Date.parse(`${m.date}T12:00:00Z`) - game.kickoff) <= 2 * 86_400_000);
  return match?.homeWinProb ?? null;
}
