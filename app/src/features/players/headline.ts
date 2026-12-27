import { METRICS, type MetricId, type MetricValues, type PlayerSeasonType, type PositionGroup } from "../../../../shared/players.ts";

// Which numbers a player's page leads with, by position, and the full list under them.

export const HEADLINE: Record<PositionGroup, readonly MetricId[]> = {
  QB: ["epaPerDropback", "dropbackSuccess", "cpoe", "anyPerAttempt", "passYards", "passTd", "interceptions", "sackRate"],
  RB: ["rushYards", "yardsPerCarry", "epaPerCarry", "rushSuccess", "explosiveRunRate", "ryoePerCarry", "rushTd", "recYards"],
  WR: ["recYards", "epaPerTarget", "targetShare", "yardsPerTarget", "catchRate", "separation", "yacPerReception", "recTd"],
  TE: ["recYards", "epaPerTarget", "targetShare", "yardsPerTarget", "catchRate", "separation", "yacPerReception", "recTd"],
};

export interface Figure { id: MetricId; value: number; /** 0 to 100, 100 best; null when there is none to give. */ percentile: number | null }
const figure = (s: PlayerSeasonType, id: MetricId): Figure[] => {
  const value = s.metrics[id];
  return value === undefined ? [] : [{ id, value, percentile: s.percentiles?.[id] ?? null }];
};

/** The headline numbers he has. One that is missing is left out, never shown empty. */
export const headline = (group: PositionGroup, s: PlayerSeasonType): Figure[] => HEADLINE[group].flatMap((id) => figure(s, id));

/** The numbers two players are first compared on: what either position leads with, if both have it. */
export function sharedHeadline(a: { group: PositionGroup; season: PlayerSeasonType }, b: { group: PositionGroup; season: PlayerSeasonType }): MetricId[] {
  return [...new Set([...HEADLINE[a.group], ...HEADLINE[b.group]])].filter((id) => a.season.metrics[id] !== undefined && b.season.metrics[id] !== undefined);
}

export const GROUP_LABELS = { usage: "Playing time", passing: "Passing", rushing: "Rushing", receiving: "Receiving" } as const;
const GROUP_ORDER: Record<PositionGroup, readonly (keyof typeof GROUP_LABELS)[]> = {
  QB: ["passing", "rushing", "receiving", "usage"], RB: ["rushing", "receiving", "passing", "usage"],
  WR: ["receiving", "rushing", "passing", "usage"], TE: ["receiving", "rushing", "passing", "usage"],
};
/** Every number he has, his position's own group first. */
export function everything(group: PositionGroup, s: PlayerSeasonType): { label: string; figures: Figure[] }[] {
  return GROUP_ORDER[group]
    .map((g) => ({ label: GROUP_LABELS[g], figures: METRICS.filter((m) => m.group === g).flatMap((m) => figure(s, m.id)) }))
    .filter((g) => g.figures.length > 0);
}

export type FieldKind = "throws" | "targets" | "runs";
/** What his field can show, his position's own kind first. */
export function kindsOf(group: PositionGroup, m: MetricValues): FieldKind[] {
  const has: Record<FieldKind, boolean> = { throws: (m.attempts ?? 0) > 0, targets: (m.targets ?? 0) > 0, runs: (m.carries ?? 0) > 0 };
  const order: FieldKind[] = group === "QB" ? ["throws", "runs", "targets"] : group === "RB" ? ["runs", "targets", "throws"] : ["targets", "runs", "throws"];
  return order.filter((k) => has[k]);
}
