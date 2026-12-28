import { useState, type ReactNode } from "react";
import type { GameView } from "../../lib/espn/timeshift.ts";
import { periodLabel } from "../../lib/periods.ts";
import { along, END_ZONE, fromLeft, paintedNumber } from "../../ui/field/geometry.ts";
import { Badge, Card } from "../../ui/primitives.tsx";
import { useTeamColors } from "../../ui/theme.ts";
import { playText, signed, type Analysis, type DriveRow } from "./analysis.ts";
import { DRIVE_KINDS, driveKind, resultText } from "./drives.ts";
import { TeamChip } from "./GameTables.tsx";
import css from "./Live.module.css";
import { useWidth } from "./parts.tsx";

// Every drive on one real field (L3 of docs/cruise-queue.md): the away team goes right, the
// home team left, so a punt and the next drive line up. Newest first while the game is on,
// from kickoff once it is over. Drawn from the delayed view only (plan 9.3): the drive in
// progress has no result, and the plays under a drive are those the viewer has reached.

const TENS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
const share = (yard: number) => `${along(yard) * 100}%`;

/** The turf behind one row: end zones in the teams' colors and a line every ten yards. */
function Turf({ view, className, children }: { view: GameView; className?: string; children?: ReactNode }) {
  const { colorOf } = useTeamColors();
  return (
    <div className={`${css.driveTurf} ${className ?? ""}`} aria-hidden="true">
      <svg>
        <rect x="0" y="0" width={share(0)} height="100%" fill={colorOf(view.away)} opacity="0.4" />
        <rect x={share(100)} y="0" width={share(0)} height="100%" fill={colorOf(view.home)} opacity="0.4" />
        {TENS.map((y) => (
          <line key={y} x1={share(y)} x2={share(y)} y1="0" y2="100%" data-strong={y === 0 || y === 50 || y === 100} />
        ))}
      </svg>
      {children}
    </div>
  );
}

function Bar({ row, right }: { row: DriveRow; right: boolean }) {
  if (row.from === null) return null;
  const kind = driveKind(row.drive);
  const color = kind === "open" ? "var(--accent)" : DRIVE_KINDS[kind].color;
  const a = fromLeft(row.from, right);
  const b = fromLeft(row.to ?? row.from, right);
  const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
  // The tip points the way the ball went, which for a drive that lost yards is backwards.
  const ahead = b === a ? right : b > a;
  return (
    <>
      <span className={css.driveBar} data-from={a} data-to={b} style={{ left: share(lo), width: `${((hi - lo) / 120) * 100}%`, background: color }} />
      <span className={css.driveStart} style={{ left: share(a) }} />
      {b !== a && <span className={css.driveTip} style={ahead ? { left: share(b), marginLeft: "-0.35rem", borderLeftColor: color, borderRightWidth: 0 } : { left: share(b), marginLeft: "-0.15rem", borderRightColor: color, borderLeftWidth: 0 }} />}
    </>
  );
}

export function Drives({ view, analysis }: { view: GameView; analysis: Analysis }) {
  const [open, setOpen] = useState<string | null>(null);
  const [ref, width] = useWidth();
  const final = view.status === "final";
  const drives = final ? analysis.drives : [...analysis.drives].reverse();
  const wide = width >= 420;
  const numbers = !wide ? [20, 50, 80] : [10, 20, 30, 40, 50, 60, 70, 80, 90];
  const rowOf = new Map(analysis.rows.map((r) => [r.play.id, r]));
  return (
    <Card title="Drives" flush>
      <p className={`${css.meta} ${css.panelNote}`}>
        {view.away} goes right, {view.home} goes left. {final ? "From kickoff down." : "Newest first."} Tap a drive for its plays.
      </p>
      <div className={css.driveKey}>
        {Object.values(DRIVE_KINDS).map((k) => (
          <span key={k.label}>
            <i style={{ background: k.color }} />
            {k.label}
          </span>
        ))}
      </div>
      <div ref={ref} className={css.driveField} data-wide={wide}>
        <div className={css.driveRow} aria-hidden="true">
          <span />
          <Turf view={view} className={css.driveEnds}>
            <span style={{ left: share(-END_ZONE / 2) }}>
              <b>{view.away}</b>
            </span>
            {numbers.map((y) => (
              <span key={y} style={{ left: share(y) }}>
                {paintedNumber(y)}
              </span>
            ))}
            <span style={{ left: share(100 + END_ZONE / 2) }}>
              <b>{view.home}</b>
            </span>
          </Turf>
          <span />
        </div>
        <ol className={css.list} data-testid="drives">
          {drives.map((row) => {
            const { drive, from, to, snaps } = row;
            const first = drive.plays[0]!;
            const last = drive.plays.at(-1)!;
            const kind = driveKind(drive);
            const right = drive.team !== view.home;
            const expanded = open === drive.id;
            const gained = from !== null && to !== null ? to - from : null;
            return (
              <li key={drive.id} data-drive={drive.id} data-over={drive.over} data-kind={kind}>
                <button type="button" className={css.driveRow} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : drive.id)}>
                  <span className={css.driveCell}>
                    <TeamChip team={drive.team} />
                    <span className={`${css.meta} ${css.driveTime}`}>
                      {periodLabel(first.period)} {first.clock}
                    </span>
                  </span>
                  <Turf view={view}>
                    <Bar row={row} right={right} />
                  </Turf>
                  <span className={css.driveCell}>
                    {drive.over ? <strong data-lost={kind === "none"}>{resultText(drive.result)}</strong> : final ? null : <Badge tone="ok">In progress</Badge>}
                    <span className={css.meta}>
                      {wide && (drive.over && drive.description ? `${drive.description.replace(/, [\d:]+$/, "").replace(/ yards?$/, " yds")} · ` : `${snaps} ${snaps === 1 ? "play" : "plays"}${gained === null ? "" : `, ${gained} yds`} · `)}
                      <span aria-label={`${view.away} ${last.awayScore}, ${view.home} ${last.homeScore}`}>
                        {last.awayScore}–{last.homeScore}
                      </span>
                    </span>
                  </span>
                </button>
                {expanded && (
                  <ol className={css.drivePlays}>
                    {drive.plays.map((p) => {
                      const r = rowOf.get(p.id);
                      return (
                        <li key={p.id} data-play-ref={p.id}>
                          <span className={css.meta}>
                            {periodLabel(p.period)} {p.clock}
                            {r && r.kind !== "none" && p.start.text ? ` · ${p.start.text}` : ""}
                            {r && r.kind !== "none" && p.start.possessionText ? ` at ${p.start.possessionText}` : ""}
                          </span>
                          {r?.epa != null ? <span className={css.epa}>{signed(r.epa, 1)} EPA</span> : <span />}
                          <span className={p.scoring ? css.playScoring : undefined}>{playText(p)}</span>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </Card>
  );
}
