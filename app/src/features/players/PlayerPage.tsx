import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useParams } from "react-router";
import { playerIndexSchema, playerSeasonSchema, QUALIFY, METRIC_BY_ID, type PlayerIndex, type PlayerSeason, type PlayerSeasonType, type SeasonType } from "../../../../shared/players.ts";
import { getTeam } from "../../../../shared/teams.ts";
import type { Loaded } from "../../lib/data.ts";
import { useAddress } from "../../lib/useAddress.ts";
import { useData } from "../../lib/useData.ts";
import { Notice, PageHeader } from "../../ui/primitives.tsx";
import { useTeamColors } from "../../ui/theme.ts";
import { useDocumentTitle } from "../live/parts.tsx";
import { Around } from "./Around.tsx";
import { kindsOf } from "./headline.ts";
import { CompareNumbers, EveryNumber, Headline } from "./Numbers.tsx";
import { SeasonSelect, TypeSwitch } from "./parts.tsx";
import { PlayerSearch } from "./PlayerSearch.tsx";
import { PlayField } from "./PlayField.tsx";
import { comparable, type IndexPlayer } from "./search.ts";
import { Trend } from "./Trend.tsx";
import { trendSide } from "./trend.ts";
import css from "./Players.module.css";

// One player's season (#/players/{id}?season=2025&type=post): who, how good, and where the
// ball goes, week by week, alone or beside one other player (vs={id}). Everything chosen is
// in the address.

const POSITIONS = { QB: "quarterbacks", RB: "running backs", WR: "wide receivers", TE: "tight ends" } as const;

/** The league's picture server sizes a picture to order: twice the 72 px it is drawn at, not the 3,000 px original. */
const sized = (url: string) => url.replace("/f_auto,q_auto/", "/f_auto,q_auto,w_144/");

function Headshot({ url }: { url: string | null }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!url || broken === url) return null;
  return <img className={css.headshot} src={sized(url)} alt="" width={72} height={72} onError={() => setBroken(url)} />;
}

export function PlayerPage() {
  const [params] = useAddress();
  const index = useData("players/index.json", playerIndexSchema);
  return (
    <>
      <Around index={index} season={Number(params.get("season")) || null} />
      <Player index={index} />
    </>
  );
}

function Player({ index }: { index: Loaded<PlayerIndex> | null }) {
  const { playerId = "" } = useParams();
  const [params, setParams] = useAddress();
  const entry = index?.state === "ok" ? index.data.players.find((p) => p.id === playerId) : undefined;
  const seasons = entry ? Object.keys(entry.seasons).map(Number).sort((a, b) => b - a) : [];
  const asked = Number(params.get("season")) || null;
  // The season asked for, or his latest once the index says which that is.
  const season = asked ?? seasons[0] ?? null;
  const file = useData(season === null ? null : `players/${season}/players/${playerId}.json`, playerSeasonSchema);

  const choseSeason = useRef(false);
  const setSeason = (s: number) =>
    setParams((p) => {
      p.set("season", String(s));
      // Weeks belong to one season.
      p.delete("from");
      p.delete("to");
      return p;
    });
  const player = file?.state === "ok" ? file.data : null;
  const name = player?.name ?? entry?.name;
  useDocumentTitle(name ?? "Players");

  if (index?.state === "ok" && !entry) {
    return (
      <>
        <PageHeader title="Players" />
        <Notice title="No such player">There is no quarterback, running back, receiver or tight end with this address since {index.data.seasons[0]}.</Notice>
      </>
    );
  }
  const select = season !== null && <SeasonSelect season={season} seasons={seasons} onChange={setSeason} choseRef={choseSeason} />;
  if (player) return <Season key={player.id} player={player} select={select} index={index?.state === "ok" ? index.data.players : null} noIndex={index !== null && index.state !== "ok"} />;
  const failed = file?.state === "error" ? file.message : index?.state === "error" ? index.message : null;
  return (
    <>
      <PageHeader title={name ?? "Player"}>{select}</PageHeader>
      {file?.state === "missing" ? (
        <Notice title={`No games in ${season}`}>{name ?? "This player"} has no plays or statistics that season. Choose another one.</Notice>
      ) : failed || index?.state === "missing" ? (
        <Notice tone="bad" title="This player could not be loaded">{failed ?? "The list of players has not been published."}</Notice>
      ) : (
        <div className={css.loading}>
          <Notice title="Loading…" />
        </div>
      )}
    </>
  );
}

