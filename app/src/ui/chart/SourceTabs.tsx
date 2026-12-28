import { useEffect, useId, useRef, type KeyboardEvent } from "react";
import type { SeriesSourceId } from "../../../../shared/ids.ts";
import { shortDate, SOURCE_INFO } from "./model.ts";
import css from "./SourceTabs.module.css";

// One tab per source that has data for this chart, and nothing else: no disabled tabs,
// no "not available" message. The parent decides which sources those are
// (`sourcesWithData`) and owns the choice; this only draws it.

export interface SourceTab {
  id: SeriesSourceId;
  /** Last date the source had a value, when that is behind the chart's last date. */
  staleSince: string | null;
  /** Last date the source had any value. */
  lastDate: string;
}


export function SourceTabs({ tabs, value, onChange, label }: { tabs: readonly SourceTab[]; value: SeriesSourceId; onChange: (id: SeriesSourceId) => void; label: string }) {
  const infoId = useId();
  // On a narrow phone the row scrolls sideways; keep the chosen tab in view (it may be a
  // remembered one that starts off screen).
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = row.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    const box = row.current;
    if (el && box) box.scrollLeft = Math.max(0, el.offsetLeft - box.offsetLeft - (box.clientWidth - el.offsetWidth) / 2);
  }, [value]);
  const current = tabs.find((t) => t.id === value);
  const info = SOURCE_INFO[value];
  // One stop for the Tab key; the arrows, Home and End move between the tabs, as in any tab list.
  const onKey = (e: KeyboardEvent) => {
    const i = tabs.findIndex((t) => t.id === value);
    const to = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    const next = to === undefined ? undefined : tabs[to];
    if (!next) return;
    e.preventDefault();
    onChange(next.id);
    row.current?.querySelector<HTMLElement>(`[data-source="${next.id}"]`)?.focus();
  };
  return (
    <div className={css.wrap}>
      <div ref={row} className={css.tabs} role="tablist" aria-label={`Source for ${label}`} onKeyDown={onKey}>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={t.id === value}
            tabIndex={t.id === value ? 0 : -1}
            className={css.tab}
            data-source={t.id}
            title={t.staleSince ? `Stale since ${shortDate(t.staleSince)}` : undefined}
            onClick={() => onChange(t.id)}
          >
            {SOURCE_INFO[t.id].label}
            {t.staleSince && <span className={css.stale} aria-label={`, stale since ${shortDate(t.staleSince)}`} />}
          </button>
        ))}
      </div>
      <button type="button" className={css.info} popoverTarget={infoId} aria-label={`About ${info.label}`}>
        i
      </button>
      <div id={infoId} popover="auto" className={css.popover}>
        <p className={css.kind}>{info.kind}</p>
        <h3>{info.label}</h3>
        <p>{info.about}</p>
        <p>{info.values}</p>
        {current && (
          <p className={current.staleSince ? css.staleText : css.fresh}>
            {current.staleSince ? `Stale since ${shortDate(current.staleSince)}: no newer value has been captured.` : `Last captured ${shortDate(current.lastDate)}.`}
          </p>
        )}
      </div>
    </div>
  );
}
