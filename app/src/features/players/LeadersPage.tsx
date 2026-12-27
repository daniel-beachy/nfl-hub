import { memo, useEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Link, useLocation } from "react-router";
import { METRIC_BY_ID, playerIndexSchema, playerLeadersSchema, POSITION_GROUPS, QUALIFY, stripsSchema, type LeaderRow, type LeaderTable, type MetricId, type PassStrip, type PlayerLeaders, type PositionGroup, type RunStrip, type SeasonType, type Strips } from "../../../../shared/players.ts";
import { formatMetric } from "../../lib/metrics.ts";
import { useAddress } from "../../lib/useAddress.ts";
import { usePrefs } from "../../lib/prefs.ts";
import { useData } from "../../lib/useData.ts";
import { SmallStrip, stripRoom } from "../../ui/field/SideView.tsx";
import { PASS_EXTENT, RUN_EXTENT, smallPeak, xAt } from "../../ui/field/strips.ts";
import { Notice, PageHeader, Segmented } from "../../ui/primitives.tsx";
import { useTeamColors } from "../../ui/theme.ts";
import { useDocumentTitle } from "../live/parts.tsx";
import { Around } from "./Around.tsx";
import { averageOf, barText, formatAverage, ranked, readChoice, SET_LABELS, setsOf, sortBy, type Choice, type ColumnSet, type Ranked } from "./leaders.ts";
import { Scatter } from "./Scatter.tsx";
import { SeasonSelect, TypeSwitch } from "./parts.tsx";
import shared from "./Players.module.css";
import css from "./Leaders.module.css";

// Leaders (#/players?season=2025&pos=RB&sort=stuffRate): every player at a position in one
// table that sorts by any column, each row with the side view of his plays at the small size.

const PLURAL: Record<PositionGroup, string> = { QB: "quarterbacks", RB: "running backs", WR: "wide receivers", TE: "tight ends" };

export function LeadersPage() {
  const [params, setParams] = useAddress();
  const index = useData("players/index.json", playerIndexSchema);
  const seasons = index?.state === "ok" ? [...index.data.seasons].sort((a, b) => b - a) : [];
  const season = (Number(params.get("season")) || null) ?? seasons[0] ?? null;
  const file = useData(season === null ? null : `players/${season}/leaders.json`, playerLeadersSchema);
  const strips = useData(season === null ? null : `players/${season}/strips.json`, stripsSchema);
  useDocumentTitle("Players");

  const data = file?.state === "ok" ? file.data : null;
  const wanted: SeasonType = params.get("type") === "post" ? "post" : "reg";
  const type: SeasonType = data && !data[wanted] ? "reg" : wanted;
  const set = (key: string, value: string | null) =>
    setParams((p) => {
      if (value === null) p.delete(key);
      else p.set(key, value);
      return p;
    });
  const failed = [file, season === null ? index : null].find((f) => f?.state === "error");
  return (
    <>
      <Around home index={index} season={season} />
      <PageHeader title="Players" note="Who leads at each position, and where the ball goes.">
        {season !== null && <SeasonSelect season={season} seasons={seasons} onChange={(s) => set("season", String(s))} />}
        {data?.post && <TypeSwitch type={type} onChange={(t) => set("type", t === "post" ? "post" : null)} />}
      </PageHeader>
      {failed?.state === "error" ? (
        <Notice tone="bad" title="The leaders could not be loaded">{failed.message}</Notice>
      ) : file?.state === "missing" || (season === null && index?.state === "missing") ? (
        <Notice title={season === null ? "Nothing has been published yet" : `Nothing for ${season}`}>Choose another season.</Notice>
      ) : data ? (
        <div className={shared.stack}>
          {type !== wanted && <Notice title={`No playoff games in ${data.season}`}>Showing the regular season.</Notice>}
          <Leaders data={data} table={data[type]!} type={type} strips={strips?.state === "ok" ? strips.data : null} waiting={strips === null} />
        </div>
      ) : (
        <div className={shared.loading}>
          <Notice title="Loading…" />
        </div>
      )}
    </>
  );
}

const stripsOf = (s: Strips | null, type: SeasonType, group: PositionGroup): Record<string, PassStrip | RunStrip> => s?.[type]?.[group === "QB" ? "passing" : group === "RB" ? "rushing" : "receiving"] ?? {};