const teamsText = (part: PlayerSeasonType) => part.teams.map((t) => getTeam(t).name).join(" then ");

/** Who he is compared with, or the box to choose someone. */
function CompareBar({ player, index, noIndex, vs, other, onPick }: { player: PlayerSeason; index: readonly IndexPlayer[] | null; noIndex: boolean; vs: string | null; other: string | null; onPick: (id: string | null) => void }) {
  const others = useMemo(
    () => (index ?? []).filter((p) => p.id !== player.id && p.seasons[String(player.season)] !== undefined && comparable(p.positionGroup, player.positionGroup)),
    [index, player.id, player.season, player.positionGroup],
  );
  return (
    <div className={css.compareBar} tabIndex={-1} role="group" aria-label="Compare">
      {vs && (
        <p>
          Compared with <Link to={`/players/${vs}?season=${player.season}`}>{other ?? "a player who is not in the list"}</Link>
        </p>
      )}
      <PlayerSearch label={vs ? "Compare with someone else" : `Compare with another ${player.positionGroup === "QB" ? "quarterback" : "player"}`} placeholder={vs ? "Someone else" : "Compare with…"} players={others} season={player.season} loading={index === null} failed={noIndex} onPick={(p) => onPick(p.id)} />
      {vs && (
        <button type="button" className={css.quiet} onClick={(e) => {
          // The button goes away: the focus stays where it was.
          e.currentTarget.parentElement?.focus({ preventScroll: true });
          onPick(null);
        }}>
          Stop comparing
        </button>
      )}
    </div>
  );
}

const onField = (p: PlayerSeason, s: PlayerSeasonType) => ({ id: p.id, name: p.name, box: {
  targets: { yards: s.metrics.recYards ?? 0, touchdowns: s.metrics.recTd ?? 0 },
  runs: { yards: s.metrics.rushYards ?? 0, touchdowns: s.metrics.rushTd ?? 0, carries: s.metrics.carries ?? 0 },
} });

