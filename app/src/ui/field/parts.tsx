import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import type { PassPlay, PassResult, RunPlay } from "../../../../shared/players.ts";
import { usePrefs } from "../../lib/prefs.ts";
import css from "./Field.module.css";
import { readColors, type FieldColors, type Hit } from "./draw.ts";
import { RESULT_LABELS, type PlayText } from "./model.ts";

// What the tilted field, the side view and the small strips share: marks, the legend that
// filters, reading one play at a time, and setting up a canvas.

/** The mark for one result, the same shapes as on the canvas (drawMark in draw.ts). */
export function Mark({ result }: { result: PassResult }) {
  return (
    <svg className={css.mark} data-result={result} viewBox="0 0 14 14" aria-hidden="true">
      {result === "incomplete" && <circle cx="7" cy="7" r="4.4" fill="none" strokeWidth="1.8" />}
      {result === "complete" && <circle cx="7" cy="7" r="5" stroke="none" />}
      {result === "touchdown" && <path d="M7 0.5L13.5 7L7 13.5L0.5 7Z" stroke="none" />}
      {result === "interception" && <path d="M2 2L12 12M12 2L2 12" fill="none" strokeWidth="2.8" />}
    </svg>
  );
}

/** The width of an element, in whole pixels; 0 until it is measured. */
export function useWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => entry && setWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return width;
}

/** The theme's field colors for a canvas; null until they can be read. */
export function useFieldColors(): FieldColors | null {
  const { theme } = usePrefs();
  const [colors, setColors] = useState<FieldColors | null>(null);
  // useApplyTheme sets the theme on <html> in an effect of a parent, so read it a frame later.
  useEffect(() => {
    const id = requestAnimationFrame(() => setColors(readColors(document.documentElement)));
    return () => cancelAnimationFrame(id);
  }, [theme]);
  return colors;
}

/** Size a canvas for sharp drawing and hand back its context, scaled to CSS pixels. */
export function prepare(canvas: HTMLCanvasElement | null, width: number, height: number): CanvasRenderingContext2D | null {
  const g = canvas?.getContext("2d");
  if (!canvas || !g || !width) return null;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const [w, h] = [Math.round(width * dpr), Math.round(height * dpr)];
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return g;
}

/** The play drawn nearest a pointer, within `reach` pixels. Later marks lie on top, so they win a tie. */
export function nearest<T>(hits: readonly Hit<T>[], e: PointerEvent, reach: number): T | null {
  const b = e.currentTarget.getBoundingClientRect();
  const [x, y] = [e.clientX - b.left, e.clientY - b.top];
  let best: T | null = null;
  let bestD = reach ** 2;
  for (const h of hits) {
    const d = (h.x - x) ** 2 + (h.y - y) ** 2;
    if (d <= bestD) [best, bestD] = [h.play, d];
  }
  return best;
}
export const reachOf = (e: PointerEvent) => (e.pointerType === "mouse" ? 14 : 24);

export type AnyPlay = PassPlay | RunPlay;
/**
 * The play being read and the results switched off. A field keeps its own unless the page
 * gives it one, which is how a play list, or a second field, follows the same choice.
 */
export interface PlayState {
  selected: AnyPlay | null;
  select: (p: AnyPlay | null) => void;
  hidden: ReadonlySet<PassResult>;
  toggle: (r: PassResult) => void;
}
export function usePlayState(): PlayState {
  const [selected, select] = useState<AnyPlay | null>(null);
  const [hidden, setHidden] = useState<ReadonlySet<PassResult>>(new Set());
  return {
    selected, select, hidden,
    toggle: (r) => setHidden((was) => {
      const next = new Set(was);
      if (!next.delete(r)) next.add(r);
      return next;
    }),
  };
}

/** Choosing one play out of those shown, by pressing, hovering or stepping. `playOf` gives the play behind a drawn item. */
export function usePicker<T>(shown: readonly T[], playOf: (t: T) => AnyPlay, state: PlayState) {
  const setSelected = (t: T | null) => state.select(t === null ? null : playOf(t));
  // One found by hovering is dropped when the mouse leaves; one that was pressed stays.
  const hovering = useRef(false);
  const index = state.selected === null ? -1 : shown.findIndex((t) => playOf(t) === state.selected);
  const active = shown[index] ?? null;
  return {
    active, index,
    press: (play: T | null) => {
      hovering.current = false;
      setSelected(play);
    },
    hover: (play: T | null) => {
      if (play === null || play === active) return;
      hovering.current = true;
      setSelected(play);
    },
    leave: () => {
      if (hovering.current) setSelected(null);
      hovering.current = false;
    },
    step: (by: 1 | -1) => {
      hovering.current = false;
      setSelected(shown[index < 0 ? (by > 0 ? 0 : shown.length - 1) : (index + by + shown.length) % shown.length] ?? null);
    },
  };
}

/** "‹ 12 of 331 ›": the way to every play without aiming at one. */
export function Stepper({ noun, index, count, onStep }: { noun: string; index: number; count: number; onStep: (by: 1 | -1) => void }) {
  return (
    <div className={css.stepper} role="group" aria-label={`Read one ${noun} at a time`}>
      <button type="button" aria-label={`Previous ${noun}`} disabled={!count} onClick={() => onStep(-1)}>‹</button>
      <span>{index >= 0 ? `${index + 1} of ${count}` : count ? `Tap a ${noun}` : `No ${noun}s`}</span>
      <button type="button" aria-label={`Next ${noun}`} disabled={!count} onClick={() => onStep(1)}>›</button>
    </div>
  );
}

const TIP_WIDTH = 264;
/** The chosen play beside its mark, and the same words for a screen reader. */
export function PlayTip({ text, at, width }: { text: PlayText | null; at: { x: number; y: number } | null; width: number }) {
  return (
    <>
      {text && at && (
        <div className={css.tip} aria-hidden="true" data-below={at.y < 110} style={{ left: Math.max(8, Math.min(width - TIP_WIDTH - 8, at.x - TIP_WIDTH / 2)), top: at.y, width: TIP_WIDTH }}>
          <strong>
            {text.title} <span>{text.epa}</span>
          </strong>
          <span>{text.who}</span>
          <span>{text.where}</span>
          <small>{text.when}</small>
        </div>
      )}
      <p className="visually-hidden" role="status">{text && [text.title, text.who, text.where, text.when, text.epa].filter(Boolean).map((t) => `${t}. `).join("")}</p>
    </>
  );
}

/** The legend, which is also the filter. */
export function ResultFilter({ results, labels = RESULT_LABELS, count, hidden, onToggle }: {
  results: readonly PassResult[]; labels?: Partial<Record<PassResult, string>>; count: (r: PassResult) => number; hidden: ReadonlySet<PassResult>; onToggle: (r: PassResult) => void;
}) {
  return (
    <div className={css.results} role="group" aria-label="Show results">
      {results.map((r) => (
        <button key={r} type="button" aria-pressed={!hidden.has(r)} onClick={() => onToggle(r)}>
          <Mark result={r} /> {labels[r]} <b>{count(r)}</b>
        </button>
      ))}
    </div>
  );
}
