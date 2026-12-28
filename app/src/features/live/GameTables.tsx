import { useMemo, useState, type ReactNode } from "react";
import { Link } from "react-router";
import type { TeamId } from "../../../../shared/teams.ts";
import type { BoxPlayerGroup } from "../../lib/espn/game.ts";
import type { GameView } from "../../lib/espn/timeshift.ts";
import { periodLabel } from "../../lib/periods.ts";
import { Badge, Card, Notice, Segmented } from "../../ui/primitives.tsx";
import { useTeamColors } from "../../ui/theme.ts";
import { usePlayerLinks, type PlayerLinks } from "../players/links.ts";
import { pct, playerEpa, playText, signed, type Analysis, type PlayRow, type TeamSummary } from "./analysis.ts";
import { Explain } from "./Explain.tsx";
import type { StatId } from "./explainers.ts";
import { seasonOf } from "./parts.tsx";
import css from "./Live.module.css";

// The game page's lists and tables (plan 9.1): play feed, drives, team comparison and box
// score. All from the delayed view and its analysis.

const FEED_PAGE = 25;
type Filter = "all" | "big" | "scoring";

const isBig = (r: PlayRow) => r.play.scoring || r.play.turnover || r.giveaways.length > 0 || r.explosive || (r.wpa !== null && Math.abs(r.wpa) >= 0.05);

function TeamChip({ team }: { team: TeamId | null }) {
  const { colorOf } = useTeamColors();
  if (!team) return null;
  return (
    <span className={css.teamChip} style={{ borderColor: colorOf(team) }}>
      {team}
    </span>
  );
}

