import { Route, Routes } from "react-router";
import { Notice, PageHeader } from "../../ui/primitives.tsx";
import { PlayerPage } from "./PlayerPage.tsx";

/** Everything under #/players: one player's page so far; Leaders and teams are next (docs/cruise-queue.md, P6 and P7). */
export function PlayersPage() {
  return (
    <Routes>
      <Route path=":playerId" element={<PlayerPage />} />
      <Route
        path="*"
        element={
          <>
            <PageHeader title="Players" note="Quarterback, running back and receiver analytics with field charts." />
            <Notice title="Being built">Player pages work from a direct link. The leaders list and search are next.</Notice>
          </>
        }
      />
    </Routes>
  );
}
