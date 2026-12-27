import { METRIC_BY_ID, METRICS, POSITION_GROUPS, type LeaderRow, type LeaderTable, type MetricGroup, type MetricId, type PositionGroup } from "../../../../shared/players.ts";
import { formatMetric } from "../../lib/metrics.ts";
import { GROUP_LABELS, HEADLINE } from "./headline.ts";

// The leaders table: which columns, in which order the players stand, and what the address
// (?pos=RB&cols=rushing&sort=stuffRate&dir=desc&who=all) says about both.

export const COLUMN_SETS = ["main", "passing", "rushing", "receiving", "usage"] as const satisfies readonly ("main" | MetricGroup)[];
export type ColumnSet = (typeof COLUMN_SETS)[number];
export const SET_LABELS: Record<ColumnSet, string> = { main: "Main numbers", ...GROUP_LABELS };

/** How much he played comes first, so a rate is never read without it. */
const MAIN: Record<PositionGroup, readonly MetricId[]> = {
  QB: ["dropbacks", ...HEADLINE.QB],
  RB: ["carries", ...HEADLINE.RB],
  WR: ["targets", ...HEADLINE.WR],
  TE: ["targets", ...HEADLINE.TE],
};

export type Direction = "asc" | "desc";
/** Best first; for a number that is neither good nor bad, highest first. */
export const bestFirst = (id: MetricId): Direction => (METRIC_BY_ID[id].higherIsBetter === false ? "asc" : "desc");

/** The columns of a set, without those nobody at the position has a number for. */
export function columnsOf(set: ColumnSet, group: PositionGroup, rows: readonly LeaderRow[]): MetricId[] {
  const ids: readonly MetricId[] = set === "main" ? MAIN[group] : METRICS.filter((m) => m.group === set && (m.positions as readonly PositionGroup[]).includes(group)).map((m) => m.id);
  return ids.filter((id) => rows.some((r) => r.positionGroup === group && r.metrics[id] !== undefined));
}
/** The sets worth a choice: one lone column is not (a receiver's only rushing number here is fumbles). */
export const setsOf = (group: PositionGroup, rows: readonly LeaderRow[]): ColumnSet[] => COLUMN_SETS.filter((s) => s === "main" || columnsOf(s, group, rows).length > 1);

export interface Choice { group: PositionGroup; set: ColumnSet; sort: MetricId; dir: Direction; everyone: boolean; columns: MetricId[] }
/** What the address asks for; anything it does not say, or says wrongly, is the default. */
export function readChoice(p: URLSearchParams, rows: readonly LeaderRow[]): Choice {
  const group = POSITION_GROUPS.find((g) => g === p.get("pos")) ?? "QB";
  const set = setsOf(group, rows).find((s) => s === p.get("cols")) ?? "main";
  const columns = columnsOf(set, group, rows);
  const lead = HEADLINE[group][0]!;
  const asked = columns.find((id) => id === p.get("sort"));
  const sort = asked ?? (columns.includes(lead) ? lead : (columns[0] ?? lead));
  const dir = p.get("dir");
  return { group, set, columns, sort, dir: asked && (dir === "asc" || dir === "desc") ? dir : bestFirst(sort), everyone: p.get("who") === "all" };
}

/** Pressing a column sorts by it, best first; pressing it again turns the order round. */
export function sortBy(p: URLSearchParams, now: Pick<Choice, "sort" | "dir">, id: MetricId): void {
  const dir = now.sort !== id ? bestFirst(id) : now.dir === "asc" ? "desc" : "asc";
  p.set("sort", id);
  if (dir === bestFirst(id)) p.delete("dir");
  else p.set("dir", dir);
}

export interface Ranked { row: LeaderRow; /** Null for a player without this number; equal numbers share a place. */ place: number | null }
/** Players in order. Those without the number are last either way round, by name. */
export function ranked(rows: readonly LeaderRow[], c: Pick<Choice, "group" | "sort" | "dir" | "everyone">): Ranked[] {
  const mine = rows.filter((r) => r.positionGroup === c.group && (c.everyone || r.qualified));
  const sign = c.dir === "asc" ? 1 : -1;
  const sorted = [...mine].sort((a, b) => {
    const [x, y] = [a.metrics[c.sort], b.metrics[c.sort]];
    if (x !== undefined && y !== undefined && x !== y) return sign * (x - y);
    return Number(x === undefined) - Number(y === undefined) || a.name.localeCompare(b.name);
  });
  let place = 0;
  return sorted.map((row, i) => {
    const v = row.metrics[c.sort];
    if (v === undefined) return { row, place: null };
    if (i === 0 || sorted[i - 1]!.metrics[c.sort] !== v) place = i + 1;
    return { row, place };
  });
}

/** The bar in words, for example "at least 89 dropbacks so far (100 over a full season)". */
export function barText(t: Pick<LeaderTable, "qualify" | "qualifyScale">, group: PositionGroup, type: "reg" | "post", metric: string, full: number): string {
  const bar = Math.ceil(t.qualify[group]);
  const least = `at least ${bar} ${metric}`;
  return type === "post" ? `${least} in the playoffs` : t.qualifyScale < 1 ? `${least} so far (${full} over a full season)` : least;
}

/**
 * The mean over the qualified players who have the number. Worked out here: the averages in
 * leaders.json are rounded like the metric itself, which makes 15.3 touchdowns 15.
 */
export function averageOf(rows: readonly LeaderRow[], group: PositionGroup, id: MetricId): number | null {
  const v = rows.flatMap((r) => (r.positionGroup === group && r.qualified ? (r.metrics[id] ?? []) : []));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}
/** An average of whole numbers keeps one decimal while they are small: 0.8 fumbles, not 1. */
export function formatAverage(id: MetricId, v: number): string {
  if (METRIC_BY_ID[id].decimals > 0) return formatMetric(id, v);
  return Math.abs(v) < 100 ? v.toFixed(1).replace("-", "−") : formatMetric(id, Math.round(v));
}
