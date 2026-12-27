import { useMemo } from "react";
import { playerIndexSchema, type SeasonType } from "../../../../shared/players.ts";
import { useData } from "../../lib/useData.ts";
import { plain, withoutSuffix, type IndexPlayer } from "./search.ts";

// From a name anywhere in the app to that player's page. A name with no page (a defender, a
// kicker, someone without a play that season) gives null, and is then shown as plain text.

export const playerPath = (id: string, season?: number, type?: SeasonType) => {
  const query = [season === undefined ? "" : `season=${season}`, type === "post" ? "type=post" : ""].filter(Boolean).join("&");
  return `/players/${id}${query && `?${query}`}`;
};

export interface PlayerLinks {
  /** By nflverse id. */
  byId: (id: string) => string | null;
  byEspn: (espnId: string) => string | null;
  /** By name, for lists without ids: only when exactly one player of that season fits, and he was on the team if one is given. */
  byName: (name: string, team: string | null) => string | null;
}
export function playerLinks(players: readonly IndexPlayer[], season: number, type?: SeasonType): PlayerLinks {
  const there = players.filter((p) => p.seasons[String(season)] !== undefined);
  const ids = new Set(there.map((p) => p.id));
  const espn = new Map(there.flatMap((p) => (p.espnId ? [[p.espnId, p.id] as const] : [])));
  const names = new Map<string, IndexPlayer[]>();
  const nameKey = (name: string) => plain(withoutSuffix(name));
  for (const p of there) names.set(nameKey(p.name), [...(names.get(nameKey(p.name)) ?? []), p]);
  const path = (id: string | undefined) => (id === undefined ? null : playerPath(id, season, type));
  return {
    byId: (id) => path(ids.has(id) ? id : undefined),
    byEspn: (id) => path(espn.get(id)),
    byName: (name, team) => {
      const fits = (names.get(nameKey(name)) ?? []).filter((p) => team === null || (p.seasons[String(season)] as readonly string[]).includes(team));
      return path(fits.length === 1 ? fits[0]!.id : undefined);
    },
  };
}

const NONE: PlayerLinks = { byId: () => null, byEspn: () => null, byName: () => null };
/** Links for one season's names. Until the list of players is here, or without it, names are plain text. */
export function usePlayerLinks(season: number | null, type?: SeasonType): PlayerLinks {
  const index = useData(season === null ? null : "players/index.json", playerIndexSchema);
  return useMemo(() => (index?.state === "ok" && season !== null ? playerLinks(index.data.players, season, type) : NONE), [index, season, type]);
}
