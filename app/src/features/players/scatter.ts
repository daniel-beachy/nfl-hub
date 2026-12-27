import { METRIC_BY_ID, METRICS, type LeaderRow, type MetricGroup, type MetricId, type PositionGroup } from "../../../../shared/players.ts";
import { formatMetric } from "../../lib/metrics.ts";
import { averageOf } from "./leaders.ts";

// The leaders as a plot: two numbers, a dot for each qualified player, and names on those
// farthest from the average. The address holds the axes (?show=plot&x=cpoe&y=epaPerDropback).

/** Two different questions about a position, not the same one twice. */
export const DEFAULT_AXES: Record<PositionGroup, { x: MetricId; y: MetricId }> = {
  QB: { x: "cpoe", y: "epaPerDropback" },
  RB: { x: "rushSuccess", y: "explosiveRunRate" },
  WR: { x: "targetShare", y: "epaPerTarget" },
  TE: { x: "targetShare", y: "epaPerTarget" },
};

/** What an axis can show: the position's own numbers that at least two of the players have. */
export const axisMetrics = (group: PositionGroup, rows: readonly LeaderRow[]): { group: MetricGroup; ids: MetricId[] }[] =>
  (["passing", "rushing", "receiving", "usage"] as const)
    .map((g) => ({
      group: g,
      ids: METRICS.filter((m) => m.group === g && (m.positions as readonly PositionGroup[]).includes(group) && rows.filter((r) => r.positionGroup === group && r.qualified && r.metrics[m.id] !== undefined).length > 1).map((m) => m.id),
    }))
    .filter((g) => g.ids.length > 0);

/** The axes asked for; one that is missing, or that this season does not have, is the usual one. */
export function readAxes(p: URLSearchParams, group: PositionGroup, rows: readonly LeaderRow[]): { x: MetricId; y: MetricId } | null {
  const ids = axisMetrics(group, rows).flatMap((g) => g.ids);
  if (!ids.length) return null;
  const pick = (key: "x" | "y") => ids.find((id) => id === p.get(key)) ?? ids.find((id) => id === DEFAULT_AXES[group][key]) ?? ids[0]!;
  return { x: pick("x"), y: pick("y") };
}

export interface Dot { row: LeaderRow; x: number; y: number; /** The name on the plot: the last one, with an initial when two share it. */ short: string; /** How far from the average, in standard deviations of both numbers. */ far: number }

const SUFFIX = /\s+(Jr\.?|Sr\.?|I{2,3}|IV|V)$/;
const parts = (name: string) => {
  const [first = "", ...rest] = name.replace(SUFFIX, "").split(" ");
  return rest.length ? { first, last: rest.join(" ") } : { first: "", last: first };
};
export function shortNames(names: readonly string[]): string[] {
  const all = names.map(parts);
  const seen = new Map<string, number>();
  for (const { last } of all) seen.set(last, (seen.get(last) ?? 0) + 1);
  const withInitial = all.map((n) => (seen.get(n.last)! > 1 && n.first ? `${n.first[0]}. ${n.last}` : n.last));
  // Two with the same initial as well: the whole name.
  return withInitial.map((s, i) => (withInitial.filter((o) => o === s).length > 1 ? names[i]! : s));
}

const mean = (v: readonly number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const spread = (v: readonly number[]) => Math.sqrt(mean(v.map((a) => (a - mean(v)) ** 2))) || 1;

export interface Plot { dots: Dot[]; /** Qualified players without one of the two numbers. */ without: LeaderRow[]; average: { x: number; y: number } }
/** Every qualified player with both numbers, highest first, and the averages the lines stand at. */
export function plotOf(rows: readonly LeaderRow[], group: PositionGroup, axes: { x: MetricId; y: MetricId }): Plot {
  const mine = rows.filter((r) => r.positionGroup === group && r.qualified);
  const has = mine.filter((r) => r.metrics[axes.x] !== undefined && r.metrics[axes.y] !== undefined);
  const [xs, ys] = [has.map((r) => r.metrics[axes.x]!), has.map((r) => r.metrics[axes.y]!)];
  const short = shortNames(has.map((r) => r.name));
  const [mx, my, sx, sy] = has.length ? [mean(xs), mean(ys), spread(xs), spread(ys)] : [0, 0, 1, 1];
  const dots = has.map((row, i) => ({ row, x: xs[i]!, y: ys[i]!, short: short[i]!, far: Math.hypot((xs[i]! - mx) / sx, (ys[i]! - my) / sy) }));
  return {
    dots: dots.sort((a, b) => b.y - a.y || b.x - a.x || a.row.name.localeCompare(b.row.name)),
    without: mine.filter((r) => !has.includes(r)),
    // The same averages as at the foot of the table, whoever is missing from the plot.
    average: { x: averageOf(rows, group, axes.x) ?? 0, y: averageOf(rows, group, axes.y) ?? 0 },
  };
}

export interface Box { x0: number; y0: number; x1: number; y1: number }
export const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
export interface Mark { id: string; x: number; y: number; text: string; /** Highest is named first. */ rank: number }
export interface Placed { id: string; box: Box }

/**
 * Names beside their dots, the highest rank first, up to `max`. A name goes where it covers
 * no dot, no other name and nothing in `taken`; one with no such place is left out.
 */
export function placeNames(marks: readonly Mark[], o: { area: Box; radius: number; height: number; max: number; taken?: readonly Box[]; width: (text: string) => number }): Placed[] {
  const r = o.radius + 1;
  const dots = marks.map((m): Box => ({ x0: m.x - r, y0: m.y - r, x1: m.x + r, y1: m.y + r }));
  const placed: Placed[] = [];
  const h = o.height;
  const gap = o.radius + 3;
  for (const m of [...marks].sort((a, b) => b.rank - a.rank)) {
    if (placed.length >= o.max) break;
    const w = o.width(m.text);
    const near = o.radius * 0.7 + 2;
    const at = [[m.x + gap, m.y - h / 2], [m.x - gap - w, m.y - h / 2], [m.x - w / 2, m.y - gap - h], [m.x - w / 2, m.y + gap], [m.x + near, m.y - near - h], [m.x + near, m.y + near], [m.x - near - w, m.y - near - h], [m.x - near - w, m.y + near]] as const;
    const box = at
      .map(([x, y]): Box => ({ x0: x, y0: y, x1: x + w, y1: y + h }))
      .find((b) => b.x0 >= o.area.x0 && b.x1 <= o.area.x1 && b.y0 >= o.area.y0 && b.y1 <= o.area.y1 && ![...dots, ...placed.map((p) => p.box), ...(o.taken ?? [])].some((t) => overlaps(b, t)));
    if (box) placed.push({ id: m.id, box });
  }
  return placed;
}

/** Axis numbers with no more digits than the steps between them need. */
export function tickText(id: MetricId, ticks: readonly number[]): string[] {
  const { unit } = METRIC_BY_ID[id];
  return ticks.map((t) => (unit === "fraction" && ticks.every((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6) ? `${Math.round(t * 100)}%` : formatMetric(id, t)));
}
/** What the axis says after its name. */
export const goodEnd = (id: MetricId) => (METRIC_BY_ID[id].higherIsBetter === false ? " (less is better)" : "");
