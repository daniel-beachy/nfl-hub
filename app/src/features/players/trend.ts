import { METRIC_BY_ID, METRICS, type MetricId, type MetricValues, type PlayerSeason, type PlayerSeasonType, type PositionGroup, type SeasonType, type WeeklyLine } from "../../../../shared/players.ts";

// Week by week: which numbers can be followed, which weeks the chart has, and the season's
// own figure each week is held against.

export const TREND_DEFAULT: Record<PositionGroup, MetricId> = { QB: "epaPerDropback", RB: "rushYards", WR: "recYards", TE: "recYards" };

/** Metrics that add up over a season: their season figure is an average a game. The rest are rates, whose season figure is the rate over every play. */
const TOTALS = new Set<MetricId>([
  "offenseSnaps", "epaTotal", "dropbacks", "attempts", "completions", "passYards", "passTd", "interceptions", "sacks", "passEpa",
  "carries", "rushYards", "rushTd", "designedRuns", "rushEpa", "targets", "receptions", "recYards", "recTd", "airYards", "recEpa",
]);
export const isTotal = (id: MetricId) => TOTALS.has(id);

/** One player's part in the chart. */
export interface TrendSide { id: string; name: string; weeks: readonly WeeklyLine[]; season: MetricValues }
export const trendSide = (p: Pick<PlayerSeason, "id" | "name" | "weeks">, part: PlayerSeasonType, type: SeasonType): TrendSide => ({ id: p.id, name: p.name, weeks: p.weeks.filter((w) => w.seasonType === type), season: part.metrics });

/** The numbers every side has in at least one week, in the catalog's order. */
export const trendMetrics = (sides: readonly TrendSide[]): MetricId[] =>
  METRICS.filter((m) => METRIC_BY_ID[m.id].weekly && sides.every((s) => s.weeks.some((w) => w.metrics[m.id] !== undefined))).map((m) => m.id);

/** Every week from the first to the last any side has a line for; the regular season always starts at week 1. */
export function trendWeeks(sides: readonly TrendSide[], type: SeasonType): number[] {
  const played = sides.flatMap((s) => s.weeks.map((w) => w.week));
  if (!played.length) return [];
  const from = type === "reg" ? 1 : Math.min(...played);
  return Array.from({ length: Math.max(...played) - from + 1 }, (_, i) => from + i);
}

/** What a week is held against: the average a game for a total, the season's rate for a rate. Null when it cannot be worked out. */
export function usual(id: MetricId, season: MetricValues): number | null {
  const v = season[id];
  if (v === undefined) return null;
  if (!isTotal(id)) return v;
  return season.games ? v / season.games : null;
}

/** A week's number. In a game he played, a total he has no line for is none at all: he had 0 yards. A rate over nothing stays unknown. */
export const weekValue = (id: MetricId, week: WeeklyLine | undefined): number | undefined =>
  week === undefined ? undefined : (week.metrics[id] ?? (isTotal(id) && id !== "offenseSnaps" ? 0 : undefined));

/** Digits for an average a game: "24.6 targets", though a week only has whole ones. */
export const usualDigits = (id: MetricId) => Math.max(1, METRIC_BY_ID[id].decimals);
