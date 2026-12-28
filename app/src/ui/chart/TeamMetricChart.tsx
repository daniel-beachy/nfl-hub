import type { SeriesSourceId, TeamMetric } from "../../../../shared/ids.ts";
import type { SeasonSeries } from "../../../../shared/series.ts";
import { TEAM_IDS, type TeamId } from "../../../../shared/teams.ts";
import { setSourcePref, usePrefs } from "../../lib/prefs.ts";
import { Badge, Card } from "../primitives.tsx";
import { teamColor } from "../theme.ts";
import { ChartControls } from "./ChartControls.tsx";
import { chooseSource, followed, hasData, nearestIndex, rangeIndexes, rankByLatest, shortDate, SOURCE_INFO, sourcesWithData, staleSince, type Values } from "./model.ts";
import { AsOf, ShowAll } from "./legend.tsx";
import { SourceTabs, type SourceTab } from "./SourceTabs.tsx";
import { TimeSeriesChart, type Line } from "./TimeSeriesChart.tsx";
import { spanStart, useChartView } from "./useChartView.ts";
import css from "./TeamMetricChart.module.css";

// One team metric over the season, with its own source tabs. This is the pattern every
// Season chart follows (plan 8.1 and 8.2):
//   - the view (isolated teams, span, weekly or daily, hovered day) is one state object
//     that the source choice cannot touch;
//   - tabs are computed from the data, so a tab exists exactly when it has something to show;
//   - the chosen source is remembered per metric and silently falls back when it has no data;
//   - the buttons under the chart always hold the source's newest numbers (the daily file), also
//     when the chart ends at the last finished week, and a number the source no longer quotes
//     comes last, with its date.

/** "18%", "6.8%", "99.6%"; "<0.1%" and ">99.9%" for a chance that would round to none or to certain but is neither. */
export const formatPercent = (v: number) => {
  if (v > 0 && v < 0.0005) return "<0.1%";
  if (v < 1 && v >= 0.9995) return ">99.9%";
  return `${(v * 100).toFixed((v > 0 && v < 0.1) || (v < 1 && v >= 0.995) ? 1 : 0)}%`;
};
export const formatWins = (v: number) => v.toFixed(1);


export interface TeamMetricChartProps {
  title: string;
  metric: TeamMetric;
  daily: SeasonSeries;
  /** Optional; without it the chart is daily only. */
  weekly?: SeasonSeries | null;
  /** Limit to these teams (a conference or a division). Default: all 32. */
  teams?: readonly TeamId[];
  /** Key the remembered source is stored under. Default: the metric. */
  prefKey?: string;
  height?: number;
}

