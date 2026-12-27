import type { PassResult } from "../../../../shared/players.ts";
import { flight, HALF, projection, rise, rowX, scatterX, THIRD, thirdStart, type Camera, type Extent, type Size } from "./geometry.ts";
import { FEW, RESULT_ORDER, signed, zoneDifference, type LeagueMode, type PlacedPlay, type ZoneNumbers } from "./model.ts";

// Draws the field on a canvas: one drawing, seen from wherever the camera is. A season's
// 600 throws with their arcs are redrawn on every frame of a turn, which SVG cannot keep up with.

/** The tokens the canvas needs, read once per theme (tokens.css). */
export interface FieldColors {
  turf: [string, string]; line: string; lineStrong: string; surface: string; text: string; muted: string; more: string; less: string;
  result: Record<PassResult, string>;
}
export function readColors(el: Element): FieldColors {
  const css = getComputedStyle(el);
  const v = (name: string) => css.getPropertyValue(`--${name}`).trim();
  return {
    turf: [v("field-1"), v("field-2")], line: v("field-line"), lineStrong: v("field-line-strong"), surface: v("surface"), text: v("text"), muted: v("text-muted"),
    more: v("field-more"), less: v("field-less"),
    result: { complete: v("play-complete"), touchdown: v("play-touchdown"), interception: v("play-interception"), incomplete: v("play-incomplete") },
  };
}

/** How a play ended, by shape as well as color. Also used by the legend (Mark in Field.tsx draws the same shapes). */
export function drawMark(g: CanvasRenderingContext2D, x: number, y: number, r: number, result: PassResult, c: FieldColors): void {
  g.strokeStyle = g.fillStyle = c.result[result];
  g.beginPath();
  if (result === "incomplete") {
    g.lineWidth = Math.max(1, r * 0.4);
    g.arc(x, y, r * 0.85, 0, 7);
    g.stroke();
  } else if (result === "complete") {
    g.arc(x, y, r, 0, 7);
    g.fill();
  } else if (result === "touchdown") {
    const q = r * 1.7;
    g.moveTo(x, y - q);
    g.lineTo(x + q, y);
    g.lineTo(x, y + q);
    g.lineTo(x - q, y);
    g.closePath();
    g.lineWidth = 1.5;
    g.strokeStyle = c.turf[0];
    g.stroke();
    g.fill();
  } else {
    const q = r * 1.3;
    g.moveTo(x - q, y - q);
    g.lineTo(x + q, y + q);
    g.moveTo(x + q, y - q);
    g.lineTo(x - q, y + q);
    // A turf-colored edge first, so a cross stands clear of the dots around it.
    g.lineWidth = Math.max(4, r * 1.6);
    g.strokeStyle = c.turf[0];
    g.stroke();
    g.lineWidth = Math.max(1.8, r * 0.75);
    g.strokeStyle = c.result[result];
    g.stroke();
  }
}

export interface Scene {
  size: Size;
  extent: Extent;
  camera: Camera;
  /** The tilted view's own pitch: how far the camera is from it says how tidy the rows are. */
  tilted: number;
  plays: readonly PlacedPlay[];
  /** Each play's number among all throws to its side, before any filter, so it never moves. */
  order: ReadonlyMap<PlacedPlay, number>;
  /** When set, only these keep their full strength. */
  focus: ((p: PlacedPlay) => boolean) | null;
  selected: PlacedPlay | null;
  zones: readonly ZoneNumbers[];
  league: LeagueMode;
  colors: FieldColors;
}
export interface Hit<T> { x: number; y: number; play: T }

const SIDE_LABELS = ["Left", "Middle", "Right"] as const;
const font = (px: number, weight = 500) => `${weight} ${px}px system-ui, sans-serif`;
const pct = (v: number) => `${Math.round(v * 100)}%`;

