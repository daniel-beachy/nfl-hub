import { useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { RUN_GAP_LABELS, RUN_GAPS, type LeftOut, type PassPlay, type PassResult, type PassStrip, type PassZones, type PositionGroup, type RunPlay, type RunStrip, type RunZones } from "../../../../shared/players.ts";
import css from "./Field.module.css";
import type { FieldColors, Hit } from "./draw.ts";
import { passExtent, type Extent } from "./geometry.ts";
import { describePass, describeRun, gapNumbers, leftOutText, placed, RESULT_ORDER, zoneNumbers, type PlacedPlay, type PlayText } from "./model.ts";
import { nearest, PlayTip, prepare, reachOf, ResultFilter, Stepper, useFieldColors, usePicker, usePlayState, useWidth, type AnyPlay, type PlayState } from "./parts.tsx";
import { drawPasses, drawRuns, drawSmall, PASS_EXTENT, peakOf, RUN_EXTENT, runResult, smallRows, stripHeight, type Layout } from "./strips.ts";
import { GapTable, ZoneTable } from "./tables.tsx";

// The side view: the field from the sideline, a row for each third (throws) or gap (runs),
// all on one scale. For comparing, give two views the same `peak` (and throws the same
// `extent`): then a yard is as wide and a play as tall in both.

/** The canvas and everything around it, whichever kind of play it holds. */
function Strips<T>({ state, playOf, scale, controls, shown, layoutOf, draw, describe, alt, noun, filter, caption, label, table }: {
  state: PlayState; playOf: (t: T) => AnyPlay; /** What a yard and a play are drawn at, to check that two views agree. */ scale: string; controls?: ReactNode; shown: readonly T[]; layoutOf: (width: number) => Layout; draw: (g: CanvasRenderingContext2D, l: Layout, selected: T | null, c: FieldColors) => Hit<T>[];
  describe: (t: T) => PlayText; alt: string; noun: string; filter: ReactNode; caption: ReactNode; label: string; table: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const width = useWidth(box);
  const colors = useFieldColors();
  const hits = useRef<Hit<T>[]>([]);
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const picker = usePicker(shown, playOf, state);
  const { active } = picker;
  const captionId = useId();
  const layout = useMemo(() => layoutOf(width), [layoutOf, width]);
  const height = stripHeight(layout);

  useLayoutEffect(() => {
    const g = colors && prepare(canvas.current, width, height);
    if (!g) return;
    hits.current = draw(g, layout, active, colors);
    const spot = active !== null && hits.current.find((h) => h.play === active);
    setTip((was) => (!spot ? null : was && was.x === spot.x && was.y === spot.y ? was : { x: spot.x, y: spot.y }));
  }, [width, height, layout, active, colors, draw]);

  const over = (e: PointerEvent) => e.pointerType === "mouse" && picker.hover(nearest(hits.current, e, 9));
  return (
    <figure className={css.field} aria-labelledby={captionId}>
      {controls && <div className={css.controls}>{controls}</div>}
      <div ref={box} className={css.stage} style={{ height }}>
        <canvas ref={canvas} role="img" aria-label={alt} data-scale={scale} onClick={(e) => picker.press(nearest(hits.current, e as unknown as PointerEvent, reachOf(e as unknown as PointerEvent)))} onPointerMove={over} onPointerLeave={picker.leave} />
        <PlayTip text={active === null ? null : describe(active)} at={tip} width={width} />
      </div>
      <div className={css.controls}>
        <Stepper noun={noun} index={picker.index} count={shown.length} onStep={picker.step} />
        {filter}
      </div>
      <figcaption id={captionId} className={css.caption}>
        <span className="visually-hidden">{label}. </span>
        {caption}
      </figcaption>
      {table}
    </figure>
  );
}

const SIDES = ["Left", "Middle", "Right"] as const;
const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export interface PassSideProps {
  /** Whose throws or targets: "Puka Nacua, 2025 regular season". */
  label: string;
  plays: readonly PassPlay[];
  league?: PassZones | null;
  leftOut?: LeftOut;
  noun?: "throw" | "target";
  /** The page's own controls, above the drawing. */
  controls?: ReactNode;
  /** The same for views that are compared; by default just enough for these plays. */
  extent?: Extent;
  /** The most plays at one yard of one row (`passPeak`), the largest of the views compared. */
  peak?: number;
  /** The page's own choice of play and results, when something beside the view follows it. */
  state?: PlayState;
}
const passOf = (p: PlacedPlay) => p.play;
const runOf = (p: RunPlay) => p;
export const passPeak = (plays: readonly PassPlay[]) => {
  const all = plays.map(placed).filter((p) => p !== null);
  return peakOf([0, 1, 2].map((side) => all.filter((p) => p.side === side).map((p) => p.depth)), passExtent(all.map((p) => p.depth)));
};
const passLayout = (width: number): Layout => ({ width, rows: 3, rowHeight: width < 480 ? 116 : 150 });

export function PassSideView({ label, plays, league = null, leftOut, noun = "throw", controls, extent, peak, state }: PassSideProps) {
  const own = usePlayState();
  const { hidden, toggle } = state ?? own;
  const all = useMemo(() => plays.map(placed).filter((p) => p !== null), [plays]);
  const shown = useMemo(() => all.filter((p) => !hidden.has(p.play.result)), [all, hidden]);
  const zones = useMemo(() => zoneNumbers(all, league), [all, league]);
  const reach = useMemo(() => extent ?? passExtent(all.map((p) => p.depth)), [extent, all]);
  const most = useMemo(() => peak ?? passPeak(plays), [peak, plays]);
  const draw = useMemo(() => {
    const rows = SIDES.map((name, side) => {
      const mine = shown.filter((p) => p.side === side);
      return { name: `${name}, ${mine.length}`, note: mine.length ? `${(mine.reduce((t, p) => t + p.depth, 0) / mine.length).toFixed(1)} yd deep` : "" };
    });
    return (g: CanvasRenderingContext2D, layout: Layout, selected: PlacedPlay | null, colors: FieldColors) => drawPasses(g, { layout, extent: reach, peak: most, plays: shown, selected, rows, colors });
  }, [shown, reach, most]);
  const unplaced = plays.length - all.length;
  const left = leftOut && leftOutText(leftOut);
  return (
    <Strips
      state={state ?? own} playOf={passOf} scale={`${reach.lo} to ${reach.hi} yards, ${most} high`} controls={controls} shown={shown} layoutOf={passLayout} draw={draw} describe={(p) => describePass(p.play)} noun={noun} label={label}
      alt={`${label}: ${plural(all.length, noun)} from the side, in three rows for left, middle and right. The numbers are in the table below.`}
      filter={<ResultFilter results={RESULT_ORDER} count={(r) => all.filter((p) => p.play.result === r).length} hidden={hidden} onToggle={toggle} />}
      caption={<>
        The field from the sideline. Each {noun} is an arc to its exact depth and one mark in the pile below it. The short upright line is the average depth.
        {unplaced > 0 && ` ${plural(unplaced, noun)} with no depth or side recorded, mostly thrown away, ${unplaced === 1 ? "is" : "are"} not drawn.`}
        {left && ` Not counted: ${left}.`}
      </>}
      table={<ZoneTable zones={zones} noun={noun} />}
    />
  );
}

export interface RunSideProps {
  label: string;
  /** Designed runs. Leave a quarterback's scrambles out: the league's marks do not count them. */
  plays: readonly RunPlay[];
  league?: RunZones | null;
  leftOut?: LeftOut;
  peak?: number;
  state?: PlayState;
}
const gapsOf = (plays: readonly RunPlay[]) => plays.flatMap((play) => (play.gap === null ? [] : [{ play, gap: RUN_GAPS.indexOf(play.gap) }]));
export const runPeak = (plays: readonly RunPlay[]) => {
  const all = gapsOf(plays);
  return peakOf(RUN_GAPS.map((_, i) => all.filter((p) => p.gap === i).map((p) => p.play.yards)), RUN_EXTENT);
};
const RUN_RESULTS: readonly PassResult[] = ["complete", "touchdown", "incomplete"];
const RUN_LABELS = { complete: "Gain", touchdown: "Touchdown", incomplete: "No gain or loss" };
const runLayout = (width: number): Layout => ({ width, rows: 7, rowHeight: width < 480 ? 58 : 66 });

export function RunSideView({ label, plays, league = null, leftOut, peak, state }: RunSideProps) {
  const own = usePlayState();
  const { hidden, toggle } = state ?? own;
  const all = useMemo(() => gapsOf(plays), [plays]);
  const shown = useMemo(() => all.filter((p) => !hidden.has(runResult(p.play))), [all, hidden]);
  const runs = useMemo(() => shown.map((p) => p.play), [shown]);
  const gaps = useMemo(() => gapNumbers(plays, league), [plays, league]);
  const most = useMemo(() => peak ?? runPeak(plays), [peak, plays]);
  const draw = useMemo(() => {
    const rows = gapNumbers(runs, null).map((z) => ({ name: `${z.label}, ${z.runs}`, note: z.perRun === null ? "" : `${z.perRun.toFixed(1)} yd a run` }));
    const marks = league?.cells.map((c) => c.yardsPerCarry) ?? null;
    return (g: CanvasRenderingContext2D, layout: Layout, selected: RunPlay | null, colors: FieldColors) => drawRuns(g, { layout, extent: RUN_EXTENT, peak: most, plays: shown, selected, rows, league: marks, colors });
  }, [runs, shown, league, most]);
  const unplaced = plays.length - all.length;
  const left = leftOut && leftOutText(leftOut);
  return (
    <Strips
      state={state ?? own} playOf={runOf} scale={`${RUN_EXTENT.lo} to ${RUN_EXTENT.hi} yards, ${most} high`} shown={runs} layoutOf={runLayout} draw={draw} describe={describeRun} noun="run" label={label}
      alt={`${label}: ${plural(all.length, "run")} from the side, a row for each of the seven gaps. The numbers are in the table below.`}
      filter={<ResultFilter results={RUN_RESULTS} labels={RUN_LABELS} count={(r) => all.filter((p) => runResult(p.play) === r).length} hidden={hidden} onToggle={toggle} />}
      caption={<>
        One mark a run, at the yards it gained, from the offense's left to its right. The upright line is the average{league && ", the dashed one the league's"}.
        {` Runs of more than ${RUN_EXTENT.hi} yards stand at the edge, with their length.`}
        {unplaced > 0 && ` ${plural(unplaced, "run")} with no gap recorded ${unplaced === 1 ? "is" : "are"} not drawn.`}
        {left && ` Not counted: ${left}.`}
      </>}
      table={<GapTable gaps={gaps} />}
    />
  );
}

const SMALL = { pass: { rows: 3, rowHeight: 18 }, run: { rows: 7, rowHeight: 9 } } as const;
/** How high a small strip is, to keep its room while strips.json loads. */
export const stripRoom = (group: PositionGroup) => SMALL[group === "RB" ? "run" : "pass"].rows * SMALL[group === "RB" ? "run" : "pass"].rowHeight;

/** The small size, for a table row: the same rows as bars, read from strips.json. Give every row of a table the same `peak` (`smallPeak`). */
export function SmallStrip({ strip, peak, name }: { strip: PassStrip | RunStrip; peak: number; name: string }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const width = useWidth(box);
  const colors = useFieldColors();
  const passes = strip.cells.length === 3;
  const layout = useMemo((): Layout => ({ width, ...SMALL[passes ? "pass" : "run"] }), [width, passes]);
  const height = layout.rows * layout.rowHeight;
  useLayoutEffect(() => {
    const g = colors && prepare(canvas.current, width, height);
    if (g) drawSmall(g, strip, layout, passes ? PASS_EXTENT : RUN_EXTENT, peak, colors);
  }, [strip, layout, height, width, passes, peak, colors]);
  const words = smallRows(strip).map((r, i) => `${passes ? SIDES[i] : RUN_GAP_LABELS[RUN_GAPS[i]!]} ${r.n}${r.average === null ? "" : `, average ${r.average.toFixed(1)} yards`}`);
  return (
    <div ref={box} className={css.small} style={{ height }}>
      <canvas ref={canvas} role="img" aria-label={`${name}, ${passes ? "by depth" : "yards by gap"}: ${words.join("; ")}`} />
    </div>
  );
}
