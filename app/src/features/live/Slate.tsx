import { Link, useLocation, useSearchParams } from "react-router";
import { getTeam, type TeamId } from "../../../../shared/teams.ts";
import { notPlayed } from "../../lib/espn/game.ts";
import type { WeekQuery } from "../../lib/espn/source.ts";
import type { SlateGameView } from "../../lib/espn/timeshift.ts";
import { periodLabel, waitText } from "../../lib/periods.ts";
import { usePrefs } from "../../lib/prefs.ts";
import { Badge, Notice, PageHeader } from "../../ui/primitives.tsx";
import { DelayControls, DelayPanel, useDelayPanel } from "./DelayBar.tsx";
import css from "./Live.module.css";
import { Matchup, useGameColors } from "./matchup.tsx";
import { Retrying, kickoffText, seasonOf, useDocumentTitle } from "./parts.tsx";
import { FIRST_SEASON, groupSlate, hubHomeWin, weekKey, weekLabel, weekOptions } from "./slate.ts";
import { currentSeason, useChosenWeek, useDelayed, useFeedState, useIsReplay } from "./useLive.tsx";
import { useHubModel } from "./useLiveData.ts";

// M2-5: every game this week, grouped live, upcoming, final, the favorite team's game
// pinned first (plan 9.1). Drawn only from the delayed slate view (plan 9.3).

export function Slate() {
  const { slateHealth } = useFeedState();
  const { slate, cutoff } = useDelayed();
  const { favoriteTeam } = usePrefs();
  const panel = useDelayPanel();
  const chosen = useChosenWeek();
  const replay = useIsReplay();
  const season = slate?.season ?? (slate?.games[0] ? seasonOf(slate.games[0].kickoff) : null);
  const model = useHubModel(season);
  const label = chosen ? weekLabel(chosen) : slate ? (weekLabel(slate) ?? (slate.week ? `Week ${slate.week}` : null)) : null;
  const title = chosen ? `${chosen.season} · ${label}` : label ? `Live · ${label}` : "Live";
  useDocumentTitle(chosen ? `Live · ${chosen.season} ${label}` : "Live");
  const groups = slate ? groupSlate(slate, favoriteTeam) : null;
  const section = (title: string, games: SlateGameView[], id: string) =>
    games.length > 0 && (
      <section className={css.section} data-group={id}>
        <h2 className={css.sectionTitle}>{title}</h2>
        <div className={css.tiles}>
          {games.map((g) => (
            <Matchup key={g.id} away={g.away} home={g.home}>
              <Tile game={g} hub={hubHomeWin(model ?? null, g)} />
            </Matchup>
          ))}
        </div>
      </section>
    );

  return (
    <>
      <PageHeader title={title}>
        <DelayControls open={panel.open} onToggle={panel.toggle} />
      </PageHeader>
      <div className={css.stack} data-testid="slate" data-cutoff={Number.isFinite(cutoff) ? Math.floor(cutoff) : ""}>
        {!replay && <WeekPicker chosen={chosen} slate={slate} />}
        {panel.open && <DelayPanel onDone={panel.close} />}
        <Retrying health={slateHealth} />
        {!slate && slateHealth.status === "loading" && <Notice title="Loading games" />}
        {!slate && slateHealth.status === "retrying" && !slateHealth.lastOkAt && <Notice title="ESPN not responding" tone="warn">The page keeps trying by itself.</Notice>}
        {slate && slate.undecided > 0 && (
          <Notice title={slate.games.length ? "Some teams are not known yet" : "The teams are not known yet"}>
            {slate.undecided} {slate.undecided === 1 ? "game" : "games"} this week {slate.undecided === 1 ? "waits" : "wait"} for earlier results.
          </Notice>
        )}
        {slate && slate.games.length === 0 && slate.undecided === 0 && <Notice title="No games this week">{chosen ? "ESPN lists no games for this week." : "ESPN lists no games right now. Check back closer to kickoff."}</Notice>}
        {slate?.syncingSeconds != null && (
          <Notice title={`Syncing · ${waitText(slate.syncingSeconds)} left`}>Games in progress appear once the page has scores from as far back as your delay.</Notice>
        )}
        {groups && (
          <>
            {groups.pinned && section("Your team", [groups.pinned], "pinned")}
            {section("Live", groups.live, "live")}
            {section("Upcoming", groups.upcoming, "upcoming")}
            {section("Final", groups.final, "final")}
            {section("Not played", groups.off, "off")}
          </>
        )}
        <p className={css.slateNote}>
          {chosen
            ? "Tap a finished game to go over it play by play, with nflverse's official EPA once it is published (usually the morning after)."
            : "Tap a game to follow it play by play. Everything here waits for the delay you set, so nothing gets ahead of your TV."}
        </p>
      </div>
    </>
  );
}

/**
 * Season and week (M2-8): any week since 2020, to find a finished game. The choice lives
 * in the address, so links into a game and back keep it; "This week" clears it.
 */
