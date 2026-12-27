import { useState, type CSSProperties, type ReactNode } from "react";
import { useParams, useSearchParams } from "react-router";
import { playerIndexSchema, playerSeasonSchema, QUALIFY, METRIC_BY_ID, type PlayerSeason, type SeasonType } from "../../../../shared/players.ts";
import { getTeam } from "../../../../shared/teams.ts";
import { useData } from "../../lib/useData.ts";
import { Notice, PageHeader, Segmented } from "../../ui/primitives.tsx";
import { useTeamColors } from "../../ui/theme.ts";
import { useDocumentTitle } from "../live/parts.tsx";
import { kindsOf } from "./headline.ts";
import { EveryNumber, Headline } from "./Numbers.tsx";
import { PlayField } from "./PlayField.tsx";
import css from "./Players.module.css";

// One player's season (#/players/{id}?season=2025&type=post): who, how good, and where the
// ball goes. The season and everything on the field are in the address.

const POSITIONS = { QB: "quarterbacks", RB: "running backs", WR: "wide receivers", TE: "tight ends" } as const;

function Headshot({ url }: { url: string | null }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (!url || broken === url) return null;
  return <img className={css.headshot} src={url} alt="" width={72} height={72} onError={() => setBroken(url)} />;
}

export function PlayerPage() {
  const { playerId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const index = useData("players/index.json", playerIndexSchema);
  const entry = index?.state === "ok" ? index.data.players.find((p) => p.id === playerId) : undefined;
  const seasons = entry ? Object.keys(entry.seasons).map(Number).sort((a, b) => b - a) : [];
  const asked = Number(params.get("season")) || null;
  // The season asked for, or his latest once the index says which that is.
  const season = asked ?? seasons[0] ?? null;
  const file = useData(season === null ? null : `players/${season}/players/${playerId}.json`, playerSeasonSchema);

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
  const select = season !== null && (
    <label className={css.pick}>
      <span>Season</span>
      <select value={season} onChange={(e) => setSeason(Number(e.target.value))}>
        {(seasons.includes(season) ? seasons : [season, ...seasons]).map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </label>
  );
  if (player) return <Season key={player.id} player={player} select={select} />;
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

function Season({ player, select }: { player: PlayerSeason; select: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const { colorOf } = useTeamColors();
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
  const group = player.positionGroup;
  const bar = METRIC_BY_ID[QUALIFY[group].metric].label.toLowerCase();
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
                <span className={css.team} style={{ "--swatch": colorOf(t) } as CSSProperties}>
                  {getTeam(t).name}
                </span>
              </span>
            ))}
          </p>
        </div>
        <div className={css.choices}>
          {select}
          {player.reg && player.post && <Segmented label="Part of the season" options={[{ value: "reg", label: "Regular season" }, { value: "post", label: "Playoffs" }]} value={type} onChange={setType} />}
        </div>
      </header>
      <div className={css.stack}>
        {type !== wanted && <Notice title={type === "reg" ? `No playoff games in ${player.season}` : `No regular-season games in ${player.season}`}>Showing the {type === "reg" ? "regular season" : "playoffs"}.</Notice>}
        <section aria-label="Headline numbers">
          <Headline group={group} season={part} />
          <p className={css.note}>
            {part.metrics.games === 1 ? "1 game. " : part.metrics.games ? `${part.metrics.games} games. ` : ""}
            {part.percentiles
              ? `Bars compare with the qualified ${POSITIONS[group]} of ${player.season}.`
              : type === "post"
                ? "No comparison bars for the playoffs: a few games are too little to rank."
                : `Too few ${bar} to rank against other ${POSITIONS[group]}.`}{" "}
            Tap a name for what it means.
          </p>
          <EveryNumber group={group} season={part} />
        </section>
        <PlayField id={player.id} name={player.name} season={player.season} type={type} kinds={kindsOf(group, part.metrics)} />
      </div>
    </>
  );
}
