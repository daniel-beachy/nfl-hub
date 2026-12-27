import { scaleLinear } from "d3-scale";
import { useRef, useState, type PointerEvent } from "react";
import { METRIC_BY_ID, type MetricId, type PositionGroup, type SeasonType } from "../../../../shared/players.ts";
import { formatMetric } from "../../lib/metrics.ts";
import { useAddress } from "../../lib/useAddress.ts";
import { Stepper, useWidth } from "../../ui/field/parts.tsx";
import { Card } from "../../ui/primitives.tsx";
import { Term } from "../../ui/Term.tsx";
import { GROUP_LABELS } from "./headline.ts";
import { isTotal, TREND_DEFAULT, trendMetrics, trendWeeks, usual, usualDigits, weekValue, type TrendSide } from "./trend.ts";
import css from "./Players.module.css";

// One number, week by week, as bars from zero, with the season's own figure as a dashed line.
// Two players stand side by side on one scale: the first in solid bars, the second in open ones.

const M = { top: 10, right: 6, bottom: 24, left: 52 };
const HEIGHT = 220;

export function Trend({ sides, type, group, onWeek }: { sides: readonly TrendSide[]; type: SeasonType; group: PositionGroup; onWeek: (week: number) => void }) {
  const [params, setParams] = useAddress();
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  const [chosen, setChosen] = useState<number | null>(null);
  const metrics = trendMetrics(sides);
  const weeks = trendWeeks(sides, type);
  const id = metrics.find((m) => m === params.get("trend")) ?? metrics.find((m) => m === TREND_DEFAULT[group]) ?? metrics[0];
  if (!id || !weeks.length) return null;
  const metric = METRIC_BY_ID[id];
  const setMetric = (m: MetricId) =>
    setParams((p) => {
      if (m === TREND_DEFAULT[group]) p.delete("trend");
      else p.set("trend", m);
      return p;
    }, { replace: true });

  const series = sides.map((s) => {
    const by = new Map(s.weeks.map((w) => [w.week, w]));
    return { ...s, at: (week: number) => by.get(week), value: (week: number) => weekValue(id, by.get(week)), usual: usual(id, s.season) };
  });
  const usualText = (v: number) => (isTotal(id) ? `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(usualDigits(id))} a game` : `${formatMetric(id, v)} over the ${type === "reg" ? "season" : "playoffs"}`);
  const values = series.flatMap((s) => [...s.weeks.flatMap((w) => weekValue(id, w) ?? []), ...(s.usual === null ? [] : [s.usual])]);
  const [lo, hi] = [Math.min(0, ...values), Math.max(0, ...values)];
  const innerW = Math.max(0, width - M.left - M.right);
  const innerH = HEIGHT - M.top - M.bottom;
  const y = scaleLinear().domain(lo === hi ? [0, 1] : [lo, hi]).nice(4).range([innerH, 0]);
  const band = innerW / weeks.length;
  const bar = Math.min(26, (band * 0.76) / series.length);
  const left = (i: number, k: number) => band * (i + 0.5) + (k - series.length / 2) * bar;
  // Every week has its number where there is room, otherwise every other one.
  const every = band >= 20 ? 1 : 2;
  const ticks = y.ticks(4).filter((t) => metric.decimals > 0 || Number.isInteger(t));

  const index = chosen === null ? -1 : weeks.indexOf(chosen);
  const press = (e: PointerEvent<SVGRectElement>) => {
    const b = e.currentTarget.getBoundingClientRect();
    setChosen(weeks[Math.max(0, Math.min(weeks.length - 1, Math.floor((e.clientX - b.left) / band)))]!);
  };
  const week = index < 0 ? null : chosen;
  const say = (s: (typeof series)[number], w: number) => {
    const g = s.at(w);
    const v = s.value(w);
    return { game: g && `${g.team} against ${g.opponent}`, value: v === undefined ? null : formatMetric(id, v) };
  };
  const groups = Object.entries(GROUP_LABELS).map(([g, label]) => ({ label, ids: metrics.filter((m) => METRIC_BY_ID[m].group === g) })).filter((g) => g.ids.length);

  return (
    <Card
      title="Week by week"
      actions={
        <label className={css.pick}>
          <span className="visually-hidden">Number to follow</span>
          <select value={id} onChange={(e) => setMetric(e.target.value as MetricId)}>
            {groups.map((g) => (
              <optgroup key={g.label} label={g.label}>
                {g.ids.map((m) => (
                  <option key={m} value={m}>
                    {METRIC_BY_ID[m].label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      }
    >
      <div className={css.trend}>
        <ul className={css.legend}>
          {series.map((s, k) => (
            <li key={s.id}>
              <span className={css.key} data-side={k} aria-hidden="true" />
              <b>{s.name}</b>
              {s.usual !== null && <span>{usualText(s.usual)}</span>}
            </li>
          ))}
        </ul>
        <div ref={box} style={{ height: HEIGHT }}>
          {width > 0 && (
            <svg width={width} height={HEIGHT} role="img" aria-label={`${metric.label} by week, ${series.map((s) => s.name).join(" and ")}. The numbers are in the table below.`}>
              <g transform={`translate(${M.left},${M.top})`}>
                {index >= 0 && <rect className={css.chosenWeek} x={band * index} width={band} height={innerH} />}
                {ticks.map((t) => (
                  <g key={t} transform={`translate(0,${y(t)})`}>
                    <line className={css.gridLine} data-zero={t === 0} x2={innerW} />
                    <text x={-8} dy="0.32em" textAnchor="end">
                      {formatMetric(id, t)}
                    </text>
                  </g>
                ))}
                {weeks.map((w, i) => (i % every === 0 ? <text key={w} x={band * (i + 0.5)} y={innerH + 17} textAnchor="middle">{w}</text> : null))}
                {series.map((s, k) => (
                  <g key={s.id} className={css.bars} data-side={k}>
                    {weeks.map((w, i) => {
                      const v = s.value(w);
                      if (v === undefined) return null;
                      // Zero is a number too: it gets a sliver, a week without one gets nothing.
                      const h = Math.max(2, Math.abs(y(v) - y(0)));
                      return <rect key={w} data-week={w} x={left(i, k) + 1} width={Math.max(2, bar - 2)} y={v < 0 ? y(0) : y(0) - h} height={h} />;
                    })}
                    {s.usual !== null && <line x2={innerW} y1={y(s.usual)} y2={y(s.usual)} />}
                  </g>
                ))}
                <rect width={innerW} height={innerH + M.bottom} fill="transparent" style={{ touchAction: "pan-y", cursor: "pointer" }} onClick={press} />
              </g>
            </svg>
          )}
        </div>
        <div className={css.readout}>
          <Stepper noun="week" index={index} count={weeks.length} onStep={(by) => setChosen(weeks[index < 0 ? (by > 0 ? 0 : weeks.length - 1) : (index + by + weeks.length) % weeks.length]!)} />
          <p role="status">
            {week !== null && (
              <>
                <b>Week {week}</b>
                {series.map((s) => {
                  const { game, value } = say(s, week);
                  return (
                    <span key={s.id}>
                      {series.length > 1 && `${s.name}: `}
                      {value === null ? (game ? `${game}, none` : "no game") : <>{game}, <b>{value}</b></>}
                    </span>
                  );
                })}
              </>
            )}
          </p>
          {week !== null && series.some((s) => s.at(week)) && (
            <button type="button" className={css.quiet} onClick={() => onWeek(week)}>
              Show week {week} on the field
            </button>
          )}
        </div>
        <p className={css.note}>
          <Term title={metric.label} text={metric.description}>
            {metric.label}
          </Term>{" "}
          in each game{type === "post" ? ", by nflverse's week number" : ""}. {series.length > 1 ? "The broken lines are " : "The dashed line is "}{isTotal(id) ? series.length > 1 ? "each one's average a game" : "the average a game" : series.length > 1 ? "each one's figure over all of them" : "the figure over all of them"}. A gap is a week without a game or without this number.
        </p>
        <details className={css.every}>
          <summary>The numbers by week</summary>
          <div className={css.scroll}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Week</th>
                  {series.map((s) => (
                    <th key={s.id} scope="col">{s.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weeks.map((w) => (
                  <tr key={w}>
                    <th scope="row">{w}</th>
                    {series.map((s) => {
                      const { game, value } = say(s, w);
                      return (
                        <td key={s.id}>
                          {value ?? "–"}
                          <small>{game ?? "No game"}</small>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    </Card>
  );
}