export function PlayFeed({ view, analysis }: { view: GameView; analysis: Analysis }) {
  const [filter, setFilter] = useState<Filter>("all");
  const [all, setAll] = useState(false);
  const rows = useMemo(() => {
    const list = analysis.rows.filter((r) => r.kind !== "none" || r.play.scoring || /end (of|game)|end period/i.test(r.play.type) || filter === "all");
    const chosen = filter === "all" ? list : filter === "scoring" ? list.filter((r) => r.play.scoring) : list.filter(isBig);
    return [...chosen].reverse();
  }, [analysis, filter]);
  // Paging hides at least a handful of plays, or it is not worth a button.
  const paged = rows.length > FEED_PAGE + 5;
  const shown = all || !paged ? rows : rows.slice(0, FEED_PAGE);
  return (
    <Card
      title="Plays"
      actions={<Segmented label="Show plays" value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "big", label: "Big" }, { value: "scoring", label: "Scoring" }]} />}
      flush
    >
      <div className={css.feedLegend}>
        <span>{filter === "big" ? "Newest first · scores, turnovers, explosive plays and swings of 5% or more" : "Newest first"}</span>
        {analysis.hasEpa && (
          <span>
            <Explain stat="epa">EPA</Explain> ({analysis.epaSource === "official" ? "official" : "est."}) · <Explain stat="wpa">win prob. change</Explain>
          </span>
        )}
      </div>
      {shown.length === 0 && <p className={`${css.meta} ${css.panelNote}`}>{filter === "scoring" ? "No scores yet." : "No plays like that yet."}</p>}
      <ol className={css.list} data-testid="plays">
        {shown.map((r) => {
          const gainer = r.wpa === null || Math.abs(r.wpa) < 0.005 ? null : r.wpa > 0 ? view.home : view.away;
          return (
            <li key={r.play.id} className={css.play} data-play={r.play.id} data-scoring={r.play.scoring || undefined}>
              <div className={css.playMain}>
                <span className={css.meta}>
                  <TeamChip team={r.kind === "none" ? null : r.offense} /> {periodLabel(r.play.period)} {r.play.clock}
                  {r.kind !== "none" && r.play.start.text ? ` · ${r.play.start.text}` : ""}
                  {r.kind !== "none" && r.play.start.possessionText ? ` at ${r.play.start.possessionText}` : ""}
                </span>
                <span className={r.play.scoring ? css.playScoring : undefined}>{playText(r.play)}</span>
                {r.play.scoring && (
                  <span className={css.scoreAfter}>
                    {view.away} {r.play.awayScore} – {r.play.homeScore} {view.home}
                  </span>
                )}
              </div>
              <div className={css.playNums}>
                {r.epa !== null && (
                  <span className={css.epa} data-tone={r.epa >= 0.5 ? "ok" : r.epa <= -0.5 ? "bad" : undefined} data-epa={r.epa.toFixed(3)} title={r.official?.epa != null ? "Official EPA (nflverse)" : "Estimated EPA"}>
                    {signed(r.epa, 1)}
                  </span>
                )}
                {gainer && (
                  <span className={css.wpa} title="Win probability change">
                    {gainer} +{Math.abs(r.wpa! * 100).toFixed(Math.abs(r.wpa!) < 0.1 ? 1 : 0)}%
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
      {paged && (
        <button type="button" className={css.more} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${rows.length} plays`}
        </button>
      )}
    </Card>
  );
}

export function Drives({ view, analysis }: { view: GameView; analysis: Analysis }) {
  const { colorOf } = useTeamColors();
  const drives = [...analysis.drives].reverse();
  return (
    <Card title="Drives" flush>
      <p className={`${css.meta} ${css.panelNote}`}>Each bar runs from the offense's own goal line on the left toward the end zone on the right.</p>
      <ol className={css.list} data-testid="drives">
        {drives.map(({ drive, from, to, snaps }) => {
          const color = drive.team ? colorOf(drive.team) : "var(--text-faint)";
          const lo = from === null ? null : Math.min(from, to ?? from);
          const hi = from === null ? null : Math.max(from, to ?? from);
          return (
            <li key={drive.id} className={css.drive} data-drive={drive.id} data-over={drive.over}>
              <TeamChip team={drive.team} />
              <div className={css.driveTrack} aria-hidden="true">
                <span className={css.driveMid} />
                {lo !== null && hi !== null && <span className={css.driveBar} style={{ left: `${lo}%`, width: `${Math.max(1, hi - lo)}%`, background: color }} />}
              </div>
              <div className={css.driveText}>
                {drive.over ? (
                  <>
                    <span className={drive.isScore ? css.playScoring : undefined}>{drive.result ?? "—"}</span>
                    {drive.description && <span className={css.meta}>{drive.description}</span>}
                  </>
                ) : view.status === "final" ? null : (
                  <>
                    <Badge tone="ok">In progress</Badge>
                    <span className={css.meta}>
                      {snaps} {snaps === 1 ? "play" : "plays"}
                      {from !== null && to !== null ? `, ${to - from} yards so far` : ""}
                    </span>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

interface CompareRow {
  label: ReactNode;
  stat?: StatId;
  value: (t: TeamSummary) => number | null;
  format: (v: number, t: TeamSummary) => string;
  /** Which way is better: 1 higher, -1 lower, 0 neither. */
  better: 1 | -1 | 0;
  epa?: boolean;
}

const ROWS: CompareRow[] = [
  { label: "EPA per play", stat: "epaPerPlay", value: (t) => t.epaPerPlay, format: (v) => signed(v), better: 1, epa: true },
  { label: "Success rate", stat: "success", value: (t) => t.successRate, format: (v) => pct(v), better: 1, epa: true },
  { label: "EPA per dropback", stat: "passEpa", value: (t) => t.passEpa, format: (v, t) => `${signed(v)} (${t.dropbacks})`, better: 1, epa: true },
  { label: "EPA per carry", stat: "rushEpa", value: (t) => t.rushEpa, format: (v, t) => `${signed(v)} (${t.carries})`, better: 1, epa: true },
  { label: "Yards per play", value: (t) => t.yardsPerPlay, format: (v) => v.toFixed(1), better: 1 },
  { label: "Third downs", value: (t) => (t.thirdDowns.att ? t.thirdDowns.conv / t.thirdDowns.att : null), format: (_, t) => `${t.thirdDowns.conv} of ${t.thirdDowns.att}`, better: 1 },
  { label: "Explosive plays", stat: "explosive", value: (t) => t.explosive, format: (v) => String(v), better: 1 },
  { label: "Turnovers", value: (t) => t.turnovers, format: (v) => String(v), better: -1 },
  { label: "Plays", value: (t) => t.total.plays, format: (v) => String(v), better: 0 },
];

/** Which EPA the page shows; tapping it says why (plan 9.1: "a small label says which is shown"). */
export function EpaSourceBadge({ analysis }: { analysis: Analysis }) {
  const official = analysis.epaSource === "official";
  return (
    <Badge>
      <span data-testid="epa-source" data-source={analysis.epaSource}>
        <Explain stat="epaSource">{official ? "EPA official (nflverse)" : "EPA estimated"}</Explain>
      </span>
    </Badge>
  );
}

export function TeamCompare({ view, analysis, epaMissing }: { view: GameView; analysis: Analysis; epaMissing: boolean }) {
  const { colorOf } = useTeamColors();
  const { away, home } = analysis.teams;
  return (
    <Card title="Team comparison" actions={analysis.hasEpa && <EpaSourceBadge analysis={analysis} />} flush>
      <table className={css.compare} data-testid="compare">
        <thead>
          <tr>
            <th scope="col" className={css.compareTeam} style={{ borderBottomColor: colorOf(view.away) }}>
              {view.away}
            </th>
            <th scope="col">
              <span className={css.visuallyHidden}>Stat</span>
            </th>
            <th scope="col" className={css.compareTeam} style={{ borderBottomColor: colorOf(view.home) }}>
              {view.home}
            </th>
          </tr>
        </thead>
        <tbody>
          {ROWS.filter((r) => !r.epa || analysis.hasEpa).map((r, i) => {
            const a = r.value(away);
            const h = r.value(home);
            const lead = a === null || h === null || a === h || r.better === 0 ? null : (a - h) * r.better > 0 ? "away" : "home";
            return (
              <tr key={i}>
                <td data-lead={lead === "away"}>{a === null ? "–" : r.format(a, away)}</td>
                <th scope="row">{r.stat ? <Explain stat={r.stat}>{r.label}</Explain> : r.label}</th>
                <td data-lead={lead === "home"}>{h === null ? "–" : r.format(h, home)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {epaMissing && <p className={`${css.meta} ${css.panelNote}`}>EPA is not available right now (the expected-points table could not be loaded).</p>}
    </Card>
  );
}

const MAIN_GROUPS = ["passing", "rushing", "receiving"] as const;
const GROUP_NAMES: Record<string, string> = {
  passing: "Passing",
  rushing: "Rushing",
  receiving: "Receiving",
  fumbles: "Fumbles",
  defensive: "Defense",
  interceptions: "Interceptions",
  kickReturns: "Kick returns",
  puntReturns: "Punt returns",
  kicking: "Kicking",
  punting: "Punting",
};

export function BoxScore({ view, analysis }: { view: GameView; analysis: Analysis }) {
  const [side, setSide] = useState<"away" | "home">("away");
  const team = side === "away" ? view.away : view.home;
  const box = view.box.state === "ok" ? view.box.box : null;
  const epa = useMemo(() => (box && analysis.hasEpa ? playerEpa(analysis.rows, box.players) : null), [box, analysis]);
  const { byEspn } = usePlayerLinks(box ? seasonOf(view.kickoff) : null);
  const groups = box?.players.filter((g) => g.team === team) ?? [];
  const main = MAIN_GROUPS.map((n) => groups.find((g) => g.name === n)).filter((g): g is BoxPlayerGroup => !!g);
  const other = groups.filter((g) => !(MAIN_GROUPS as readonly string[]).includes(g.name));
  return (
    <Card
      title="Box score"
      actions={box && <Segmented label="Team" value={side} onChange={setSide} options={[{ value: "away", label: view.away }, { value: "home", label: view.home }]} />}
      flush
    >
      <div data-testid="box">
        {view.box.state === "syncing" && <Notice title={`Box score syncing, ${view.box.seconds} s`}>It appears once the page has one from as far back as your delay.</Notice>}
        {view.box.state === "none" && <Notice title="No box score yet">ESPN has not sent one for this moment of the game. In a replay it arrives with the final whistle.</Notice>}
        {box && (
          <>
            {epa && (
              <p className={`${css.meta} ${css.panelNote}`}>
                {analysis.epaSource === "official" ? (
                  <>
                    <Explain stat="playerEpa">EPA columns</Explain> are nflverse's official EPA, credited to the players nflverse names.
                  </>
                ) : (
                  <>
                    <Explain stat="playerEpa">EPA columns</Explain> are estimated from the plays shown and credited from ESPN's play text.
                  </>
                )}
              </p>
            )}
            {main.map((g) => (
              <PlayerTable key={g.name} group={g} epa={epa} byEspn={byEspn} />
            ))}
            {other.length > 0 && (
              <details className={css.moreBox}>
                <summary>Defense and special teams</summary>
                {other.map((g) => (
                  <PlayerTable key={g.name} group={g} epa={null} byEspn={byEspn} />
                ))}
              </details>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

function PlayerTable({ group, epa, byEspn }: { group: BoxPlayerGroup; epa: ReturnType<typeof playerEpa> | null; byEspn: PlayerLinks["byEspn"] }) {
  const col = epa && group.name === "passing" ? { label: "EPA/db", n: "dropbacks", sum: "dropbackEpa" } : epa && group.name === "rushing" ? { label: "EPA/car", n: "carries", sum: "carryEpa" } : epa && group.name === "receiving" ? { label: "EPA/tgt", n: "targets", sum: "targetEpa" } : null;
  return (
    <div className={css.tableWrap} tabIndex={0} role="region" aria-label={`${GROUP_NAMES[group.name] ?? group.name}, scrolls sideways`}>
      <table className={css.box} data-group={group.name}>
        <caption>{GROUP_NAMES[group.name] ?? group.name}</caption>
        <thead>
          <tr>
            <th scope="col">Player</th>
            {group.labels.map((l, i) => (
              <th key={i} scope="col">
                {l}
              </th>
            ))}
            {col && <th scope="col">{col.label}</th>}
          </tr>
        </thead>
        <tbody>
          {group.players.map((p) => {
            const e = col && epa?.get(p.id);
            const n = e ? (e[col.n as keyof typeof e] as number) : 0;
            return (
              <tr key={p.id}>
                <th scope="row">{byEspn(p.id) ? <Link to={byEspn(p.id)!}>{p.name}</Link> : p.name}</th>
                {p.stats.map((s, i) => (
                  <td key={i}>{s}</td>
                ))}
                {col && <td title={n ? `${n} plays` : undefined}>{e && n ? signed((e[col.sum as keyof typeof e] as number) / n) : "–"}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
