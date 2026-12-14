import { scaleLinear } from "d3-scale";
import { area, line } from "d3-shape";
import { useId, useState, type PointerEvent } from "react";
import type { GameView } from "../../lib/espn/timeshift.ts";
import { Card } from "../../ui/primitives.tsx";
import { useTeamColors } from "../../ui/theme.ts";
import type { Analysis, PlayRow } from "./analysis.ts";
import { Explain } from "./Explain.tsx";
import css from "./Live.module.css";
import { useWidth } from "./parts.tsx";

// Home win probability over game time, shaded toward whichever team is ahead, with the
// biggest swings numbered and listed below as "What mattered" (plan 9.1). Tap or hover to
// read any play.

const H = 190;
const M = { top: 12, right: 12, bottom: 22, left: 40 };

const periodLabel = (p: number) => (p <= 4 ? `Q${p}` : p === 5 ? "OT" : `${p - 4}OT`);

export function WpChart({ view, analysis }: { view: GameView; analysis: Analysis }) {
  const [ref, width] = useWidth();
  const { colorOf } = useTeamColors();
  const clip = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const pts = analysis.wp;
  const innerW = Math.max(0, width - M.left - M.right);
  const innerH = H - M.top - M.bottom;
  const x = scaleLinear().domain([0, analysis.length]).range([0, innerW]);
  const y = scaleLinear().domain([0, 1]).range([innerH, 0]);
  const swings = analysis.swings;
  const swingIndex = new Map(swings.map((r, i) => [r.play.id, i + 1]));
  const last = pts.at(-1);

  const shape = area<(typeof pts)[number]>()
    .x((p) => x(p.elapsed))
    .y0(y(0.5))
    .y1((p) => y(p.wp));
  const path = line<(typeof pts)[number]>()
    .x((p) => x(p.elapsed))
    .y((p) => y(p.wp));
  const bounds = Array.from({ length: analysis.periods + 1 }, (_, i) => (i <= 4 ? i * 900 : 3600 + analysis.ot * (i - 4)));

  const onPointer = (e: PointerEvent<SVGRectElement>) => {
    if (!pts.length) return;
    const px = e.clientX - e.currentTarget.getBoundingClientRect().left;
    let best = 0;
    for (let i = 0; i < pts.length; i++) if (Math.abs(x(pts[i]!.elapsed) - px) < Math.abs(x(pts[best]!.elapsed) - px)) best = i;
    setHover(best);
  };
  const h = hover !== null ? pts[hover] : undefined;

  return (
    <Card
      title={
        <>
          <Explain stat="wp">Win probability</Explain>
        </>
      }
      actions={last && <span className={css.meta}>{`${view.home} ${Math.round(last.wp * 100)}% · ${view.away} ${100 - Math.round(last.wp * 100)}%`}</span>}
    >
      <div ref={ref} className={css.wpChart} style={{ height: H }} data-testid="wp-chart" data-points={pts.length}>
        {width > 0 && (
          <svg width={width} height={H} role="img" aria-label={last ? `Win probability chart: ${view.home} ${Math.round(last.wp * 100)}% after the latest play` : "Win probability chart"}>
            <defs>
              <clipPath id={`${clip}top`}>
                <rect x={0} y={0} width={innerW} height={y(0.5)} />
              </clipPath>
              <clipPath id={`${clip}bottom`}>
                <rect x={0} y={y(0.5)} width={innerW} height={innerH - y(0.5)} />
              </clipPath>
            </defs>
            <g transform={`translate(${M.left},${M.top})`}>
              {[0, 0.25, 0.5, 0.75, 1].map((t) => (
                <line key={t} x2={innerW} y1={y(t)} y2={y(t)} className={t === 0.5 ? css.mid : css.gridLine} />
              ))}
              <text x={-6} y={y(1)} dy="0.32em" textAnchor="end" className={css.axis} fill={colorOf(view.home)}>
                {view.home}
              </text>
              <text x={-6} y={y(0.5)} dy="0.32em" textAnchor="end" className={css.axis}>
                50%
              </text>
              <text x={-6} y={y(0)} dy="0.32em" textAnchor="end" className={css.axis} fill={colorOf(view.away)}>
                {view.away}
              </text>
              {bounds.slice(1, -1).map((b) => (
                <line key={b} x1={x(b)} x2={x(b)} y2={innerH} className={css.gridLine} />
              ))}
              {bounds.slice(0, -1).map((b, i) => (
                <text key={b} x={x((b + bounds[i + 1]!) / 2)} y={innerH + 16} textAnchor="middle" className={css.axis}>
                  {periodLabel(i + 1)}
                </text>
              ))}
              <path d={shape(pts) ?? ""} fill={colorOf(view.home)} opacity={0.3} clipPath={`url(#${clip}top)`} />
              <path d={shape(pts) ?? ""} fill={colorOf(view.away)} opacity={0.3} clipPath={`url(#${clip}bottom)`} />
              <path d={path(pts) ?? ""} className={css.wpLine} />
              {pts.map((p) => {
                const n = swingIndex.get(p.row.play.id);
                return (
                  n && (
                    <g key={p.row.play.id} transform={`translate(${x(p.elapsed)},${y(p.wp)})`} className={css.swing} data-swing={n}>
                      <circle r={8} />
                      <text dy="0.34em" textAnchor="middle">
                        {n}
                      </text>
                    </g>
                  )
                );
              })}
              {h && (
                <g pointerEvents="none">
                  <line x1={x(h.elapsed)} x2={x(h.elapsed)} y2={innerH} className={css.rule} />
                  <circle cx={x(h.elapsed)} cy={y(h.wp)} r={4} className={css.hoverDot} />
                </g>
              )}
              <rect width={innerW} height={innerH} fill="transparent" style={{ touchAction: "pan-y" }} onPointerDown={onPointer} onPointerMove={onPointer} onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)} />
            </g>
          </svg>
        )}
      </div>
      <div className={css.wpRead} role="status">
        {h ? (
          <>
            <span className={css.meta}>
              Q{h.row.play.period} {h.row.play.clock} · {view.home} {Math.round(h.wp * 100)}%
            </span>{" "}
            {h.row.play.text || h.row.play.type}
          </>
        ) : (
          <span className={css.meta}>Tap the chart to read any play.</span>
        )}
      </div>
      {swings.length > 0 && <Swings view={view} swings={swings} />}
    </Card>
  );
}

function Swings({ view, swings }: { view: GameView; swings: PlayRow[] }) {
  const { colorOf } = useTeamColors();
  return (
    <div className={css.swings}>
      <h3 className={css.subTitle}>
        What mattered: <Explain stat="wpa">biggest swings</Explain>
      </h3>
      <ol className={css.list} data-testid="swings">
        {swings.map((r, i) => {
          const gainer = r.wpa! > 0 ? view.home : view.away;
          return (
            <li key={r.play.id} className={css.swingRow} data-play-ref={r.play.id}>
              <span className={css.swingNum}>{i + 1}</span>
              <span>
                <span className={css.meta}>
                  Q{r.play.period} {r.play.clock}
                </span>{" "}
                {r.play.text || r.play.type}
              </span>
              <span className={css.wpa} style={{ color: colorOf(gainer) }}>
                {gainer} +{Math.abs(r.wpa! * 100).toFixed(0)}%
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
