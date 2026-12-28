import { shortDate, type Point } from "./model.ts";
import css from "./TeamMetricChart.module.css";

/** Ends the isolation. It goes away itself, so the focus moves to the first name instead of being lost. */
export function ShowAll({ onClear }: { onClear: () => void }) {
  return (
    <button
      type="button"
      className={css.clear}
      onClick={(e) => {
        const first = e.currentTarget.parentElement?.querySelector<HTMLElement>("button[aria-pressed]");
        onClear();
        first?.focus({ preventScroll: true });
      }}
    >
      Show all
    </button>
  );
}

/** Of what day the numbers beside the names are, which need not be where the chart ends. */
export function AsOf({ legend, dates }: { legend: readonly { last: Point; current: boolean }[]; dates: readonly string[] }) {
  const newest = legend.find((r) => r.current);
  if (!newest) return null;
  return (
    <p className={css.asOf}>
      Latest numbers, {shortDate(dates[newest.last[0]]!)}
      {legend.some((r) => !r.current) && "; one with a date of its own is no longer quoted"}
    </p>
  );
}
