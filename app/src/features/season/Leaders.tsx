import { useEffect, useState } from "react";
import { Link } from "react-router";
import { LEADER_CATEGORIES, seasonLeadersSchema, type LeaderCategoryId, type SeasonLeaders } from "../../../../shared/leaders.ts";
import { loadData, type Loaded } from "../../lib/data.ts";
import { usePrefs } from "../../lib/prefs.ts";
import { ShowAll } from "../../ui/chart/legend.tsx";
import { followed, SOURCE_INFO } from "../../ui/chart/model.ts";
import { TimeSeriesChart } from "../../ui/chart/TimeSeriesChart.tsx";
import { useChartView } from "../../ui/chart/useChartView.ts";
import { Card, Grid, Notice } from "../../ui/primitives.tsx";
import { playerColors, teamColor } from "../../ui/theme.ts";
import chartCss from "../../ui/chart/TeamMetricChart.module.css";
import { usePlayerLinks } from "../players/links.ts";
import css from "./Leaders.module.css";

// Stat leaders (plan 8.1, M1-8): the top 10 per category as cards, and one category's
// running totals week by week as a race chart. Regular season, from nflverse, so every
// season since 2020 is real (docs/DATA-CONTRACT.md section 7).

const formatter = (decimals: number) => (v: number) => (decimals ? v.toFixed(decimals) : Math.round(v).toLocaleString());

function Race({ data }: { data: SeasonLeaders }) {
  const { theme, favoriteTeam } = usePrefs();
  const view = useChartView();
  const present = LEADER_CATEGORIES.filter((c) => (data.categories[c.id]?.length ?? 0) > 1);
  const [chosen, setChosen] = useState<LeaderCategoryId>("passingYards");
  const cat = present.find((c) => c.id === chosen) ?? present[0];
  if (!cat || data.weeks.length === 0) return null;
  const leaders = data.categories[cat.id]!;
  const neutral = SOURCE_INFO.consensus.color[theme === "dark" ? 0 : 1];
  const format = formatter(cat.decimals);
  const colors = playerColors(leaders.map((l) => l.team), theme, neutral);
  const lines = leaders.map((l, i) => ({ id: l.playerId, label: l.name.split(" ").slice(1).join(" ") || l.name, color: colors[i]!, values: l.cumulative }));
  const fav = leaders.find((l) => l.team === favoriteTeam && favoriteTeam !== null)?.playerId ?? null;
  const lit = followed(lines, 0, data.weeks.length - 1, view.isolated, fav);
  return (
    <Card
      title="Season race"
      actions={
        <label className={css.select}>
          <span>Stat</span>
          <select value={cat.id} onChange={(e) => (setChosen(e.target.value as LeaderCategoryId), view.clearIsolated())}>
            {present.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      }
    >
      <TimeSeriesChart
        label={`${cat.label}, running total of this season's top 10`}
        dates={data.dates}
        weeks={data.weeks}
        lines={lines}
        range={[0, data.weeks.length - 1]}
        format={format}
        isolated={view.isolated}
        emphasized={fav}
        hoverIndex={view.hoverDate ? Math.max(0, data.dates.indexOf(view.hoverDate)) : null}
        onHover={(i) => view.setHoverDate(i === null ? null : (data.dates[i] ?? null))}
        zeroBased={!cat.id.endsWith("Epa")}
      />
      <div className={chartCss.legend} role="group" aria-label={`Players in the ${cat.label} race. Tap to isolate.`}>
        {leaders.map((l, i) => (
          <button key={l.playerId} type="button" className={chartCss.chip} aria-pressed={view.isolated.includes(l.playerId)} onClick={() => view.toggleIsolated(l.playerId)}>
            <span className={chartCss.swatch} style={lit.has(l.playerId) ? { background: colors[i] } : undefined} />
            {l.name}
            <span className={chartCss.chipValue}>{format(l.total)}</span>
          </button>
        ))}
        {view.isolated.length > 0 && <ShowAll onClear={view.clearIsolated} />}
      </div>
    </Card>
  );
}

function Lists({ data }: { data: SeasonLeaders }) {
  const { byId } = usePlayerLinks(data.season);
  const { theme, favoriteTeam } = usePrefs();
  return (
    <Grid min={20}>
      {LEADER_CATEGORIES.filter((c) => (data.categories[c.id]?.length ?? 0) > 0).map((c) => {
        const format = formatter(c.decimals);
        const totals = data.categories[c.id]!.map((l) => format(l.total));
        return (
          <Card key={c.id} title={c.label}>
            <ol className={css.list} data-category={c.id}>
              {data.categories[c.id]!.map((l, i) => (
                <li key={l.playerId} data-rank={totals.indexOf(totals[i]!) + 1} data-favorite={l.team !== null && l.team === favoriteTeam}>
                  <span className={css.swatch} style={l.team ? { background: teamColor(l.team, theme) } : undefined} />
                  <span className={css.name}>{byId(l.playerId) ? <Link to={byId(l.playerId)!}>{l.name}</Link> : l.name}</span>
                  <span className={css.meta}>
                    {l.team ?? ""} {l.position ?? ""}
                  </span>
                  <span className={css.total}>{totals[i]}</span>
                </li>
              ))}
            </ol>
          </Card>
        );
      })}
    </Grid>
  );
}

/** Every night game is over by then, on the day after it (UTC). */
const NIGHT_OVER_HOURS = 24 + 6;

/**
 * Whether the numbers were made before the last week's last game had ended. `dates` are each week's
 * last game day in the US, and nflverse's own time says how new the numbers are: our file can be
 * from Tuesday 00:30 UTC, before Monday's kickoff.
 */
export function weekUnderWay(data: Pick<SeasonLeaders, "dates" | "sourceUpdatedAt" | "generatedAt">): boolean {
  const last = data.dates.at(-1);
  if (!last) return false;
  const asOf = Date.parse(data.sourceUpdatedAt);
  return (Number.isNaN(asOf) ? Date.parse(data.generatedAt) : asOf) < Date.parse(`${last}T00:00:00Z`) + NIGHT_OVER_HOURS * 3_600_000;
}

export function Leaders({ season }: { season: number }) {
  const [file, setFile] = useState<Loaded<SeasonLeaders> | null>(null);
  useEffect(() => {
    let live = true;
    void loadData(`season/${season}/leaders.json`, seasonLeadersSchema).then((r) => live && setFile(r));
    return () => void (live = false);
  }, [season]);

  if (file === null) return <Notice title="Loading…" />;
  if (file.state !== "ok") return <Notice tone="bad" title="Stat leaders could not be loaded">{file.state === "missing" ? `Leaders for ${season} have not been published yet.` : file.message}</Notice>;
  const data = file.data;
  const underWay = weekUnderWay(data);
  return (
    <div className={css.stack}>
      <p className={css.note}>
        Regular season{data.weeks.length ? `, ${underWay ? "with the games of" : "through"} week ${data.weeks.at(-1)}${underWay ? " played so far" : ""}` : ""}. From nflverse player stats.
      </p>
      <Race data={data} />
      <Lists data={data} />
    </div>
  );
}
