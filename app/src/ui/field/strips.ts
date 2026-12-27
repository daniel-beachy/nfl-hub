import { PASS_RESULTS, yardEntries, type PassResult, type PassStrip, type RunPlay, type RunStrip } from "../../../../shared/players.ts";
import { drawMark, type FieldColors, type Hit } from "./draw.ts";
import { flight, type Extent } from "./geometry.ts";
import type { PlacedPlay } from "./model.ts";

// The field seen from the sideline. Every row shares one scale: a yard is the same width and
// one play the same height, in every row and in every strip given the same `extent` and
// `peak`, so two of them, one above the other, compare honestly (strips.test.ts).

/** Runs past this are drawn at the edge with their length beside them: one 83-yard run would squeeze all the others. */
export const RUN_EXTENT: Extent = { lo: -8, hi: 40 };
export const PASS_EXTENT: Extent = { lo: -10, hi: 55 };

export const xAt = (yard: number, e: Extent, width: number) => ((yard - e.lo) / (e.hi - e.lo)) * width;
/** Where a yard is drawn: its own place, or the edge when it lies beyond. */
export const held = (yard: number, e: Extent) => Math.max(e.lo + 0.5, Math.min(e.hi - 0.5, yard));

/** The most plays at one yard in one row: the height every row and every compared strip is scaled to. */
export function peakOf(rows: readonly (readonly number[])[], e: Extent): number {
  let peak = 1;
  for (const row of rows) {
    const at = new Map<number, number>();
    for (const y of row) {
      const k = held(y, e);
      const n = (at.get(k) ?? 0) + 1;
      at.set(k, n);
      peak = Math.max(peak, n);
    }
  }
  return peak;
}

/** How far apart plays stack, so that `peak` of them fill `room` and no mark is drawn at a size of its own. */
export const stackStep = (room: number, peak: number, r: number) => Math.min(r * 2.15, (room - r * 2) / Math.max(1, peak - 1));

const font = (px: number, weight = 500) => `${weight} ${px}px system-ui, sans-serif`;
const AXIS = 20;

export interface Layout { width: number; rows: number; rowHeight: number }
export const stripHeight = (l: Pick<Layout, "rows" | "rowHeight">) => AXIS + l.rows * l.rowHeight;

/** Turf, yard lines, the axis across the top, and a line between the rows. */
function ground(g: CanvasRenderingContext2D, l: Layout, e: Extent, c: FieldColors, top: number, line = true): void {
  const height = top + l.rows * l.rowHeight;
  g.clearRect(0, 0, l.width, height);
  for (let d = Math.floor(e.lo / 10) * 10; d < e.hi; d += 10) {
    const [a, b] = [Math.max(0, xAt(d, e, l.width)), Math.min(l.width, xAt(d + 10, e, l.width))];
    g.fillStyle = c.turf[Math.abs(d / 10) % 2]!;
    g.fillRect(a, 0, b - a, height);
  }
  g.lineWidth = 1;
  if (line) {
    g.strokeStyle = c.line;
    for (let i = top ? 0 : 1; i < l.rows; i++) {
      g.beginPath();
      g.moveTo(0, top + i * l.rowHeight + 0.5);
      g.lineTo(l.width, top + i * l.rowHeight + 0.5);
      g.stroke();
    }
  }
  g.strokeStyle = c.lineStrong;
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(xAt(0, e, l.width), top);
  g.lineTo(xAt(0, e, l.width), height);
  g.stroke();
  if (!top) return;
  g.font = font(12, 600);
  g.fillStyle = c.lineStrong;
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (let d = 0; d < e.hi - 2; d += 10) g.fillText(d === 0 ? "Line" : d === 10 ? "10 yd" : String(d), Math.max(14, xAt(d, e, l.width)), AXIS / 2);
}

/** A short vertical mark for an average: solid for the player, dashed for the league. */
function average(g: CanvasRenderingContext2D, x: number, y0: number, y1: number, color: string, dashed: boolean): void {
  g.strokeStyle = color;
  g.lineWidth = 2;
  g.setLineDash(dashed ? [3, 3] : []);
  g.beginPath();
  g.moveTo(x, y0);
  g.lineTo(x, y1);
  g.stroke();
  g.setLineDash([]);
}

function rowLabel(g: CanvasRenderingContext2D, l: Layout, c: FieldColors, y: number, name: string, note: string): void {
  g.textAlign = "right";
  g.textBaseline = "middle";
  g.font = font(12);
  const w = note ? g.measureText(note).width : 0;
  g.fillStyle = c.muted;
  if (note) g.fillText(note, l.width - 8, y);
  g.font = font(13, 650);
  g.fillStyle = c.text;
  g.fillText(name, l.width - 8 - (w ? w + 8 : 0), y);
}

