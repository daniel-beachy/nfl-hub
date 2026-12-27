import { Link, useNavigate } from "react-router";
import { getTeam, TEAM_IDS } from "../../../../shared/teams.ts";
import { PlayerSearch } from "./PlayerSearch.tsx";
import { playerPath } from "./links.ts";
import type { PlayerIndex } from "../../../../shared/players.ts";
import type { Loaded } from "../../lib/data.ts";
import css from "./Players.module.css";

const TEAMS = TEAM_IDS.map(getTeam).sort((a, b) => a.name.localeCompare(b.name));

/** The row on top of every Players page: back to the leaders, find a player, go to a team. */
export function Around({ index, season, home = false }: { index: Loaded<PlayerIndex> | null; season: number | null; /** On the leaders page itself, which has the teams instead of the way back. */ home?: boolean }) {
  const navigate = useNavigate();
  return (
    <div className={css.around}>
      {!home && <Link to={`/players${season === null ? "" : `?season=${season}`}`}>Leaders</Link>}
      {/* A player opens in the season being looked at if he played in it, otherwise in his latest. */}
      <PlayerSearch label="Find a player" players={index?.state === "ok" ? index.data.players : []} loading={index === null} failed={index !== null && index.state !== "ok"} onPick={(p) => void navigate(playerPath(p.id, season !== null && p.seasons[String(season)] ? season : undefined))} />
      {home && (
        <label className={css.pick}>
          <span className="visually-hidden">Go to a team</span>
          <select value="" onChange={(e) => void navigate(`/players/team/${e.target.value}${season === null ? "" : `?season=${season}`}`)}>
            <option value="" disabled>
              Go to a team
            </option>
            {TEAMS.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}