export function TeamMetricChart({ title, metric, daily, weekly, teams = TEAM_IDS, prefKey = metric, height }: TeamMetricChartProps) {
  const view = useChartView();
  const { theme, favoriteTeam, sources } = usePrefs();

  const hasWeekly = !!weekly && weekly.dates.length > 1;
  const file = view.resolution === "weekly" && hasWeekly ? weekly : daily;
  const blocks = file.metrics[metric] ?? {};
  const lastDate = file.dates.at(-1);
  const range = lastDate ? (rangeIndexes(file.dates, spanStart(view.span, lastDate), null) ?? ([0, file.dates.length - 1] as const)) : null;

  const valuesBySource: Partial<Record<SeriesSourceId, Values[]>> = {};
  for (const [id, block] of Object.entries(blocks) as [SeriesSourceId, NonNullable<(typeof blocks)[SeriesSourceId]>][]) {
    valuesBySource[id] = teams.flatMap((t) => (block.teams[t] ? [block.teams[t]] : []));
  }
  const available = range ? sourcesWithData(valuesBySource, range[0], range[1]) : [];
  const axisEnd = daily.dates.at(-1) ?? lastDate;
  const staleOf = (id: SeriesSourceId) => staleSince(blocks[id]!.availability.lastDate, axisEnd!);
  const source = chooseSource(available, sources[prefKey], (id) => staleOf(id) !== null);

  // No source has anything for this chart: draw nothing, so a page never shows an empty
  // chart or a "not available" message (plan 8.2). The page simply has one chart fewer.
  if (!range || !lastDate || !source) return null;

  const tabs: SourceTab[] = available.map((id) => ({ id, lastDate: blocks[id]!.availability.lastDate, staleSince: staleOf(id) }));
  const current = tabs.find((t) => t.id === source)!;

  // Compare mode needs exactly one team; otherwise it quietly stays off.
  const only = view.isolated.length === 1 ? (view.isolated[0] as TeamId) : null;
  const comparing = view.compare && only !== null;
  const format = metric === "wins" ? formatWins : formatPercent;

  const teamLines: Line[] = teams.flatMap((t) => {
    const values = blocks[source]?.teams[t];
    return values ? [{ id: t, label: t, color: teamColor(t, theme), values }] : [];
  });
  const lines: Line[] = comparing
    ? available.flatMap((id) => {
        const values = blocks[id]?.teams[only];
        return values ? [{ id, label: SOURCE_INFO[id].label, color: SOURCE_INFO[id].color[theme === "dark" ? 0 : 1], values }] : [];
      })
    : teamLines;

  const end = daily.dates.length - 1;
  const newest = teams.flatMap((t) => {
    const values = daily.metrics[metric]?.[source]?.teams[t];
    return values ? [{ id: t, color: teamColor(t, theme), values }] : [];
  });
  const legend = rankByLatest(newest, 0, end);
  const lit = followed(newest, 0, end, view.isolated, favoriteTeam);
  // A team this source has nothing for in view stays isolated for the others, but does not empty this chart.
  const isolated = view.isolated.filter((id) => teamLines.some((l) => l.id === id && hasData(l.values, range[0], range[1])));

  return (
    <Card
      title={
        <>
          {title} {comparing && <Badge>{only} across sources</Badge>}
          {!comparing && current.staleSince && <Badge tone="warn">stale since {shortDate(current.staleSince)}</Badge>}
        </>
      }
      actions={<ChartControls view={view} hasWeekly={hasWeekly} />}
    >
      <div className={css.tabsRow}>
        {comparing ? <span className={css.compareNote}>One line per source for {only}.</span> : <SourceTabs tabs={tabs} value={source} onChange={(id) => setSourcePref(prefKey, id)} label={title} />}
        {only !== null && (
          <button type="button" className={css.compare} aria-pressed={comparing} onClick={() => view.setCompare(!view.compare)}>
            Compare sources
          </button>
        )}
      </div>
      <TimeSeriesChart
        label={`${title}, ${comparing ? `${only} across sources` : SOURCE_INFO[source].label}`}
        dates={file.dates}
        weeks={file.weeks}
        lines={lines}
        range={range}
        format={format}
        zeroBased={metric !== "wins"}
        isolated={comparing ? [] : isolated}
        lit={comparing ? new Set(available) : lit}
        emphasized={comparing ? null : favoriteTeam}
        hoverIndex={view.hoverDate ? nearestIndex(file.dates, view.hoverDate) : null}
        onHover={(i) => view.setHoverDate(i === null ? null : (file.dates[i] ?? null))}
        height={height}
      />
      <AsOf legend={legend} dates={daily.dates} />
      <div className={css.legend} role="group" aria-label={`Teams in ${title}. Tap to isolate.`}>
        {legend.map(({ row: line, last, current: quoted }) => (
          <button key={line.id} type="button" className={css.chip} data-old={!quoted} aria-pressed={view.isolated.includes(line.id)} data-favorite={line.id === favoriteTeam} onClick={() => view.toggleIsolated(line.id)}>
            <span className={css.swatch} style={lit.has(line.id) ? { background: line.color } : undefined} />
            {line.id}
            <span className={css.chipValue}>{format(last[1])}</span>
            {!quoted && <span className={css.chipDate}>{shortDate(daily.dates[last[0]]!)}</span>}
          </button>
        ))}
        {view.isolated.length > 0 && <ShowAll onClear={view.clearIsolated} />}
      </div>
    </Card>
  );
}