const mean = (v: readonly number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
export interface Row { name: string; note: string }

export interface PassScene { layout: Layout; extent: Extent; peak: number; plays: readonly PlacedPlay[]; selected: PlacedPlay | null; rows: readonly Row[]; colors: FieldColors }
/** Three rows, one per third of the field: flights above the ground, one mark a throw stacked below its exact depth. */
export function drawPasses(g: CanvasRenderingContext2D, s: PassScene): Hit<PlacedPlay>[] {
  const { layout: l, extent: e, colors: c } = s;
  ground(g, l, e, c, AXIS);
  const yard = l.width / (e.hi - e.lo);
  const r = Math.max(1.6, Math.min(3.4, yard * 0.42));
  const hits: Hit<PlacedPlay>[] = [];
  const air = l.rowHeight * 0.5;
  const ARC = { incomplete: 0.16, complete: 0.3, touchdown: 0.9, interception: 0.9 } as const;
  s.rows.forEach((row, side) => {
    const top = AXIS + side * l.rowHeight;
    const base = top + air;
    const mine = s.plays.filter((p) => p.side === side);
    // The longest flight just reaches the top of its row.
    const lift = (air - 8) / flight(0, e.hi, 0.5)[2];
    const drawn = [...mine].sort((a, b) => (a === s.selected ? 1 : b === s.selected ? -1 : PASS_RESULTS.indexOf(a.play.result) - PASS_RESULTS.indexOf(b.play.result)));
    for (const p of drawn) {
      const hot = p === s.selected;
      const [x0, x1] = [xAt(0, e, l.width), xAt(p.depth, e, l.width)];
      g.globalAlpha = hot ? 1 : ARC[p.play.result];
      g.strokeStyle = c.result[p.play.result];
      g.lineWidth = hot ? 2.6 : p.play.result === "touchdown" || p.play.result === "interception" ? 1.6 : 1;
      g.beginPath();
      g.moveTo(x0, base);
      g.quadraticCurveTo((x0 + x1) / 2, base - 2 * lift * flight(0, p.depth, 0.5)[2], x1, base);
      g.stroke();
    }
    g.globalAlpha = 1;
    g.strokeStyle = c.line;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, base);
    g.lineTo(l.width, base);
    g.stroke();
    const step = stackStep(l.rowHeight - air - 6, s.peak, r);
    stack(mine, (p) => p.depth, (p) => ["interception", "touchdown", "complete", "incomplete"].indexOf(p.play.result)).forEach(({ item: p, n }) => {
      const [x, y] = [xAt(p.depth, e, l.width), base + r + 3 + n * step];
      drawMark(g, x, y, r, p.play.result, c);
      hits.push({ x, y, play: p });
      if (p === s.selected) ring(g, x, y, r, c);
    });
    const avg = mean(mine.map((p) => p.depth));
    if (avg !== null) average(g, xAt(avg, e, l.width), base - 7, base + 1, c.text, false);
    rowLabel(g, l, c, top + 13, row.name, row.note);
  });
  return hits;
}

const ring = (g: CanvasRenderingContext2D, x: number, y: number, r: number, c: FieldColors) => {
  g.strokeStyle = c.text;
  g.lineWidth = 2;
  g.beginPath();
  g.arc(x, y, r * 2.6, 0, 7);
  g.stroke();
};
/** Each item's place in the pile at its yard, `first` lowest number nearest the ground. */
function stack<T>(items: readonly T[], yard: (t: T) => number, first: (t: T) => number): { item: T; n: number }[] {
  const at = new Map<number, number>();
  return [...items].sort((a, b) => first(a) - first(b)).map((item) => {
    const n = at.get(yard(item)) ?? 0;
    at.set(yard(item), n + 1);
    return { item, n };
  });
}

/** How a run is marked: a touchdown, a gain, or stopped at or behind the line. */
export const runResult = (r: Pick<RunPlay, "yards" | "touchdown">): PassResult => (r.touchdown ? "touchdown" : r.yards > 0 ? "complete" : "incomplete");

