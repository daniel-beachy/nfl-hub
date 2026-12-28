import { useEffect, useMemo, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { getTeam, type TeamId } from "../../../../shared/teams.ts";
import type { GameView } from "../../lib/espn/timeshift.ts";
import { periodLabel, waitText } from "../../lib/periods.ts";
import { along } from "../../ui/field/geometry.ts";
import { Badge, Card, Notice, PageHeader } from "../../ui/primitives.tsx";
import { analyze, playText, type Analysis } from "./analysis.ts";
import { DelayControls, DelayPanel, useDelayPanel } from "./DelayBar.tsx";
import { Drives } from "./DriveField.tsx";
import { ExplainProvider } from "./Explain.tsx";
import { BoxScore, EpaSourceBadge, PlayFeed, TeamCompare } from "./GameTables.tsx";
import css from "./Live.module.css";
import { Matchup, useGameColors } from "./matchup.tsx";
import { Retrying, kickoffText, seasonOf, useDocumentTitle } from "./parts.tsx";
import { WpBar } from "./Slate.tsx";
import { hubHomeWin } from "./slate.ts";
import { useDelayed, useFeedState, useLiveFeed } from "./useLive.tsx";
import { useEpTable, useHubModel, useOfficial } from "./useLiveData.ts";
import { WpChart } from "./WpChart.tsx";

// M2-6: one game, play by play (plan 9.1). Every element is drawn from the delayed view
// `useDelayed().game` and what `analyze` derives from it, never from the feed's newest
// data, so nothing on the page or in the tab title can be ahead of the viewer (plan 9.3).

/** True when the period has run out and the next has not started: no down to show. */
function between(v: GameView): boolean {
  const last = v.plays.at(-1);
  return v.clock === "0:00" || (!!last && /end period|end of (half|quarter)/i.test(last.type));
}

function statusText(v: GameView): string {
  if (v.status === "pre") return `Kickoff ${kickoffText(v.kickoff, v.timeSet)}`;
  if (v.off) return v.off;
  if (v.status === "final") return v.period && v.period > 4 ? "Final (OT)" : "Final";
  if (!v.period) return "Under way";
  if (between(v)) return v.period === 2 ? "Halftime" : v.period < 4 ? `End of Q${v.period}` : v.period === 4 ? "End of regulation" : "End of OT";
  return `${periodLabel(v.period)} ${v.clock ?? ""}`.trim();
}

export function Game() {
  const { id } = useParams();
  const feed = useLiveFeed();
  const { gameHealth } = useFeedState();
  const { game: view, cutoff } = useDelayed();
  const { search } = useLocation();
  const panel = useDelayPanel();
  const table = useEpTable();
  const model = useHubModel(view ? seasonOf(view.kickoff) : null);
  // nflverse's official EPA (M2-8), asked for only once the game is final for the viewer,
  // so neither the file nor the request can get ahead of the delay.
  const final = view?.status === "final" && !view.off;
  const official = useOfficial(final ? seasonOf(view.kickoff) : null, final ? view.id : null);
  useEffect(() => {
    feed.openGame(id ?? null);
    return () => feed.openGame(null);
  }, [feed, id]);

  // Analysis is redone only when a new play becomes visible, a new copy or a file arrives, or
  // the try of a touchdown is let through. A final game waits for the official file (or its
  // absence) so the numbers do not switch under the reader; not when it ended while he was
  // watching, because then the page would go blank and lose his place.
  const [watched, setWatched] = useState<string | null>(null);
  if (view?.status === "in" && watched !== view.id) setWatched(view.id);
  const last = view?.plays.at(-1);
  const box = view?.box.state === "ok" ? view.box.box : null;
  const ready = view && table !== undefined && (!final || official !== undefined || watched === view.id);
  const analysis = useMemo(() => (ready ? analyze(view, table, official ?? null) : null), [view?.id, view?.copy, last?.id, last?.text, view?.plays.length, box, table, official, view?.status, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  const title = view ? `${view.away} ${view.score ? `${view.score.away}–${view.score.home}` : "at"} ${view.home}${view.status === "pre" ? "" : ` · ${statusText(view)}`}` : "Game";
  useDocumentTitle(title);
  const hub = view ? hubHomeWin(model ?? null, view) : null;

  return (
    <ExplainProvider view={view} analysis={analysis}>
      <Link className={css.back} to={{ pathname: "..", search }}>
        ← All games
      </Link>
      <PageHeader title={view ? `${getTeam(view.away).nickname} at ${getTeam(view.home).nickname}` : "Game"}>
        <DelayControls open={panel.open} onToggle={panel.toggle} />
      </PageHeader>
      <div className={css.stack}>
        {panel.open && <DelayPanel onDone={panel.close} />}
        <Retrying health={gameHealth} />
        {!view && gameHealth.status === "loading" && <Notice title="Loading game" />}
        {!view && gameHealth.status === "retrying" && <Unavailable error={gameHealth.error} />}
        {view && (
          <Matchup away={view.away} home={view.home}>
            <Header view={view} cutoff={cutoff} hub={hub} analysis={analysis} />
            {view.status === "pre" && <Notice title="Not started yet">Plays, win probability and stats appear here from kickoff.</Notice>}
            {view.off && <Notice title={view.off}>ESPN lists this game as not played, so there is no score and there are no plays.</Notice>}
            {analysis && view.plays.length > 0 && (
              <>
                <WpChart view={view} analysis={analysis} />
                <div className={css.columns}>
                  <PlayFeed view={view} analysis={analysis} />
                  <div className={css.stack}>
                    <TeamCompare view={view} analysis={analysis} epaMissing={table === null} />
                    <Drives view={view} analysis={analysis} />
                  </div>
                </div>
                <BoxScore view={view} analysis={analysis} />
              </>
            )}
          </Matchup>
        )}
      </div>
    </ExplainProvider>
  );
}

/** Nothing to show for this address: say which of the two it is, in plain words. */
function Unavailable({ error }: { error: string | null }) {
  const unknown = /^HTTP 4(00|04)$/.test(error ?? "");
  return unknown ? (
    <Notice title="ESPN has no game at this address" tone="warn">Pick a game from “All games”.</Notice>
  ) : (
    <Notice title="ESPN did not send this game" tone="warn">The page keeps trying by itself.</Notice>
  );
}

function Header({ view, cutoff, hub, analysis }: { view: GameView; cutoff: number; hub: number | null; analysis: Analysis | null }) {
  const { colorOf } = useGameColors();
  const last = view.plays.at(-1);
  // The last snap, kick or score; not a timeout or period marker.
  const lastReal = view.plays.findLast((p) => !/timeout|end period|end of (half|game|quarter)|two-minute/i.test(p.type)) ?? last;
  const s = view.situation;
  const winner = view.status === "final" && view.score ? (view.score.home > view.score.away ? view.home : view.score.away > view.score.home ? view.away : null) : null;
  const team = (t: TeamId, score: number | undefined, side: "away" | "home") => (
    <div className={css.side} data-side={side} data-winner={winner === t} data-loser={winner !== null && winner !== t}>
      <span className={css.sideBar} style={{ background: colorOf(t) }} aria-hidden="true" />
      <span className={css.sideName}>
        <strong>{t}</strong>
        <span className={css.nick}>{getTeam(t).nickname}</span>
      </span>
      <span className={css.sideScore}>
        {s?.team === t && <span className={css.ball} aria-label="has the ball" title="Has the ball" />}
        {score ?? "–"}
      </span>
    </div>
  );
  // From the analysis when there is one: after a final whistle it may be nflverse's.
  const homeWp = analysis ? (analysis.wp.at(-1)?.wp ?? null) : (last?.homeWp ?? null);
  const wpLabel = analysis?.wpSource === "nflverse" ? "Win probability (nflverse)" : "Win probability (ESPN)";
  return (
    <Card flush>
      <div className={css.header} data-testid="score" data-state={view.status} data-last-play={last?.id ?? ""} data-cutoff={Number.isFinite(cutoff) ? Math.floor(cutoff) : ""}>
        {team(view.away, view.score?.away, "away")}
        <div className={css.headerMid}>
          <strong className={css.headerScore} data-testid="scoreline">{view.score ? `${view.score.away}–${view.score.home}` : "–"}</strong>
          <Badge tone={view.status === "in" ? "ok" : "neutral"}>{statusText(view)}</Badge>
        </div>
        {team(view.home, view.score?.home, "home")}
      </div>
      {s && view.status === "in" && !between(view) && <FieldStrip view={view} />}
      {!view.off && <div className={css.headerFoot}>
        {view.status === "final" ? null : view.status !== "pre" && homeWp !== null ? (
          <WpBar home={view.home} away={view.away} homeWp={homeWp} label={wpLabel} />
        ) : hub !== null ? (
          <WpBar home={view.home} away={view.away} homeWp={hub} label="Hub model, pregame" />
        ) : null}
        {lastReal && view.status === "in" && (
          <p className={css.lastPlay}>
            <span className={css.meta}>Last play · </span>
            {playText(lastReal)}
          </p>
        )}
        <div className={css.headerBadges}>
          {view.box.state === "syncing" && <Badge tone="warn">box score syncing, {waitText(view.box.seconds)}</Badge>}
          {analysis?.hasEpa && view.plays.length > 0 && <EpaSourceBadge analysis={analysis} />}
          {hub !== null && view.status !== "pre" && (
            <span className={css.meta}>
              {view.status === "final" ? "Before the game, hub model" : "Hub pregame"}: {hub >= 0.5 ? view.home : view.away} {Math.round(Math.max(hub, 1 - hub) * 100)}%
            </span>
          )}
        </div>
      </div>}
    </Card>
  );
}

/** Where the ball is: the offense's own goal on the left, the line to gain marked. */
function FieldStrip({ view }: { view: GameView }) {
  const { colorOf } = useGameColors();
  const s = view.situation!;
  if (!s.team || s.yardsToEndzone === null || s.yardsToEndzone <= 0 || s.yardsToEndzone >= 100) return null;
  const offense = s.team;
  const defense = offense === view.home ? view.away : view.home;
  const ball = 100 - s.yardsToEndzone;
  const goal = s.distance && s.distance > 0 && s.distance < s.yardsToEndzone ? ball + s.distance : null;
  const x = (yd: number) => `${along(yd) * 100}%`;
  return (
    <div className={css.field} role="img" aria-label={`${offense} ball, ${s.text ?? ""} at ${s.possessionText ?? ""}`} data-testid="field">
      <svg width="100%" height="34" preserveAspectRatio="none">
        <rect x="0" y="0" width={x(0)} height="34" fill={colorOf(offense)} opacity="0.55" />
        <rect x={x(100)} y="0" width={x(0)} height="34" fill={colorOf(defense)} opacity="0.55" />
        {[10, 20, 30, 40, 50, 60, 70, 80, 90].map((yd) => (
          <line key={yd} x1={x(yd)} x2={x(yd)} y1="0" y2="34" className={css.yardLine} />
        ))}
        {goal !== null && <line x1={x(goal)} x2={x(goal)} y1="0" y2="34" className={css.toGain} />}
        <line x1={x(ball)} x2={x(ball)} y1="0" y2="34" className={css.scrimmage} />
        <circle cx={x(ball)} cy="17" r="5" className={css.football} />
      </svg>
      <div className={css.fieldLabels}>
        <span>{offense} goal</span>
        <span>
          {s.text}
          {s.possessionText ? ` at ${s.possessionText}` : ""}
        </span>
        <span>{defense} goal</span>
      </div>
    </div>
  );
}
