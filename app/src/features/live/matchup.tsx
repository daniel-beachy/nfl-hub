import { createContext, useContext, type ReactNode } from "react";
import type { TeamId } from "../../../../shared/teams.ts";
import { matchupColors, useTeamColors } from "../../ui/theme.ts";

// The colors of one game (L4 of docs/cruise-queue.md). Everything about a game is drawn
// inside a `Matchup`, so its two teams have the same two colors in every part of it, and
// those two can always be told apart (`matchupColors`).

const Teams = createContext<{ away: TeamId; home: TeamId } | null>(null);

export function Matchup({ away, home, children }: { away: TeamId; home: TeamId; children: ReactNode }) {
  return <Teams value={{ away, home }}>{children}</Teams>;
}

/** Like `useTeamColors`, for the two teams of the game around it. */
export function useGameColors(): { colorOf: (id: TeamId) => string } {
  const { theme, colorOf } = useTeamColors();
  const teams = useContext(Teams);
  if (!teams) return { colorOf };
  const pair = matchupColors(teams.away, teams.home, theme);
  return { colorOf: (id) => (id === teams.away ? pair.away : id === teams.home ? pair.home : colorOf(id)) };
}