function Leaders({ data, table, type, strips, waiting }: { data: PlayerLeaders; table: LeaderTable; type: SeasonType; strips: Strips | null; /** The drawings are still loading: keep their room. */ waiting: boolean }) {
  const [params, setParams] = useAddress();
  const box = useRef<HTMLDivElement>(null);
  const choice = useMemo(() => readChoice(params, table.rows), [params, table]);
  const { group, sort, everyone } = choice;
  const rows = useMemo(() => ranked(table.rows, choice), [table, choice]);
  const runs = group === "RB";
  const extent = runs ? RUN_EXTENT : PASS_EXTENT;
  // One scale for the position, whoever is shown: a play is as tall in every row.
  const [byId, peak] = useMemo(() => {
    const all = stripsOf(strips, type, group);
    return [all, Math.max(1, ...table.rows.flatMap((r) => (r.positionGroup === group && all[r.id] ? [smallPeak(all[r.id]!, extent)] : [])))];
  }, [strips, type, group, table, extent]);

  const change = (edit: (p: URLSearchParams) => void, replace = true) =>
    setParams((p) => {
      edit(p);
      return p;
    }, { replace });
  const top = () => box.current?.scrollTo({ top: 0 });
  // A sort belongs to its position and columns, and axes to their position.
  const setGroup = (g: PositionGroup) => {
    change((p) => {
      p.set("pos", g);
      for (const k of ["sort", "dir", "cols", "x", "y"]) p.delete(k);
    }, false);
    box.current?.scrollTo({ top: 0, left: 0 });
  };
  const setColumns = (s: ColumnSet) => {
    change((p) => {
      if (s === "main") p.delete("cols");
      else p.set("cols", s);
      for (const k of ["sort", "dir"]) p.delete(k);
    });
    box.current?.scrollTo({ top: 0, left: 0 });
  };
  const onSort = (id: MetricId) => {
    change((p) => sortBy(p, readChoice(p, table.rows), id));
    top();
  };
  const counted = METRIC_BY_ID[QUALIFY[group].metric].label.toLowerCase();
  const bar = barText(table, group, type, counted, QUALIFY[group].full);
  const soFar = type === "reg" && table.qualifyScale < 1 ? `Through week ${table.throughWeek}.` : "";
  const query = `?season=${data.season}${type === "post" ? "&type=post" : ""}`;
  const plot = params.get("show") === "plot";
  const metric = METRIC_BY_ID[sort];
  return (
    <>
      <div className={css.controls}>
        <Segmented label="Position" options={POSITION_GROUPS.map((g) => ({ value: g, label: g }))} value={group} onChange={setGroup} />
        <Segmented label="How they are shown" options={[{ value: "table", label: "Table" }, { value: "plot", label: "Plot" }]} value={plot ? "plot" : "table"} onChange={(v) => change((p) => (v === "plot" ? p.set("show", "plot") : p.delete("show")), false)} />
        {!plot && (
          <Segmented label="Who is listed" options={[{ value: "bar", label: "Qualified" }, { value: "all", label: "All" }]} value={everyone ? "all" : "bar"} onChange={(v) => change((p) => (v === "all" ? p.set("who", "all") : p.delete("who")))} />
        )}
        {!plot && (
          <label className={`${shared.pick} ${css.columns}`}>
            <span>Columns</span>
            <select value={choice.set} onChange={(e) => setColumns(e.target.value as ColumnSet)}>
              {setsOf(group, table.rows).map((s) => (
                <option key={s} value={s}>
                  {SET_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {plot ? (
        <Scatter table={table} group={group} plural={PLURAL[group]} query={query} note={<p>Qualified means {bar}. {soFar}</p>} />
      ) : (
        <>
          <p className={css.sorted} role="status">
            <b>
              {rows.length} {everyone ? "" : "qualified "}
              {PLURAL[group]}, by {metric.label.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase())}
              {metric.higherIsBetter === null ? (choice.dir === "desc" ? ", highest first" : ", lowest first") : choice.dir === (metric.higherIsBetter ? "desc" : "asc") ? ", best first" : ", worst first"}.
            </b>{" "}
            {metric.description}
          </p>
          {rows.length ? (
            <Table box={box} rows={rows} choice={choice} table={table} strips={byId} waiting={waiting} peak={peak} query={query} onSort={onSort} />
          ) : (
            <Notice title={`No ${PLURAL[group]} have played enough yet`}>Choose All to see everyone who has played.</Notice>
          )}
          <div className={shared.note}>
            <p>
              Qualified means {bar}.
              {everyone && " Players short of that are marked, and have no drawing: a few plays can put anyone on top."}{" "}
              {soFar}
            </p>
            <p className={css.legend}>
              {strips === null && !waiting && <span>The drawings that go beside each name could not be loaded. The numbers are not affected.</span>}
              {(strips !== null || waiting) && <>
              <span>
                {runs
                  ? `Beside each name are his called runs by yards gained, one row a gap, from left end at the top to right end. Runs of more than ${RUN_EXTENT.hi} yards stand at the edge.`
                  : `Beside each name are ${group === "QB" ? "his throws" : "the throws to him"} by depth, in three rows: left at the top, middle, right.`}{" "}
                Taller means more plays, on one scale for the whole table.
              </span>
              {([["complete", runs ? "Gain" : "Caught"], ["incomplete", runs ? "No gain or loss" : "Not caught"], ["touchdown", "Touchdown, a dot over the pile"], ...(runs ? [] : [["interception", "Intercepted, a tick under the line"] as const])] as const).map(([r, label]) => (
                <span key={r} className={css.swatch} data-result={r}>
                  {label}
                </span>
              ))}
              </>}
            </p>
          </div>
        </>
      )}
    </>
  );
}

/** Yard marks over the drawings, at the same places as in them. */
function Scale({ runs }: { runs: boolean }) {
  const extent = runs ? RUN_EXTENT : PASS_EXTENT;
  return (
    <span className={css.scale} aria-hidden="true">
      {(runs ? [0, 10, 20, 30] : [0, 20, 40]).map((y) => (
        <span key={y} style={{ left: `${xAt(y, extent, 100)}%` }}>
          {y}
        </span>
      ))}
    </span>
  );
}

/** Where each visit left the table, by the history entry. */
const places = new Map<string, { top: number; left: number }>();

function Table({ box, rows, choice, table, strips, waiting, peak, query, onSort }: {
  box: RefObject<HTMLDivElement | null>; rows: readonly Ranked[]; choice: Choice; table: LeaderTable; strips: Record<string, PassStrip | RunStrip>; waiting: boolean; peak: number; query: string; onSort: (id: MetricId) => void;
}) {
  const { group, columns, sort, dir } = choice;
  const { colorOf } = useTeamColors();
  const { favoriteTeam } = usePrefs();
  const { key } = useLocation();
  const [cameTo] = useState(key);
  // Going back lands on the row it was left at. A link can sort by a column that is off the
  // side: bring it in, once.
  useEffect(() => {
    const el = box.current;
    const was = places.get(cameTo);
    if (was) {
      el?.scrollTo(was); // not returned: newer browsers give a promise, which is no cleanup
      return;
    }
    const [name, on] = [el?.querySelector("thead th"), el?.querySelector("thead [aria-sort]")];
    if (!el || !name || !on) return;
    const [b, n, c] = [el, name, on].map((x) => x.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect];
    if (c.right > b.right) el.scrollBy({ left: c.left - n.right });
  }, [box, cameTo]);
  return (
    // Its own scrolling box, so the names stay at the side and the heads on top.
    <div ref={box} className={css.box} role="region" aria-label={`Leaders, ${PLURAL[group]}, ${SET_LABELS[choice.set].toLowerCase()}`} tabIndex={0} onScroll={(e) => places.set(key, { top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft })}>
      <table className={css.table}>
        <thead>
          <tr>
            <th scope="col">
              <span className={css.who}>
                <span>Player</span>
                {(waiting || Object.keys(strips).length > 0) && <Scale runs={group === "RB"} />}
              </span>
            </th>
            {columns.map((id) => (
              <th key={id} scope="col" aria-sort={id !== sort ? undefined : dir === "asc" ? "ascending" : "descending"}>
                <button type="button" title={METRIC_BY_ID[id].label} onClick={() => onSort(id)}>
                  {id === sort && <i aria-hidden="true">{dir === "asc" ? "▲" : "▼"}</i>}
                  <span aria-hidden="true">{METRIC_BY_ID[id].short}</span>
                  <span className="visually-hidden">{METRIC_BY_ID[id].label}</span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ row, place }) => (
            <Row key={row.id} row={row} place={place} columns={columns} sort={sort} strip={strips[row.id] ?? null} room={waiting && row.qualified ? stripRoom(group) : 0} peak={peak} query={query} color={colorOf(row.team)} favorite={row.team === favoriteTeam} />
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">Qualified average</th>
            {columns.map((id) => {
              const v = averageOf(table.rows, group, id);
              return <td key={id} data-sorted={id === sort}>{v === null ? "–" : formatAverage(id, v)}</td>;
            })}
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

const Row = memo(function Row({ row, place, columns, sort, strip, room, peak, query, color, favorite }: { row: LeaderRow; place: number | null; columns: readonly MetricId[]; sort: MetricId; strip: PassStrip | RunStrip | null; /** Height to keep for a drawing on its way. */ room: number; peak: number; query: string; color: string; favorite: boolean }) {
  return (
    <tr data-favorite={favorite}>
      <th scope="row" aria-label={row.name}>
        <span className={css.who}>
          <span className={css.name}>
            <span className={css.place}>{place ?? "–"}</span>
            <span>
              <Link to={`/players/${row.id}${query}`}>{row.name}</Link>
              <small className={css.team} style={{ "--swatch": color } as CSSProperties}>
                {row.team}
                {!row.qualified && <em> · few plays</em>}
              </small>
            </span>
          </span>
          {strip ? <SmallStrip strip={strip} peak={peak} name={row.name} /> : room > 0 && <span style={{ height: room }} />}
        </span>
      </th>
      {columns.map((id) => {
        const v = row.metrics[id];
        return <td key={id} data-metric={id} data-sorted={id === sort}>{v === undefined ? "–" : formatMetric(id, v)}</td>;
      })}
    </tr>
  );
});
