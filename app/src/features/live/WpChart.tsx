import { scaleLinear } from "d3-scale";
import { area, line } from "d3-shape";
import { useId, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { GameView } from "../../lib/espn/timeshift.ts";
import { periodLabel } from "../../lib/periods.ts";
import { Card } from "../../ui/primitives.tsx";
import { playText, type Analysis, type PlayRow } from "./analysis.ts";
import { Explain } from "./Explain.tsx";
import css from "./Live.module.css";
import { useGameColors } from "./matchup.tsx";
import { useWidth } from "./parts.tsx";
import { storyOf } from "./story.ts";

// Home win probability over game time, shaded toward whichever team is ahead, with the
// biggest swings numbered and listed below as "What mattered" (plan 9.1). Tap or hover to
// read any play. A finished game opens with its story: how it went in a few sentences, the
// three plays that moved it most, and the line running on to the result.

const H = 190;
/** Plays listed for a finished game; five while it is on. */
const FINAL_SWINGS = 3;
const M = { top: 12, right: 12, bottom: 22, left: 40 };

export function WpChart({ view, analysis }: { view: GameView; analysis: Analysis }) {
  const [ref, width] = useWidth();
  const { colorOf } = useGameColors();
  const clip = useId().replace(/:/g, "");
  const [hover, setHover] = useState<number | null>(null);
  const pts = analysis.wp;
  const innerW = Math.max(0, width - M.left - M.right);
  const innerH = H - M.top - M.bottom;
  const x = scaleLinear().domain([0, analysis.length]).range([0, innerW]);
  const y = scaleLinear().domain([0, 1]).range([innerH, 0]);
  const story = storyOf(view, analysis);
  const swings = story ? analysis.swings.slice(0, FINAL_SWINGS) : analysis.swings;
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
    // Of several at one moment the last; and a few pixels of grace at the end of the line, so the result can be read.
    if (px >= x(pts.at(-1)!.elapsed) - 4) return setHover(pts.length - 1);
    for (let i = 0; i < pts.length; i++) if (Math.abs(x(pts[i]!.elapsed) - px) <= Math.abs(x(pts[best]!.elapsed) - px)) best = i;
    setHover(best);
  };
  // The arrow keys step from play to play, starting at the newest.
  const onKey = (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1, Home: -pts.length, End: pts.length }[e.key];
    if (by === undefined || !pts.length) return;
    e.preventDefault();
    setHover((i) => Math.min(pts.length - 1, Math.max(0, i === null ? pts.length - 1 : i + by)));
  };
  const h = hover !== null ? pts[hover] : undefined;

  return (
    <Card
      title={story ? (story.winner ? "How it was won" : "How it ended level") : <Explain stat="wp">Win probability</Explain>}
      actions={!story && last && <span className={css.meta}>{`${view.home} ${Math.round(last.wp * 100)}% · ${view.away} ${100 - Math.round(last.wp * 100)}%`}</span>}
    >
      {story && (
        <div className={css.story} data-testid="story">
          <p>
            <strong>{story.result}</strong> {story.lines.join(" ")}
          </p>
          {swings.length > 0 && <Swings view={view} swings={swings} title={<>The {swings.length === 1 ? "play" : `${swings.length} plays`} that moved it most</>} />}
          <h3 className={css.subTitle}>
            <Explain stat="wp">Win probability ({analysis.wpSource === "nflverse" ? "nflverse" : "ESPN"})</Explain>
          </h3>
        </div>
      )}
      <div ref={ref} className={css.wpChart} style={{ height: H }} data-testid="wp-chart" data-points={pts.length} tabIndex={0} role="group" aria-label="Win probability, play by play: use the left and right arrow keys" onKeyDown={onKey}>
        {width > 0 && (
          <svg width={width} height={H} role="img" aria-label={story ? `Win probability chart, ending ${story.winner ? `with ${story.winner} winning` : "level"}` : last ? `Win probability chart: ${view.home} ${Math.round(last.wp * 100)}% to win after the latest play shown` : "Win probability chart"}>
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
              <text x={-6} y={y(1)} dy="0.32em" textAnchor="end" className={css.axisTeam}>
                {view.home}
              </text>
              <text x={-6} y={y(0.5)} dy="0.32em" textAnchor="end" className={css.axis}>
                50%
              </text>
              <text x={-6} y={y(0)} dy="0.32em" textAnchor="end" className={css.axisTeam}>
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
              {view.status !== "final" && last && innerW - x(last.elapsed) > 110 && (
                <text x={(x(last.elapsed) + innerW) / 2} y={y(0.5) - 8} textAnchor="middle" className={css.axis}>
                  Still to play
                </text>
              )}
              <path d={shape(pts) ?? ""} fill={colorOf(view.home)} opacity={0.3} clipPath={`url(#${clip}top)`} />
              <path d={shape(pts) ?? ""} fill={colorOf(view.away)} opacity={0.3} clipPath={`url(#${clip}bottom)`} />
              <path d={path(pts) ?? ""} className={css.wpLine} />
              {placeMarkers(
                pts.filter((p) => swingIndex.has(p.row.play.id)).map((p) => ({ id: p.row.play.id, n: swingIndex.get(p.row.play.id)!, x: x(p.elapsed), y: y(p.wp) })),
                innerW,
                innerH,
              ).map((m) => (
                <g key={m.id} className={css.swing} data-swing={m.n}>
                  {(m.lx !== m.x || m.ly !== m.y) && <line x1={m.x} y1={m.y} x2={m.lx} y2={m.ly} className={css.leader} />}
                  <circle cx={m.x} cy={m.y} r={2.5} className={css.swingDot} />
                  <g transform={`translate(${m.lx},${m.ly})`}>
                    <circle r={8} />
                    <text dy="0.34em" textAnchor="middle">
                      {m.n}
                    </text>
                  </g>
                </g>
              ))}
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
              {periodLabel(h.row.play.period)} {h.row.play.clock} · {view.away} {h.row.play.awayScore}–{h.row.play.homeScore} {view.home} · {story && h === last ? (story.winner ? `${story.winner} won` : "a tie") : `${h.wp >= 0.5 ? view.home : view.away} ${Math.round(Math.max(h.wp, 1 - h.wp) * 100)}% to win`}
            </span>{" "}
            {playText(h.row.play)}
          </>
        ) : (
          <span className={css.meta}>Tap the chart, or use the arrow keys, to read any play.</span>
        )}
      </div>
      {!story && swings.length > 0 && <Swings view={view} swings={swings} title={<>What mattered: <Explain stat="wpa">biggest swings</Explain></>} />}
    </Card>
  );
}

