import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { leagueSchema, playerIndexSchema, playsFileSchema, teamSeasonSchema, type MetricId, type PlaysFile, type SeasonType, type TeamSeason, type TeamSeasonType } from "../../../../shared/players.ts";
import { getTeam, TEAM_IDS, type TeamId } from "../../../../shared/teams.ts";
import { formatMetric } from "../../lib/metrics.ts";
import { useAddress } from "../../lib/useAddress.ts";
import { useData } from "../../lib/useData.ts";
import { Card, Notice, PageHeader } from "../../ui/primitives.tsx";
import { useTeamColors } from "../../ui/theme.ts";
import { useDocumentTitle } from "../live/parts.tsx";
import { Around } from "./Around.tsx";
import { Figures } from "./Numbers.tsx";
import { SeasonSelect, TypeSwitch } from "./parts.tsx";
import { FieldCard } from "./PlayField.tsx";
import { peopleOnField, pickPerson, rangesText, TEAM_HEADLINE, weeksThrown, whoGetsTheBall, type BallRow, type Role } from "./team.ts";
import css from "./Players.module.css";

// One team's season (#/players/team/KC?season=2025&type=post): its passers, runners and
// receivers side by side, who gets the ball, and every throw and run on one field, where one
// man's can be picked out (who={id}).

const TEAMS = TEAM_IDS.map(getTeam).sort((a, b) => a.name.localeCompare(b.name));

