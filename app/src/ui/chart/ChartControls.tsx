import { useEffect, useRef, useState } from "react";
import { Segmented } from "../primitives.tsx";
import css from "./ChartControls.module.css";
import type { ChartView, Resolution, Span } from "./useChartView.ts";

// How far back, and weekly or daily. Side by side where there is room; on a phone one
// button that says what is chosen ("Season · Weekly") and opens them over the chart, so
// the chart starts near its title and nothing moves when they open.

const RESOLUTIONS: readonly { value: Resolution; label: string }[] = [{ value: "weekly", label: "Weekly" }, { value: "daily", label: "Daily" }];
const SPANS: readonly { value: Span; label: string }[] = [{ value: "all", label: "Season" }, { value: "8w", label: "8 wk" }, { value: "4w", label: "4 wk" }];

export function ChartControls({ view, hasWeekly }: { view: ChartView; hasWeekly: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      toggle.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  const chosen = [SPANS.find((s) => s.value === view.span)!.label, ...(hasWeekly ? [RESOLUTIONS.find((r) => r.value === view.resolution)!.label] : [])].join(" · ");
  return (
    <div ref={box} className={css.controls} data-open={open} data-one-row>
      <button ref={toggle} type="button" className={css.toggle} aria-expanded={open} aria-label={`Chart view: ${chosen}`} onClick={() => setOpen(!open)}>
        {chosen}
        <span aria-hidden="true" className={css.caret} />
      </button>
      <div className={css.panel}>
        <Segmented label="How far back" options={SPANS} value={view.span} onChange={view.setSpan} />
        {hasWeekly && <Segmented label="Resolution" options={RESOLUTIONS} value={view.resolution} onChange={view.setResolution} />}
      </div>
    </div>
  );
}