/**
 * Numbered markers for the biggest swings, moved apart when they would overlap: each is
 * tried on its point, then above and below it, further each time, inside the plot.
 */
function placeMarkers(ms: { id: string; n: number; x: number; y: number }[], w: number, h: number) {
  const placed: (typeof ms[number] & { lx: number; ly: number })[] = [];
  const R = 9;
  for (const m of [...ms].sort((a, b) => a.n - b.n)) {
    const lx = Math.min(w - R, Math.max(R, m.x));
    let spot = { lx, ly: m.y };
    for (let k = 0; k < 9; k++) {
      const dy = k === 0 ? 0 : Math.ceil(k / 2) * 2 * R * (k % 2 ? -1 : 1);
      const ly = Math.min(h - R, Math.max(R, m.y + dy));
      if (placed.every((p) => Math.hypot(p.lx - lx, p.ly - ly) >= 2 * R)) {
        spot = { lx, ly };
        break;
      }
    }
    placed.push({ ...m, ...spot });
  }
  return placed;
}

function Swings({ view, swings, title }: { view: GameView; swings: PlayRow[]; title: ReactNode }) {
  return (
    <div className={css.swings}>
      <h3 className={css.subTitle}>{title}</h3>
      <ol className={css.list} data-testid="swings">
        {swings.map((r, i) => {
          const gainer = r.wpa! > 0 ? view.home : view.away;
          return (
            <li key={r.play.id} className={css.swingRow} data-play-ref={r.play.id}>
              <span className={css.swingNum}>{i + 1}</span>
              <span>
                <span className={css.meta}>
                  {periodLabel(r.play.period)} {r.play.clock}
                  {view.status === "final" && ` · ${view.away} ${r.play.awayScore}–${r.play.homeScore} ${view.home}`}
                </span>{" "}
                {playText(r.play)}
              </span>
              <span className={css.wpa}>
                {gainer} +{Math.abs(r.wpa! * 100).toFixed(0)}%
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
