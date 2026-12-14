import { useEffect, useState } from "react";
import { epTableSchema, type EpTable } from "../../../../shared/ep.ts";
import { modelSeasonSchema, type ModelSeason } from "../../../../shared/model.ts";
import { loadData } from "../../lib/data.ts";

// The two pipeline files Live reads besides ESPN: the EP table behind estimated EPA
// (plan 9.4) and the hub model's pregame odds (plan 8.3). Both are optional: without
// them the pages leave out EPA or the hub odds, and say nothing is wrong.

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
