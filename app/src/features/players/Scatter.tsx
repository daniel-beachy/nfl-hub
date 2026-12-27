import { scaleLinear } from "d3-scale";
import { useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { METRIC_BY_ID, type LeaderTable, type MetricId, type PositionGroup } from "../../../../shared/players.ts";
import { formatMetric } from "../../lib/metrics.ts";
import { useAddress } from "../../lib/useAddress.ts";
import { usePrefs } from "../../lib/prefs.ts";
import { reachOf, Stepper, useWidth } from "../../ui/field/parts.tsx";
import { Card, Notice } from "../../ui/primitives.tsx";
import { Term } from "../../ui/Term.tsx";
import { GROUP_LABELS } from "./headline.ts";
import { formatAverage } from "./leaders.ts";
import { axisMetrics, DEFAULT_AXES, goodEnd, overlaps, placeNames, plotOf, readAxes, tickText, type Box, type Dot } from "./scatter.ts";
import shared from "./Players.module.css";
import css from "./Leaders.module.css";

// Two numbers against each other: a dot for each qualified player, lines at the averages,
// names on the ones farthest from them. Any dot can be tapped, or stepped to, for its player.

const FONT = 12;
/** A name's width in the page's own font; a guess where there is no canvas. */
let pen: CanvasRenderingContext2D | null | undefined;
function textWidth(text: string): number {
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return text.length * FONT * 0.6;
  pen.font = `600 ${FONT}px ${getComputedStyle(document.body).fontFamily}`;
  return pen.measureText(text).width + 2;
}

function scale(values: readonly number[], range: [number, number]) {
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  const pad = (hi - lo) * 0.06 || Math.abs(lo) * 0.1 || 1;
  return scaleLinear().domain([lo - pad, hi + pad]).range(range);
}

function Axis({ label, value, groups, onChange }: { label: string; value: MetricId; groups: ReturnType<typeof axisMetrics>; onChange: (id: MetricId) => void }) {
  return (
    <label className={shared.pick}>
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as MetricId)}>
        {groups.map((g) => (
          <optgroup key={g.group} label={GROUP_LABELS[g.group]}>
            {g.ids.map((id) => (
              <option key={id} value={id}>
                {METRIC_BY_ID[id].label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

export function Scatter({ table, group, plural, query, note }: { table: LeaderTable; group: PositionGroup; plural: string; /** For links to a player. */ query: string; note: ReactNode }) {
  const [params, setParams] = useAddress();
  const groups = useMemo(() => axisMetrics(group, table.rows), [group, table]);
  const axes = readAxes(params, group, table.rows);
  if (!axes) return <Notice title={`Too few ${plural} have played enough yet`}>The table can list all of them.</Notice>;
  const set = (key: "x" | "y") => (id: MetricId) =>
    setParams((p) => {
      if (id === DEFAULT_AXES[group][key]) p.delete(key);
      else p.set(key, id);
      return p;
    }, { replace: true });
  return (
    <Card title={`${METRIC_BY_ID[axes.y].label} against ${METRIC_BY_ID[axes.x].label.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase())}`}>
      <div className={css.axes}>
        <Axis label="Up" value={axes.y} groups={groups} onChange={set("y")} />
        <Axis label="Across" value={axes.x} groups={groups} onChange={set("x")} />
      </div>
      <Chart key={group} table={table} group={group} plural={plural} x={axes.x} y={axes.y} query={query} />
      <div className={shared.note}>{note}</div>
    </Card>
  );
}

function Chart({ table, group, plural, x, y, query }: { table: LeaderTable; group: PositionGroup; plural: string; x: MetricId; y: MetricId; query: string }) {
  const { favoriteTeam } = usePrefs();
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);
  // The player being read stays when an axis changes.
  const [chosen, setChosen] = useState<string | null>(null);
  const hovering = useRef(false);
  const { dots, without, average } = useMemo(() => plotOf(table.rows, group, { x, y }), [table, group, x, y]);

  const small = width < 560;
  const height = small ? 400 : 540;
  const m = { top: 8, right: 20, bottom: 44, left: small ? 48 : 58 };
  const [w, h] = [Math.max(1, width - m.left - m.right), height - m.top - m.bottom];
  const radius = small ? 4.5 : 5;

  const drawn = useMemo(() => {
    if (!width || !dots.length) return null;
    const sx = scale([...dots.map((d) => d.x), average.x], [0, w]);
    const sy = scale([...dots.map((d) => d.y), average.y], [h, 0]);
    const whole = (id: MetricId) => (t: number) => METRIC_BY_ID[id].decimals > 0 || Number.isInteger(t);
    const at = dots.map((d) => ({ dot: d, x: sx(d.x), y: sy(d.y) }));
    const area: Box = { x0: 2, y0: 2, x1: w - 2, y1: h - 2 };
    // What the lines say, at their ends, clear of the dots where there is a clear end.
    const ax = `Average ${formatAverage(x, average.x)}`;
    const ay = `Average ${formatAverage(y, average.y)}`;
    const [lx, ly] = [sx(average.x), sy(average.y)];
    const free = (spots: Box[], taken: readonly Box[] = []) => spots.find((b) => b.x0 >= 0 && b.x1 <= w && ![...at.map((p): Box => ({ x0: p.x - radius, y0: p.y - radius, x1: p.x + radius, y1: p.y + radius })), ...taken].some((o) => overlaps(b, o))) ?? spots.find((b) => b.x0 >= 0 && b.x1 <= w) ?? spots[0]!;
    const [wx, wy] = [textWidth(ax), textWidth(ay)];
    const spotsX = [h - 17, 3].flatMap((top) => [lx + 5, lx - wx - 5].map((left): Box => ({ x0: left, y0: top, x1: left + wx, y1: top + 15 })));
    const boxX = free(spotsX);
    const spotsY = [w - wy - 3, 3].flatMap((left) => [ly - 18, ly + 3].map((top): Box => ({ x0: left, y0: top, x1: left + wy, y1: top + 15 })));
    const boxY = free(spotsY, [boxX]);
    const names = placeNames(at.map((p) => ({ id: p.dot.row.id, x: p.x, y: p.y, text: p.dot.short, rank: p.dot.far })), {
      area, radius, height: 15, max: Math.max(6, Math.min(30, Math.round((w * h) / 8_500))), taken: [boxX, boxY], width: textWidth,
    });
    return { sx, sy, at, names, lx, ly, ax, ay, boxX, boxY, tx: sx.ticks(small ? 4 : 8).filter(whole(x)), ty: sy.ticks(6).filter(whole(y)) };
  }, [width, small, w, h, radius, dots, average, x, y]);

  // Two whole numbers put many men on one spot; the note says how many dots can't be seen.
  const hiddenDots = dots.length - new Set(dots.map((d) => `${d.x}|${d.y}`)).size;

  const index = chosen === null ? -1 : dots.findIndex((d) => d.row.id === chosen);
  const active: Dot | null = dots[index] ?? null;
  const spot = drawn && active && drawn.at.find((p) => p.dot === active);
  // The chosen player's whole name, where it covers no dot if there is such a place; other names make room for it.
  const label = spot && active && (() => {
    const wide = (textWidth(active.row.name) * 13) / FONT + 6;
    const mid = Math.max(0, Math.min(w - wide, spot.x - wide / 2));
    const spots = [[mid, spot.y - 27], [mid, spot.y + 11], [spot.x + 11, spot.y - 8], [spot.x - 11 - wide, spot.y - 8]]
      .map(([x0, y0]): Box => ({ x0: x0!, y0: y0!, x1: x0! + wide, y1: y0! + 17 }))
      .filter((b) => b.x0 >= 0 && b.x1 <= w && b.y0 >= 0 && b.y1 <= h);
    const covers = (b: Box) => drawn.at.some((p) => p !== spot && overlaps(b, { x0: p.x - radius, y0: p.y - radius, x1: p.x + radius, y1: p.y + radius }));
    return spots.find((b) => !covers(b)) ?? spots[0]!;
  })();
  const pressed = (e: PointerEvent, reach: number): string | null => {
    if (!drawn) return null;
    const b = e.currentTarget.getBoundingClientRect();
    const [px, py] = [e.clientX - b.left, e.clientY - b.top];
    const onName = drawn.names.find(({ box: n }) => px >= n.x0 && px <= n.x1 && py >= n.y0 && py <= n.y1);
    let best: { id: string; d: number } | null = onName ? { id: onName.id, d: 0 } : null;
    for (const p of drawn.at) {
      const d = Math.hypot(p.x - px, p.y - py);
      if (d <= reach && (!best || d < best.d)) best = { id: p.dot.row.id, d };
    }
    return best?.id ?? null;
  };
  const say = (id: MetricId, v: number) => `${METRIC_BY_ID[id].label} ${formatMetric(id, v)}`;
  const [xText, yText] = drawn ? [tickText(x, drawn.tx), tickText(y, drawn.ty)] : [[], []];
  const mine = dots.filter((d) => d.row.team === favoriteTeam);

  return (
    <>
      <div ref={box} className={css.plot} style={{ height }}>
        {!dots.length && <Notice title={`Nobody has both numbers`}>Choose another one.</Notice>}
        {drawn && (
          <svg width={width} height={height} role="img" aria-label={`${dots.length} qualified ${plural}, ${METRIC_BY_ID[y].label} up and ${METRIC_BY_ID[x].label} across. The numbers are in the table below.`}>
            <g transform={`translate(${m.left},${m.top})`}>
              {drawn.ty.map((t, i) => (
                <g key={t} transform={`translate(0,${drawn.sy(t)})`}>
                  <line className={css.grid} x2={w} />
                  <text x={-8} dy="0.32em" textAnchor="end">{yText[i]}</text>
                </g>
              ))}
              {drawn.tx.map((t, i) => (
                <g key={t} transform={`translate(${drawn.sx(t)},0)`}>
                  <line className={css.grid} y2={h} />
                  <text y={h + 17} textAnchor="middle">{xText[i]}</text>
                </g>
              ))}
              <text className={css.axisName} x={w / 2} y={h + 37} textAnchor="middle">{METRIC_BY_ID[x].label}{goodEnd(x)}</text>
              <line className={css.average} x1={drawn.lx} x2={drawn.lx} y2={h} />
              <line className={css.average} y1={drawn.ly} y2={drawn.ly} x2={w} />
              {[...drawn.at].sort((a, b) => Number(a.dot.row.team === favoriteTeam) - Number(b.dot.row.team === favoriteTeam)).map((p) => (
                <circle key={p.dot.row.id} className={css.dot} data-player={p.dot.row.id} data-favorite={p.dot.row.team === favoriteTeam} cx={p.x} cy={p.y} r={radius} />
              ))}
              {[[drawn.ax, drawn.boxX] as const, [drawn.ay, drawn.boxY] as const].map(([text, b], i) => (
                <text key={i} className={css.averageText} x={b.x0} y={b.y0 + 11}>{text}</text>
              ))}
              {drawn.names.map(({ id, box: b }) => (id === chosen || (label && overlaps(b, label)) ? null : <text key={id} className={css.dotName} data-name={id} x={b.x0} y={b.y0 + 11.5}>{dots.find((d) => d.row.id === id)!.short}</text>))}
              {spot && label && active && (
                <g aria-hidden="true">
                  <circle className={css.chosen} cx={spot.x} cy={spot.y} r={radius + 3} />
                  <text className={css.chosenName} x={(label.x0 + label.x1) / 2} y={label.y0 + 13} textAnchor="middle">{active.row.name}</text>
                </g>
              )}
              <rect
                width={w} height={h} fill="transparent" style={{ cursor: "pointer" }}
                onClick={(e) => {
                  hovering.current = false;
                  setChosen(pressed(e as unknown as PointerEvent, reachOf(e as unknown as PointerEvent)));
                }}
                onPointerMove={(e) => {
                  const id = e.pointerType === "mouse" ? pressed(e, 10) : null;
                  if (id === null || id === chosen) return;
                  hovering.current = true;
                  setChosen(id);
                }}
                onPointerLeave={() => {
                  // One found by hovering stays to be read and opened; leaving only ends the hover.
                  hovering.current = false;
                }}
              />
            </g>
          </svg>
        )}
      </div>
      <div className={shared.readout}>
        <Stepper noun="player" index={index} count={dots.length} onStep={(by) => setChosen(dots[index < 0 ? (by > 0 ? 0 : dots.length - 1) : (index + by + dots.length) % dots.length]!.row.id)} />
        <p role="status">
          {active && (
            <>
              <b>{active.row.name}, {active.row.team}</b>
              <span>{say(y, active.y)}</span>
              <span>{say(x, active.x)}</span>
            </>
          )}
        </p>
        {active && <Link to={`/players/${active.row.id}${query}`}>Open {active.row.name}</Link>}
      </div>
      <p className={shared.note}>
        A dot for each of {dots.length} qualified {plural}; names on those farthest from the average, as many as fit. The dashed lines are the averages of <Term title={METRIC_BY_ID[y].label} text={METRIC_BY_ID[y].description}>{METRIC_BY_ID[y].label}</Term> and <Term title={METRIC_BY_ID[x].label} text={METRIC_BY_ID[x].description}>{METRIC_BY_ID[x].label}</Term>.
        {hiddenDots > 0 && ` ${hiddenDots} of them ${hiddenDots === 1 ? "lies" : "lie"} under another at the same two numbers: the arrows and the table reach everyone.`}
        {mine.length > 0 && ` A ring marks ${favoriteTeam}: ${mine.map((d) => d.row.name).join(", ")}.`}
        {without.length > 0 && ` Without one of the two numbers, and not shown: ${without.map((r) => r.name).join(", ")}.`}
      </p>
      <details className={shared.every}>
        <summary>The numbers, by {METRIC_BY_ID[y].label}</summary>
        <div className={shared.scroll}>
          <table>
            <thead>
              <tr>
                <th scope="col">Player</th>
                <th scope="col">{METRIC_BY_ID[y].label}</th>
                <th scope="col">{METRIC_BY_ID[x].label}</th>
              </tr>
            </thead>
            <tbody>
              {dots.map((d) => (
                <tr key={d.row.id}>
                  <th scope="row"><Link to={`/players/${d.row.id}${query}`}>{d.row.name}</Link></th>
                  <td>{formatMetric(y, d.y)}</td>
                  <td>{formatMetric(x, d.x)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