export function drawField(g: CanvasRenderingContext2D, s: Scene): Hit<PlacedPlay>[] {
  const { size: { width: W, height: H }, extent: { lo, hi }, colors: c } = s;
  const { at, scaleAt } = projection(s.extent, s.camera, s.size);
  const above = rise(s.camera, s.tilted);
  const comparing = s.league !== "off";
  const small = W < 480;

  const polygon = (pts: readonly (readonly [number, number])[], fill: string) => {
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(...at(x, y)) : g.moveTo(...at(x, y))));
    g.closePath();
    g.fillStyle = fill;
    g.fill();
  };
  const line = (a: readonly [number, number], b: readonly [number, number], color: string, width: number) => {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.moveTo(...at(...a));
    g.lineTo(...at(...b));
    g.stroke();
  };
  const text = (t: string, [x, y]: readonly [number, number], px: number, color: string, weight = 500) => {
    g.font = font(px, weight);
    g.fillStyle = color;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(t, x, y);
  };

  g.clearRect(0, 0, W, H);
  for (let d = lo; d < hi; d += 5) polygon([[-HALF, d], [HALF, d], [HALF, d + 5], [-HALF, d + 5]], c.turf[Math.abs(d / 5) % 2]!);

  if (comparing) {
    const bands = [lo, 0, 10, 20, hi];
    s.zones.forEach((z, i) => {
      const diff = zoneDifference(z, s.league as Exclude<LeagueMode, "off">);
      if (diff === null) return;
      const [x, band] = [thirdStart(i % 3), Math.floor(i / 3)];
      g.globalAlpha = 0.06 + Math.abs(diff) * 0.5;
      polygon([[x, bands[band]!], [x + THIRD, bands[band]!], [x + THIRD, bands[band + 1]!], [x, bands[band + 1]!]], diff > 0 ? c.more : c.less);
      g.globalAlpha = 1;
    });
  }

  for (let d = Math.ceil(lo / 10) * 10; d <= hi; d += 10) if (d !== 0) line([-HALF, d], [HALF, d], c.line, 1);
  if (!small) for (let d = lo + 1; d < hi; d++) if (d % 5) for (const x of [-3.1, 3.1]) line([x - 0.35, d], [x + 0.35, d], c.line, 1);
  for (const x of [-HALF, HALF]) line([x, lo], [x, hi], c.lineStrong, 1.5);
  g.setLineDash([4, 6]);
  for (const x of [-THIRD / 2, THIRD / 2]) line([x, lo], [x, hi], c.line, 1);
  g.setLineDash([]);
  line([-HALF, 0], [HALF, 0], c.lineStrong, 3);
  for (let d = 10; d < hi - 2; d += 10) for (const x of [-HALF + 3, HALF - 3]) text(String(d), at(x, d + 1.8), Math.max(12, Math.min(20, scaleAt(d) * 2)), c.lineStrong, 700);

  // Where each throw stands: scattered in its third, closing up into rows as the camera rises.
  const yard = scaleAt((lo + hi) / 2);
  const r = Math.max(2, Math.min(4.2, yard * 0.42));
  const rows = new Map<string, PlacedPlay[]>();
  if (above > 0) {
    for (const p of s.plays) {
      const key = `${p.side}|${p.depth}`;
      const row = rows.get(key);
      if (row) row.push(p);
      else rows.set(key, [p]);
    }
    for (const row of rows.values()) row.sort((a, b) => RESULT_ORDER.indexOf(a.play.result) - RESULT_ORDER.indexOf(b.play.result));
  }
  const place = new Map<PlacedPlay, number>();
  for (const p of s.plays) if (above < 1) place.set(p, scatterX(p.side, s.order.get(p) ?? 0));
  for (const row of rows.values()) row.forEach((p, i) => {
    const tidy = rowX(p.side, i, row.length, (r * 2.3) / yard);
    place.set(p, above >= 1 ? tidy : place.get(p)! + (tidy - place.get(p)!) * above);
  });

  const faint = (p: PlacedPlay) => (s.focus ? !s.focus(p) : false);
  const weight = (p: PlacedPlay) => (p === s.selected ? 10 : faint(p) ? -10 : 0) + { incomplete: 0, complete: 1, touchdown: 2, interception: 3 }[p.play.result];
  const ordered = [...s.plays].sort((a, b) => weight(a) - weight(b));

  // Flight paths, then the yards run after a catch. From above a path is a straight line that says nothing, so they fade.
  const ARC = { incomplete: 0.13, complete: 0.3, touchdown: 0.85, interception: 0.85 } as const;
  for (const p of ordered) {
    const { result, yac } = p.play;
    const x = place.get(p)!;
    const hot = p === s.selected;
    const strength = hot ? 1 : (faint(p) ? 0.05 : ARC[result]) * (comparing ? 0.25 : 1);
    g.strokeStyle = c.result[result];
    if (above < 1 || hot) {
      g.globalAlpha = strength * (hot ? 1 : 1 - above);
      g.lineWidth = hot ? 2.6 : result === "touchdown" || result === "interception" ? 1.6 : 1;
      // One curve through the start, the middle and the end: 600 of these are drawn every frame of a turn.
      const [a, b, m] = [at(...flight(x, p.depth, 0)), at(...flight(x, p.depth, 1)), at(...flight(x, p.depth, 0.5))];
      g.beginPath();
      g.moveTo(...a);
      g.quadraticCurveTo(2 * m[0] - (a[0] + b[0]) / 2, 2 * m[1] - (a[1] + b[1]) / 2, ...b);
      g.stroke();
    }
    if (yac !== null && yac > 0 && (result === "complete" || result === "touchdown")) {
      g.globalAlpha = hot ? 0.9 : faint(p) ? 0.04 : (result === "touchdown" ? 0.45 : 0.25) * (comparing ? 0.3 : 1);
      line([x, p.depth], [x, Math.min(hi, p.depth + yac)], c.result[result], hot ? 2.2 : 1.2);
    }
  }
  const hits: Hit<PlacedPlay>[] = [];
  for (const p of ordered) {
    const [x, y] = at(place.get(p)!, p.depth);
    const near = Math.max(0.65, Math.min(1.25, scaleAt(p.depth) / yard));
    const hot = p === s.selected;
    g.globalAlpha = hot ? 1 : faint(p) ? 0.15 : comparing ? 0.35 : 1;
    drawMark(g, x, y, r * near * (hot ? 1.35 : 1), p.play.result, c);
    g.globalAlpha = 1;
    if (hot) {
      g.strokeStyle = c.text;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(x, y, r * near * 3, 0, 7);
      g.stroke();
    }
    if (!faint(p)) hits.push({ x, y, play: p });
  }

  const counted = s.focus ? s.plays.filter(s.focus) : s.plays;
  if (comparing) {
    const middles = [lo / 2, 5, 15, Math.min(34, (20 + hi) / 2)];
    s.zones.forEach((z, i) => {
      if (!z.league) return;
      const [x, y] = at(thirdStart(i % 3) + THIRD / 2, middles[Math.floor(i / 3)]!);
      const share = s.league === "share";
      const mine = share ? pct(z.share) : z.throws < FEW ? "few" : signed(z.epaEach!);
      const league = share ? pct(z.league.share) : z.league.epaEach === null ? null : signed(z.league.epaEach);
      text(mine, [x, y - 7], small ? 14 : 17, c.text, 700);
      if (league === null) return;
      // The longest form that stays inside its own zone: far zones are narrow when the field is tilted.
      g.font = font(12);
      const room = scaleAt(middles[Math.floor(i / 3)]!) * THIRD - 6;
      const forms = [`league ${league}`, `vs ${league}`, league];
      text(forms.find((f) => g.measureText(f).width <= room) ?? league, [x, y + 9], 12, c.text);
    });
  } else {
    SIDE_LABELS.forEach((name, side) => {
      const p = at(thirdStart(side) + THIRD / 2, lo + 2.6);
      const label = `${name}, ${counted.filter((q) => q.side === side).length}`;
      g.font = font(13, 600);
      const w = g.measureText(label).width + 10;
      g.globalAlpha = 0.85;
      g.fillStyle = c.turf[0];
      g.fillRect(p[0] - w / 2, p[1] - 9, w, 18);
      g.globalAlpha = 1;
      text(label, p, 13, c.text, 600);
    });
  }
  return hits;
}
