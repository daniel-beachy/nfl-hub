import { useEffect, useState } from "react";
import { epTableSchema, type EpTable } from "../../../../shared/ep.ts";
import { modelSeasonSchema, type ModelSeason } from "../../../../shared/model.ts";
import { officialGameSchema, type OfficialGame } from "../../../../shared/official.ts";
import { loadData } from "../../lib/data.ts";

// The pipeline files Live reads besides ESPN: the EP table behind estimated EPA (plan
// 9.4), the hub model's pregame odds (plan 8.3) and nflverse's official EPA for a finished
// game (plan 9.1, M2-8). All are optional: without them the pages leave out EPA or the
// hub odds, or keep the estimate, and say nothing is wrong.

const cache = new Map<string, Promise<unknown>>();

function useFile<T>(path: string | null, load: () => Promise<T | null>): T | null | undefined {
  const [value, setValue] = useState<{ path: string; data: T | null } | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    let p = cache.get(path) as Promise<T | null> | undefined;
    if (!p) cache.set(path, (p = load()));
    void p.then((data) => live && setValue({ path, data }));
    return () => {
      live = false;
    };
    // `load` is derived from `path`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);
  if (!path) return null;
  return value?.path === path ? value.data : undefined;
}

/** The EP table, null when it cannot be had, undefined while loading. */
export function useEpTable(): EpTable | null | undefined {
  return useFile("live/ep-table.json", () => loadData("live/ep-table.json", epTableSchema).then((r) => (r.state === "ok" ? r.data : null)));
}

/** The hub model's file for a season, null when absent. */
export function useHubModel(season: number | null): ModelSeason | null | undefined {
  const path = season ? `model/${season}.json` : null;
  return useFile(path, () => loadData(path!, modelSeasonSchema).then((r) => (r.state === "ok" ? r.data : null)));
}

/**
 * nflverse's official file for a finished game, null when there is none (yet), undefined
 * while loading. Pass nulls until the game is final for the viewer (plan 9.3).
 */
export function useOfficial(season: number | null, espnId: string | null): OfficialGame | null | undefined {
  const path = season && espnId && /^\d+$/.test(espnId) ? `live/official/${season}/${espnId}.json` : null;
  return useFile(path, () => loadData(path!, officialGameSchema).then((r) => (r.state === "ok" && r.data.espnId === espnId ? r.data : null)));
}
