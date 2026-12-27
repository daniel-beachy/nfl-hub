import { Route, Routes } from "react-router";
import { LeadersPage } from "./LeadersPage.tsx";
import { PlayerPage } from "./PlayerPage.tsx";
import { TeamPage } from "./TeamPage.tsx";

/** Everything under #/players: the leaders, a player's page and a team's. */
export function PlayersPage() {
  return (
    <Routes>
      <Route path="team/:teamId" element={<TeamPage />} />
      <Route path=":playerId" element={<PlayerPage />} />
      <Route path="*" element={<LeadersPage />} />
    </Routes>
  );
}