export interface RunScene {
  layout: Layout; extent: Extent; peak: number; plays: readonly { play: RunPlay; gap: number }[]; selected: RunPlay | null; rows: readonly Row[];
  /** The league's yards a run through each gap. */
  league: readonly (number | null)[] | null;
  colors: FieldColors;
}
/** Seven rows, one per gap, the offense's left end first: one mark a run at its exact yards. */
export function drawRuns(g: CanvasRenderingContext2D, s: RunScene): Hit<RunPlay>[] {
  const { layout: l, extent: e, colors: c } = s;
  ground(g, l, e, c, AXIS);
  const yard = l.width / (e.hi - e.lo);
  const r = Math.max(1.8, Math.min(3.4, yard * 0.4));
  const hits: Hit<RunPlay>[] = [];
  s.rows.forEach((row, gap) => {
    const base = AXIS + (gap + 1) * l.rowHeight;
    const mine = s.plays.filter((p) => p.gap === gap).map((p) => p.play);
    const step = stackStep(l.rowHeight - 6, s.peak, r);
    const beyond: Hit<RunPlay>[] = [];
    stack(mine, (p) => held(p.yards, e), (p) => (p.touchdown ? 1 : 0)).forEach(({ item: p, n }) => {
      const [x, y] = [xAt(held(p.yards, e), e, l.width), base - r - 3 - n * step];
      drawMark(g, x, y, r, runResult(p), c);
      hits.push({ x, y, play: p });
      if (p.yards > e.hi) beyond.push({ x, y, play: p });
      if (p === s.selected) ring(g, x, y, r, c);
    });
    if (beyond.length) {
      g.font = font(12, 600);
      g.fillStyle = c.text;
      g.textAlign = "right";
      g.textBaseline = "middle";
      g.fillText(beyond.map((h) => h.play.yards).sort((a, b) => a - b).join(", "), beyond[0]!.x - 7, base - r - 4);
    }
    const league = s.league?.[gap];
    if (league != null) average(g, xAt(league, e, l.width), base - l.rowHeight + 3, base - 1, c.more, true);
    const avg = mean(mine.map((p) => p.yards));
    if (avg !== null) average(g, xAt(avg, e, l.width), base - l.rowHeight + 3, base - 1, c.text, false);
    rowLabel(g, l, c, base - l.rowHeight + 13, row.name, row.note);
  });
  return hits;
}

// ---------------------------------------------------------------- the small size, for a table row

/** Plays by row and yard from a strips.json entry: [yard, count, result] for each row. */
export function smallCells(s: PassStrip | RunStrip): [yard: number, count: number, result: PassResult][][] {
  const list = (yards: readonly number[], result: PassResult) => yards.map((y): [number, number, PassResult] => [y, 1, result]);
  return s.cells.map((cell) =>
    cell.length === 4
      ? [...list(cell[3], "interception"), ...list(cell[2], "touchdown"), ...yardEntries(cell[1]).map(([y, n]): [number, number, PassResult] => [y, n, "complete"]), ...yardEntries(cell[0]).map(([y, n]): [number, number, PassResult] => [y, n, "incomplete"])]
      : [...list(cell[1], "touchdown"), ...yardEntries(cell[0]).map(([y, n]): [number, number, PassResult] => [y, n, y > 0 ? "complete" : "incomplete"])],
  );
}
/** Room under a row's line for the ticks of interceptions. */
const UNDER = 2;
/** The most plays at one yard in one row of a small strip. */
export const smallPeak = (s: PassStrip | RunStrip, e: Extent) => peakOf(smallCells(s).map((row) => row.flatMap(([y, n]) => Array.from({ length: n }, () => y))), e);

/**
 * The same rows as bars: each play adds the same height at its yard. What stands out is told by
 * place as well as color: a touchdown has a dot over the pile, an interception a tick under the line.
 */
export function drawSmall(g: CanvasRenderingContext2D, s: PassStrip | RunStrip, l: Layout, e: Extent, peak: number, c: FieldColors): void {
  ground(g, l, e, c, 0);
  const yard = l.width / (e.hi - e.lo);
  const unit = (l.rowHeight - UNDER - 2) / peak;
  smallCells(s).forEach((row, i) => {
    const base = (i + 1) * l.rowHeight;
    const pile = new Map<number, number>();
    for (const [y, n, result] of row) {
      const k = held(y, e);
      const from = pile.get(k) ?? 0;
      pile.set(k, from + n);
      g.fillStyle = c.result[result];
      g.globalAlpha = result === "incomplete" ? 0.5 : 1;
      g.fillRect(xAt(k, e, l.width) - yard * 0.4, base - UNDER - (from + n) * unit, Math.max(1, yard * 0.8), Math.max(1, n * unit));
    }
    g.globalAlpha = 1;
    const dot = l.rowHeight > 12 ? 1.5 : 1.1;
    for (const [y, , result] of row) {
      const [k, x] = [held(y, e), xAt(held(y, e), e, l.width)];
      g.fillStyle = c.result[result];
      if (result === "interception") g.fillRect(x - Math.max(1.5, yard * 0.6), base - UNDER, Math.max(3, yard * 1.2), UNDER);
      if (result === "touchdown") {
        g.beginPath();
        g.arc(x, Math.max(base - l.rowHeight + dot, base - UNDER - pile.get(k)! * unit - dot - 1), dot, 0, 7);
        g.fill();
      }
    }
  });
}

/** Average yards and count of each row: what a small strip says in words. */
export const smallRows = (s: PassStrip | RunStrip) => smallCells(s).map((row) => {
  const n = row.reduce((t, [, k]) => t + k, 0);
  return { n, average: n ? row.reduce((t, [y, k]) => t + y * k, 0) / n : null };
});