function Season({ player, select, index, noIndex }: { player: PlayerSeason; select: ReactNode; index: readonly IndexPlayer[] | null; /** The list of players could not be loaded. */ noIndex: boolean }) {
  const [params, setParams] = useAddress();
  const { colorOf } = useTeamColors();
  const field = useRef<HTMLDivElement>(null);
  const wanted: SeasonType = params.get("type") === "post" ? "post" : "reg";
  const type: SeasonType = player[wanted] ? wanted : wanted === "post" ? "reg" : "post";
  const part = player[type]!; // a file always has one of the two
  const setType = (t: SeasonType) =>
    setParams((p) => {
      if (t === "post") p.set("type", "post");
      else p.delete("type");
      p.delete("from");
      p.delete("to");
      return p;
    });

  const vs = params.get("vs") !== player.id ? params.get("vs") : null;
  const file = useData(vs ? `players/${player.season}/players/${vs}.json` : null, playerSeasonSchema);
  const rival = file?.state === "ok" ? file.data : null;
  const rivalPart = rival?.[type] ?? null;
  const rivalName = rival?.name ?? index?.find((p) => p.id === vs)?.name ?? null;
  const compareWith = (id: string | null) =>
    setParams((p) => {
      if (id) p.set("vs", id);
      else p.delete("vs");
      // One player and two players each open in the view last chosen for them.
      p.delete("view");
      return p;
    });
  const pair = rival && rivalPart ? { rival, part: rivalPart } : null;

  const group = player.positionGroup;
  const sides = [trendSide(player, part, type), ...(pair ? [trendSide(pair.rival, pair.part, type)] : [])];
  const fieldPlayers = useMemo((): Parameters<typeof PlayField>[0]["players"] => (rival && rivalPart ? [onField(player, part), onField(rival, rivalPart)] : [onField(player, part)]), [player, part, rival, rivalPart]);
  const theirs = pair && kindsOf(pair.rival.positionGroup, pair.part.metrics);
  const kinds = kindsOf(group, part.metrics).filter((k) => !theirs || theirs.includes(k));
  // Bumped when a week is picked below: the field stops playing the season, or it would run on past it.
  const [weekPicked, setWeekPicked] = useState(0);
  const showWeek = (week: number) => {
    setWeekPicked((n) => n + 1);
    setParams((p) => {
      p.set("from", String(week));
      p.set("to", String(week));
      return p;
    }, { replace: true });
    field.current?.scrollIntoView({ block: "start" });
  };
  const unranked = (p: PlayerSeason) => `too few ${METRIC_BY_ID[QUALIFY[p.positionGroup].metric].label.toLowerCase()} to rank against other ${POSITIONS[p.positionGroup]}`;
  return (
    <>
      <header className={css.header}>
        <Headshot url={player.headshot} />
        <div className={css.who}>
          <h1>{player.name}</h1>
          <p>
            {player.position ?? group}
            {part.teams.map((t, i) => (
              <span key={t}>
                {i === 0 ? ", " : " then "}
                <Link className={css.team} style={{ "--swatch": colorOf(t) } as CSSProperties} to={`/players/team/${t}?season=${player.season}${type === "post" ? "&type=post" : ""}`}>
                  {getTeam(t).name}
                </Link>
              </span>
            ))}
          </p>
        </div>
        <div className={css.choices}>
          {select}
          {player.reg && player.post && <TypeSwitch type={type} onChange={setType} />}
        </div>
        <CompareBar player={player} index={index} noIndex={noIndex} vs={vs} other={rivalName} onPick={compareWith} />
      </header>
      <div className={css.stack}>
        {type !== wanted && <Notice title={type === "reg" ? `No playoff games in ${player.season}` : `No regular-season games in ${player.season}`}>Showing the {type === "reg" ? "regular season" : "playoffs"}.</Notice>}
        {vs && !pair && (
          <Notice tone={file?.state === "error" ? "bad" : "neutral"} title={file === null ? `Loading ${rivalName ?? "the other player"}` : file.state === "error" ? `${rivalName ?? "The other player"} could not be loaded` : `Nothing to compare with in ${player.season}`}>
            {file === null ? null : file.state === "error" ? file.message : `${rivalName ?? "That player"} has no ${type === "post" && rival ? "playoff games" : rival ? "regular-season games" : "games"} that season, so ${player.name} is shown alone.`}
          </Notice>
        )}
        <section aria-label="Headline numbers">
          {pair ? (
            <>
              <CompareNumbers sides={[{ id: player.id, name: player.name, group, season: part }, { id: pair.rival.id, name: pair.rival.name, group: pair.rival.positionGroup, season: pair.part }]} />
              <p className={css.note}>
                {[[player, part] as const, [pair.rival, pair.part] as const].map(([p, s]) => `${p.name}: ${teamsText(s)}, ${s.metrics.games === 1 ? "1 game" : `${s.metrics.games ?? 0} games`}. `)}
                {type === "post"
                  ? "No comparison bars for the playoffs: a few games are too little to rank."
                  : [
                      part.percentiles || pair.part.percentiles ? (pair.rival.positionGroup === group ? `Bars compare each with the qualified ${POSITIONS[group]} of ${player.season} who have that number.` : `Bars compare each with the qualified players of his own position in ${player.season} who have that number.`) : null,
                      ...[[player, part] as const, [pair.rival, pair.part] as const].map(([p, s]) => (s.percentiles ? null : `${p.name} has ${unranked(p)}.`)),
                    ].filter(Boolean).join(" ")}{" "}
                Tap a name for what it means.
              </p>
            </>
          ) : (
            <>
              <Headline group={group} season={part} />
              <p className={css.note}>
                {part.metrics.games === 1 ? "1 game. " : part.metrics.games ? `${part.metrics.games} games. ` : ""}
                {part.percentiles
                  ? `Bars compare with the qualified ${POSITIONS[group]} of ${player.season} who have that number.`
                  : type === "post"
                    ? "No comparison bars for the playoffs: a few games are too little to rank."
                    : `${unranked(player).replace(/^t/, "T")}.`}{" "}
                Tap a name for what it means.
              </p>
              <EveryNumber group={group} season={part} />
            </>
          )}
        </section>
        <div ref={field} className={css.anchor}>
          <PlayField players={fieldPlayers} season={player.season} type={type} kinds={kinds} weekPicked={weekPicked} />
        </div>
        <Trend sides={sides} type={type} group={group} onWeek={showWeek} />
      </div>
    </>
  );
}