function WeekPicker({ chosen, slate }: { chosen: WeekQuery | null; slate: { season: number | null; seasonType: number | null; week: number | null } | null }) {
  const [, setParams] = useSearchParams();
  const latest = currentSeason();
  const season = chosen?.season ?? slate?.season ?? latest;
  const key = weekKey(chosen ?? slate) ?? "";
  const options = weekOptions(season);
  const choose = (q: WeekQuery) =>
    setParams((p) => {
      p.set("season", String(q.season));
      p.set("week", weekKey(q)!);
      return p;
    });
  const seasons = Array.from({ length: latest - FIRST_SEASON + 1 }, (_, i) => latest - i);
  return (
    <div className={css.weekPicker} data-testid="week-picker">
      <label className={css.select}>
        <span>Season</span>
        <select
          value={season}
          onChange={(e) => {
            const s = Number(e.target.value);
            const next = weekOptions(s);
            choose((next.find((o) => o.key === key) ?? next[0]!).query);
          }}
        >
          {seasons.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </label>
      <label className={css.select}>
        <span>Week</span>
        <select value={key} onChange={(e) => choose(options.find((o) => o.key === e.target.value)!.query)}>
          {key === "" && <option value="">–</option>}
          {options.map((o) => (
            <option key={o.key} value={o.key}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      {chosen && (
        <button
          type="button"
          className={css.thisWeek}
          onClick={() =>
            setParams((p) => {
              p.delete("season");
              p.delete("week");
              return p;
            })
          }
        >
          This week
        </button>
      )}
    </div>
  );
}

function statusText(g: SlateGameView): string {
  if (g.syncing) return "Syncing";
  const off = notPlayed(g.detail);
  if (off) return off;
  if (g.state === "pre") return kickoffText(g.kickoff, g.timeSet);
  // Rare, and ESPN's word says more than a clock or "Final".
  if (g.detail && /delay|suspend|forfeit/i.test(g.detail)) return g.detail;
  if (g.state === "post") return g.detail && /final/i.test(g.detail) ? g.detail : "Final";
  if (g.detail && /half/i.test(g.detail)) return g.detail;
  return g.period ? `${periodLabel(g.period)} ${g.clock ?? ""}`.trim() : "Under way";
}

function Tile({ game: g, hub }: { game: SlateGameView; hub: number | null }) {
  const { search } = useLocation();
  const { colorOf } = useGameColors();
  const s = g.situation;
  const live = g.state === "in" && !g.syncing;
  const winner = g.state === "post" && g.score ? (g.score.home > g.score.away ? g.home : g.score.away > g.score.home ? g.away : null) : null;
  const line = (team: TeamId, score: number | undefined) => (
    <div className={css.tileTeam} data-winner={winner === team} data-loser={winner !== null && winner !== team}>
      <span className={css.chip} style={{ background: colorOf(team) }} aria-hidden="true" />
      <span className={css.tileName}>
        <strong>{team}</strong> <span className={css.nick}>{getTeam(team).nickname}</span>
      </span>
      {live && s?.possession === team && <span className={css.ball} aria-label="has the ball" title="Has the ball" />}
      <span className={css.tileScore}>{g.syncing ? "–" : score ?? ""}</span>
    </div>
  );
  return (
    <Link className={css.tile} to={{ pathname: `game/${g.id}`, search }} data-game={g.id} data-state={g.syncing ? "syncing" : g.state}>
      <div className={css.tileHead}>
        <Badge tone={live ? "ok" : g.syncing ? "warn" : "neutral"}>{statusText(g)}</Badge>
        {live && s?.redZone && <Badge tone="bad">Red zone</Badge>}
      </div>
      {line(g.away, g.score?.away)}
      {line(g.home, g.score?.home)}
      {live && s && (s.text || s.spot) && (
        <div className={css.tileSituation}>
          {s.possession && <span>{s.possession} ball · </span>}
          {s.text}
          {s.text && s.spot ? " at " : ""}
          {s.spot}
        </div>
      )}
      {live && s?.homeWp != null ? (
        <WpBar home={g.home} away={g.away} homeWp={s.homeWp} label="Win probability (ESPN)" />
      ) : hub !== null && g.state === "pre" ? (
        <WpBar home={g.home} away={g.away} homeWp={hub} label="Hub model, pregame" />
      ) : null}
      {g.state !== "pre" && !g.syncing && hub !== null && !notPlayed(g.detail) && (live ? s?.homeWp != null : true) && (
        <div className={css.meta}>
          Hub pregame: {hub >= 0.5 ? g.home : g.away} {Math.round(Math.max(hub, 1 - hub) * 100)}%
        </div>
      )}
    </Link>
  );
}

export function WpBar({ home, away, homeWp, label }: { home: TeamId; away: TeamId; homeWp: number; label: string }) {
  const { colorOf } = useGameColors();
  const a = Math.round((1 - homeWp) * 100);
  const h = 100 - a;
  return (
    <div className={css.wpBar} data-wp={homeWp.toFixed(3)}>
      <div className={css.wpLabels}>
        <span>
          {away} {a}%
        </span>
        <span className={css.meta}>{label}</span>
        <span>
          {home} {h}%
        </span>
      </div>
      <div className={css.wpTrack} role="img" aria-label={`${label}: ${away} ${a}%, ${home} ${h}%`}>
        <span style={{ width: `${a}%`, background: colorOf(away) }} />
        <span style={{ width: `${h}%`, background: colorOf(home) }} />
      </div>
    </div>
  );
}
