import { Link } from "react-router";
import type { AwardMarket, SeriesSourceId } from "../../../../shared/ids.ts";
import type { SeasonSeries } from "../../../../shared/series.ts";
import { setSourcePref, usePrefs } from "../../lib/prefs.ts";
import { Badge, Card } from "../primitives.tsx";
import { playerColors } from "../theme.ts";
import { ChartControls } from "./ChartControls.tsx";
import { AsOf, ShowAll } from "./legend.tsx";
import { chooseSource, followed, hasData, nearestIndex, rangeIndexes, rankByLatest, shortDate, SOURCE_INFO, sourcesWithData, staleSince, type Values } from "./model.ts";
import { SourceTabs, type SourceTab } from "./SourceTabs.tsx";
import { TimeSeriesChart, type Line } from "./TimeSeriesChart.tsx";
import { formatPercent } from "./TeamMetricChart.tsx";
import { spanStart, useChartView } from "./useChartView.ts";
import css from "./TeamMetricChart.module.css";

// One award market over the season: the same pattern as TeamMetricChart, over
// awards[market][source].candidates. Candidates have no player ids yet, so a line is
// keyed by the player's name, which is how compile matches them across sources.
// Only the leading candidates of the chosen source are drawn; the rest would be noise.

const TOP = 8;

export interface AwardChartProps {
  title: string;
  market: AwardMarket;
  daily: SeasonSeries;
  weekly?: SeasonSeries | null;
  height?: number;
  /** The page of a candidate, null for one without (a coach, a defender). */
  linkFor?: (name: string, team: string | null) => string | null;
}

/** True when any source has an award value for this market in the file (so a page can leave the chart out). */
export const hasAward = (file: SeasonSeries, market: AwardMarket) => Object.values(file.awards[market] ?? {}).some((b) => b.candidates.some((c) => c.values.some((v) => v != null)));

export function AwardChart({ title, market, daily, weekly, height = 260, linkFor }: AwardChartProps) {
  const view = useChartView();
  const { theme, favoriteTeam, sources } = usePrefs();
  const prefKey = `award:${market}`;

  const hasWeekly = !!weekly && weekly.dates.length > 1 && hasAward(weekly, market);
  const file = view.resolution === "weekly" && hasWeekly ? weekly : daily;
  const blocks = file.awards[market] ?? {};
  const lastDate = file.dates.at(-1);
  const range = lastDate ? (rangeIndexes(file.dates, spanStart(view.span, lastDate), null) ?? ([0, file.dates.length - 1] as const)) : null;

  const valuesBySource: Partial<Record<SeriesSourceId, Values[]>> = {};
  for (const [id, block] of Object.entries(blocks) as [SeriesSourceId, NonNullable<(typeof blocks)[SeriesSourceId]>][]) valuesBySource[id] = block.candidates.map((c) => c.values);
  const available = range ? sourcesWithData(valuesBySource, range[0], range[1]) : [];
  const axisEnd = daily.dates.at(-1) ?? lastDate;
  const staleOf = (id: SeriesSourceId) => staleSince(blocks[id]!.availability.lastDate, axisEnd!);
  const source = chooseSource(available, sources[prefKey], (id) => staleOf(id) !== null);
  if (!range || !lastDate || !source) return null;

  const tabs: SourceTab[] = available.map((id) => ({ id, lastDate: blocks[id]!.availability.lastDate, staleSince: staleOf(id) }));
  const current = tabs.find((t) => t.id === source)!;
  const neutral = SOURCE_INFO.consensus.color[theme === "dark" ? 0 : 1];

  // Leading candidates on the source's newest board, from the daily file whatever the chart shows, plus anyone isolated.
  const end = daily.dates.length - 1;
  const ranked = rankByLatest(daily.awards[market]?.[source]?.candidates ?? [], 0, end).map((r) => ({ c: r.row, last: r.last, current: r.current }));
  // Someone this source does not list stays isolated for the others, but not here: every line would fade.
  const isolated = view.isolated.filter((name) => ranked.some((r) => r.c.name === name));
  const shown = ranked.filter((r, k) => k < TOP || isolated.includes(r.c.name));
  const colors = playerColors(shown.map((r) => r.c.team), theme, neutral);
  const lines: Line[] = shown.map(({ c }, i) => ({ id: c.name, label: c.name.split(" ").slice(1).join(" ") || c.name, color: colors[i]!, values: blocks[source]!.candidates.find((d) => d.name === c.name)?.values ?? [] }));
  const favoriteLine = shown.find((r) => r.c.team === favoriteTeam && favoriteTeam !== null)?.c.name ?? null;

  const lit = followed(shown.map(({ c }) => ({ id: c.name, values: c.values })), 0, end, isolated, favoriteLine);

  return (
    <Card
      title={
        <>
          {title} {current.staleSince && <Badge tone="warn">stale since {shortDate(current.staleSince)}</Badge>}
        </>
      }
      actions={<ChartControls view={view} hasWeekly={hasWeekly} />}
    >
      <div className={css.tabsRow}>
        <SourceTabs tabs={tabs} value={source} onChange={(id) => setSourcePref(prefKey, id)} label={title} />
      </div>
      <TimeSeriesChart
        label={`${title}, ${SOURCE_INFO[source].label}`}
        dates={file.dates}
        weeks={file.weeks}
        lines={lines}
        range={range}
        format={formatPercent}
        isolated={isolated.filter((name) => lines.some((l) => l.id === name && hasData(l.values, range[0], range[1])))}
        lit={lit}
        emphasized={favoriteLine}
        hoverIndex={view.hoverDate ? nearestIndex(file.dates, view.hoverDate) : null}
        onHover={(i) => view.setHoverDate(i === null ? null : (file.dates[i] ?? null))}
        height={height}
      />
      <AsOf legend={shown} dates={daily.dates} />
      <div className={css.legend} role="group" aria-label={`Candidates in ${title}. Tap to isolate.`}>
        {shown.map(({ c, last, current: quoted }, i) => (
          <button key={c.name} type="button" className={css.chip} data-old={!quoted} aria-pressed={isolated.includes(c.name)} onClick={() => view.toggleIsolated(c.name)}>
            <span className={css.swatch} style={lit.has(c.name) ? { background: colors[i] } : undefined} />
            {c.name}
            {c.team && <span className={css.chipValue}>{c.team}</span>}
            <span className={css.chipValue}>{formatPercent(last[1])}</span>
            {!quoted && <span className={css.chipDate}>{shortDate(daily.dates[last[0]]!)}</span>}
          </button>
        ))}
        {shown.map(({ c }) => {
          const to = isolated.includes(c.name) ? linkFor?.(c.name, c.team) : null;
          return to && <Link key={`open ${c.name}`} className={css.open} to={to}>{c.name}&apos;s page</Link>;
        })}
        {isolated.length > 0 && <ShowAll onClear={view.clearIsolated} />}
      </div>
    </Card>
  );
}
