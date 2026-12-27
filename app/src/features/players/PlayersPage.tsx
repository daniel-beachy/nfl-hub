import { Route, Routes } from "react-router";
import { Notice, PageHeader } from "../../ui/primitives.tsx";
import { PlayerPage } from "./PlayerPage.tsx";
import { TeamPage } from "./TeamPage.tsx";

/** Everything under #/players: a player's page and a team's; Leaders is next (docs/cruise-queue.md, P7). */
export function PlayersPage() {
  return (
    <Routes>
      <Route path="team/:teamId" element={<TeamPage />} />
      <Route path=":playerId" element={<PlayerPage />} />
      <Route
        path="*"
        element={
          <>
            <PageHeader title="Players" note="Quarterback, running back and receiver analytics with field charts." />
            <Notice title="Being built">Player and team pages work from a direct link. The leaders list and search are next.</Notice>
          </>
        }
      />
    </Routes>
  );
}