export function TeamPage() {
  const { teamId = "" } = useParams();
  const [params, setParams] = useAddress();
  const navigate = useNavigate();
  const { colorOf } = useTeamColors();
  const id = TEAM_IDS.find((t) => t === teamId.toUpperCase()) ?? null;
  const index = useData("players/index.json", playerIndexSchema);
  const seasons = index?.state === "ok" ? [...index.data.seasons].sort((a, b) => b - a) : [];
  const season = (Number(params.get("season")) || null) ?? seasons[0] ?? null;
  const ready = id !== null && season !== null;
  const file = useData(ready ? `players/${season}/teams/${id}.json` : null, teamSeasonSchema);
  const plays = useData(ready ? `players/${season}/plays/team-${id}.json` : null, playsFileSchema);
  useDocumentTitle(id ? getTeam(id).name : "Players");

  if (!id) {
    return (
      <>
        <Around index={index} season={null} />
        <PageHeader title="Players" />
        <Notice title="No such team">Choose one: {TEAMS.map((t, i) => <span key={t.id}>{i > 0 && ", "}<Link to={`/players/team/${t.id}`}>{t.name}</Link></span>)}.</Notice>
      </>
    );
  }
  const team = file?.state === "ok" ? file.data : null;
  const wanted: SeasonType = params.get("type") === "post" ? "post" : "reg";
  const type: SeasonType = !team || team[wanted] ? wanted : wanted === "post" ? "reg" : "post";
  const part = team?.[type] ?? null;
  // Weeks and players belong to one team's one season; the view and the situation are kept.
  const forget = (p: URLSearchParams, keys: readonly string[]) => keys.forEach((k) => p.delete(k));
  const setSeason = (s: number) =>
    setParams((p) => {
      p.set("season", String(s));
      forget(p, ["from", "to", "who", "as"]);
      return p;
    });
  const setType = (t: SeasonType) =>
    setParams((p) => {
      if (t === "post") p.set("type", "post");
      else p.delete("type");
      forget(p, ["from", "to"]);
      return p;
    });
  const setTeam = (t: string) => {
    const p = new URLSearchParams(params);
    forget(p, ["from", "to", "who", "as"]);
    void navigate(`/players/team/${t}?${p}`);
  };
  const failed = [file, season === null ? index : null].find((f) => f?.state === "error");
  return (
    <>
      <Around index={index} season={season} />
      <header className={css.header}>
        <div className={css.who}>
          <h1 className={css.teamName} style={{ "--swatch": colorOf(id) } as CSSProperties}>
            {getTeam(id).name}
          </h1>
          <p>Who throws, who runs and who is thrown to</p>
        </div>
        <div className={css.choices}>
          <label className={css.pick}>
            <span>Team</span>
            <select value={id} onChange={(e) => setTeam(e.target.value)}>
              {TEAMS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          {season !== null && <SeasonSelect season={season} seasons={seasons} onChange={setSeason} />}
          {team?.reg && team.post && <TypeSwitch type={type} onChange={setType} />}
        </div>
      </header>
      {failed?.state === "error" ? (
        <Notice tone="bad" title="This team could not be loaded">{failed.message}</Notice>
      ) : file?.state === "missing" || (season === null && index?.state === "missing") ? (
        <Notice title={season === null ? "Nothing has been published yet" : `Nothing for ${season}`}>Choose another season.</Notice>
      ) : team && part && plays ? (
        <Season key={`${id}|${season}|${type}`} id={id} team={team} part={part} plays={plays.state === "ok" ? plays.data : null} type={type} fellBack={type !== wanted} />
      ) : (
        <div className={css.loading}>
          <Notice title="Loading…" />
        </div>
      )}
    </>
  );
}

const SHOWN: Record<Role, string> = { passer: "throws", receiver: "targets", runner: "runs" };

function Season({ id, team, part, plays, type, fellBack }: { id: TeamId; team: TeamSeason; part: TeamSeasonType; plays: PlaysFile | null; type: SeasonType; fellBack: boolean }) {
  const [params, setParams] = useAddress();
  const field = useRef<HTMLDivElement>(null);
  const league = useData(`players/${team.season}/league.json`, leagueSchema);
  const { receivers, runners } = useMemo(() => (plays ? whoGetsTheBall(plays, part, type) : { receivers: [], runners: [] }), [plays, part, type]);
  const weeks = useMemo(() => (plays ? weeksThrown(plays, type) : new Map<string, number[]>()), [plays, type]);
  const passers = part.players.filter((p) => (p.metrics.dropbacks ?? 0) > 0).sort((a, b) => b.metrics.dropbacks! - a.metrics.dropbacks!);
  const files = useMemo(() => (plays ? [plays] : []), [plays]);
  const players = useMemo(() => [{ id, name: getTeam(id).name }], [id]);
  const figures = TEAM_HEADLINE.flatMap((m) => (part.metrics[m] === undefined ? [] : [{ id: m, value: part.metrics[m], percentile: null }]));
  // The same man the field below lights up, found the same way, so the buttons never disagree with it.
  const runs = params.get("plays") === "runs";
  const people = useMemo(() => (plays ? peopleOnField(plays, type, runs) : []), [plays, type, runs]);
  const onField = pickPerson(people, params.get("who"), params.get("as"));

  /** Light up one man's plays on the field below, or everyone's again. */
  const picked = (id: string, role: Role) => onField?.id === id && onField.role === role;
  const pick = (id: string, role: Role) => {
    const off = picked(id, role);
    setParams((p) => {
      p.delete("as");
      if (off) p.delete("who");
      else {
        p.set("who", id);
        if (role !== "runner") p.set("as", role);
      }
      if (role === "runner") p.set("plays", "runs");
      else p.delete("plays");
      return p;
    }, { replace: true });
    if (!off) field.current?.scrollIntoView({ block: "start" });
  };
  const name = (p: { id: string; name: string }, linked = true) =>
    linked ? <Link to={`/players/${p.id}?season=${team.season}${type === "post" ? "&type=post" : ""}`}>{p.name}</Link> : p.name;
  const show = (p: { id: string; name: string }, role: Role) => {
    const on = picked(p.id, role);
    return (
      <button type="button" className={css.show} aria-pressed={on} aria-label={`Show only ${p.name}'s ${SHOWN[role]} on the field`} onClick={() => pick(p.id, role)}>
        {on ? "Shown" : "Show"}
      </button>
    );
  };
  const metric = (m: Partial<Record<MetricId, number>>, id: MetricId) => (m[id] === undefined ? "–" : formatMetric(id, m[id]));

  return (
    <div className={css.stack}>
      {fellBack && <Notice title={type === "reg" ? `No playoff games in ${team.season}` : `No regular-season games in ${team.season}`}>Showing the {type === "reg" ? "regular season" : "playoffs"}.</Notice>}
      <section aria-label="The whole offense">
        <Figures figures={figures} />
        <p className={css.note}>
          The whole offense over {part.metrics.games === 1 ? "1 game" : `${part.metrics.games ?? 0} games`}. Tap a name for what it means.
        </p>
      </section>
      <div className={css.rooms}>
        <Card title="Quarterbacks">
          <Table head={["Passer", "Dropbacks", "Yards", "TD-INT", "EPA each"]}>
            {passers.map((p) => (
              <tr key={p.id}>
                <th scope="row">
                  {name(p)}
                  {weeks.has(p.id) && <small>Week{weeks.get(p.id)!.length > 1 ? "s" : ""} {rangesText(weeks.get(p.id)!)}</small>}
                </th>
                <td>{metric(p.metrics, "dropbacks")}</td>
                <td>{metric(p.metrics, "passYards")}</td>
                <td>
                  {p.metrics.passTd ?? 0}-{p.metrics.interceptions ?? 0}
                </td>
                <td>{metric(p.metrics, "epaPerDropback")}</td>
                <td>{weeks.has(p.id) && show(p, "passer")}</td>
              </tr>
            ))}
          </Table>
        </Card>
        {plays && (
          <>
            <Ball title="Runners" noun="Runs" rate="Success" rows={runners} yards={(r) => formatMetric("yardsPerCarry", r.yards / r.plays)} yardsHead="Yards each" name={name} show={(r) => show(r, "runner")} />
            <Ball title="Receivers" noun="Targets" rate="Caught" rows={receivers} yards={(r) => formatMetric("recYards", r.yards)} yardsHead="Yards" name={name} show={(r) => show(r, "receiver")} />
          </>
        )}
      </div>
      {plays ? (
        <>
          <p className={css.note}>
            Shares are of all the team's targets or called runs {type === "reg" ? "that season" : "in those playoffs"}, so each list adds up to 100%. The target share on a player's own page counts only the games he played. Runs leave out scrambles and kneel-downs, and targets leave out throws to nobody. To see one man's plays alone, choose him under Player.
          </p>
          <div ref={field} className={css.anchor}>
            <FieldCard files={files} players={players} note={`${team.season} ${type === "reg" ? "regular season" : "playoffs"}`} type={type} kinds={["throws", "runs"]} league={league?.state === "ok" ? league.data[type] : null} team />
          </div>
        </>
      ) : (
        <Notice tone="bad" title="The play list could not be loaded">So there are no runners, receivers or field here. The numbers above are not affected.</Notice>
      )}
    </div>
  );
}

const Table = ({ head, children }: { head: readonly string[]; children: ReactNode }) => (
  <div className={css.scroll}>
    <table className={css.room}>
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
          <th scope="col">
            <span className="visually-hidden">On the field</span>
          </th>
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);

const FIRST = 6;
function Ball({ title, noun, rate, rows, yards, yardsHead, name, show }: { title: string; noun: string; rate: string; rows: readonly BallRow[]; yards: (r: BallRow) => string; yardsHead: string; name: (r: BallRow, linked: boolean) => ReactNode; show: (r: BallRow) => ReactNode }) {
  const [all, setAll] = useState(false);
  // A long tail of men with one play each would push the field off the page. One hidden row is not worth a button.
  const some = rows.length > FIRST + 1;
  return (
    <Card title={title}>
      <Table head={["Player", noun, yardsHead, rate, "EPA each"]}>
        {(some && !all ? rows.slice(0, FIRST) : rows).map((r) => (
          <tr key={r.id}>
            <th scope="row">
              {name(r, r.linked)}
              {/* The share as a length: every bar in the table is on one scale, up to the largest. */}
              <span className={css.share}>
                <span aria-hidden="true" style={{ width: `${(r.share / rows[0]!.share) * 55}%` }} />
                <small>{(r.share * 100).toFixed(r.share < 0.0995 ? 1 : 0)}%</small>
              </span>
            </th>
            <td>{r.plays}</td>
            <td>{yards(r)}</td>
            <td>{Math.round(r.rate * 100)}%</td>
            <td>{formatMetric("epaPerTarget", r.epaEach)}</td>
            <td>{show(r)}</td>
          </tr>
        ))}
      </Table>
      {some && (
        <button type="button" className={css.more} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? `Only the first ${FIRST}` : `All ${rows.length}`}
        </button>
      )}
      {!rows.length && <p className={css.note}>None yet.</p>}
    </Card>
  );
}
