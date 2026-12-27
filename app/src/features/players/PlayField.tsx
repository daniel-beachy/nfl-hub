import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router";
import { leagueSchema, passPlay, playsFileSchema, runPlay, type PassPlay, type PlaysFile, type RunPlay, type SeasonType } from "../../../../shared/players.ts";
import { FIELD_VIEWS, setPrefs, usePrefs, type FieldView } from "../../lib/prefs.ts";
import { useData } from "../../lib/useData.ts";
import { PassField } from "../../ui/field/PassField.tsx";
import { passExtent } from "../../ui/field/geometry.ts";
import { signed } from "../../ui/field/model.ts";
import { passPeak, PassSideView, runPeak, RunSideView } from "../../ui/field/SideView.tsx";
import { Card, Notice, Segmented } from "../../ui/primitives.tsx";
import { DOWN_LABELS, DOWNS, filtering, NEAR, NEAR_LABELS, NO_FILTERS, passes, readFilters, writeFilters, type Filters } from "./filters.ts";
import type { FieldKind } from "./headline.ts";
import css from "./Players.module.css";

// A player's plays on the field: which kind (throws, targets, runs), which view, and the
// situation. All of it is in the address, so a link opens the same picture.

const KIND_LABELS: Record<FieldKind, string> = { throws: "Throws", targets: "Targets", runs: "Runs" };

function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <label className={css.pick}>
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

const pct = (n: number, of: number) => `${Math.round((n / of) * 100)}%`;
/** What the plays shown add up to: the numbers that move when a filter does. */
function passSummary(plays: readonly PassPlay[], noun: string): string {
  if (!plays.length) return `No ${noun}s`;
  const done = plays.filter((p) => p.result === "complete" || p.result === "touchdown");
  const count = (r: PassPlay["result"]) => plays.filter((p) => p.result === r).length;
  return [
    `${plays.length} ${noun}${plays.length === 1 ? "" : "s"}`, `${pct(done.length, plays.length)} complete`, `${done.reduce((t, p) => t + p.yards, 0).toLocaleString("en-US")} yards`,
    `${count("touchdown")} TD`, `${count("interception")} INT`, `EPA ${signed(plays.reduce((t, p) => t + p.epa, 0) / plays.length)} each`,
  ].join(" · ");
}
function runSummary(plays: readonly RunPlay[]): string {
  if (!plays.length) return "No runs";
  const yards = plays.reduce((t, p) => t + p.yards, 0);
  return [`${plays.length} run${plays.length === 1 ? "" : "s"}`, `${yards.toLocaleString("en-US")} yards`, `${(yards / plays.length).toFixed(1)} a run`, `${plays.filter((p) => p.touchdown).length} TD`, `EPA ${signed(plays.reduce((t, p) => t + p.epa, 0) / plays.length)} each`].join(" · ");
}

export function PlayField({ id, name, season, type, kinds }: { id: string; name: string; season: number; type: SeasonType; kinds: readonly FieldKind[] }) {
  const file = useData(`players/${season}/plays/${id}.json`, playsFileSchema);
  const league = useData(`players/${season}/league.json`, leagueSchema);
  if (kinds.length === 0) return null;
  if (file === null) return <Card title="On the field"><div className={css.waiting}><Notice title="Loading plays" /></div></Card>;
  if (file.state !== "ok") {
    return (
      <Card title="On the field">
        <Notice tone={file.state === "error" ? "bad" : "neutral"} title="The play list could not be loaded">{file.state === "error" ? file.message : "Nothing has been published for this season yet."}</Notice>
      </Card>
    );
  }
  return <Fields key={`${season}|${type}`} file={file.data} label={`${name}, ${season} ${type === "reg" ? "regular season" : "playoffs"}`} type={type} kinds={kinds} league={league?.state === "ok" ? league.data[type] : null} />;
}

function Fields({ file, label, type, kinds, league }: { file: PlaysFile; label: string; type: SeasonType; kinds: readonly FieldKind[]; league: { passing: Parameters<typeof PassField>[0]["league"]; rushing: Parameters<typeof RunSideView>[0]["league"] } | null }) {
  const [params, setParams] = useSearchParams();
  const prefs = usePrefs();
  const kind = kinds.find((k) => k === params.get("plays")) ?? kinds[0]!;
  const view = FIELD_VIEWS.find((v) => v === params.get("view")) ?? prefs.fieldView;
  const search = params.toString();
  const filters = useMemo(() => readFilters(new URLSearchParams(search)), [search]);
  const change = (edit: (p: URLSearchParams) => void) =>
    setParams((p) => {
      edit(p);
      return p;
    }, { replace: true });
  const setFilters = (f: Filters) => change((p) => writeFilters(p, f));
  const setView = (v: FieldView) => {
    setPrefs({ fieldView: v });
    change((p) => p.set("view", v));
  };

  const inType = useCallback((p: { game: { seasonType: SeasonType } }) => p.game.seasonType === type, [type]);
  const throws = useMemo(() => (file.throws?.plays ?? []).map((t) => passPlay(file, t)).filter(inType), [file, inType]);
  const targets = useMemo(() => (file.targets?.plays ?? []).map((t) => passPlay(file, t)).filter(inType), [file, inType]);
  const runs = useMemo(() => (file.runs?.plays ?? []).map((t) => runPlay(file, t)).filter(inType), [file, inType]);
  const targetScale = useMemo(() => ({ extent: passExtent(targets.flatMap((p) => p.airYards ?? [])), peak: passPeak(targets) }), [targets]);
  const designed = useMemo(() => runs.filter((r) => !r.scramble), [runs]);
  const runScale = useMemo(() => runPeak(designed), [designed]);

  const on = filtering(filters);
  const show = useCallback((p: PassPlay | RunPlay) => passes(filters, p), [filters]);
  const shownTargets = useMemo(() => targets.filter(show), [targets, show]);
  const shownRuns = useMemo(() => designed.filter(show), [designed, show]);
  const scrambles = runs.length - designed.length;

  const games = file.games.filter((g) => g.seasonType === type);
  const weeks = games.map((g) => ({ value: String(g.week), label: `Week ${g.week} ${g.home ? "vs" : "at"} ${g.opponent}` }));
  const first = weeks[0]?.value ?? "";
  const last = weeks.at(-1)?.value ?? "";
  // The address may name a week he did not play: show the nearest one he did, inside the range asked for.
  const fromShown = weeks.find((w) => filters.from === null || Number(w.value) >= filters.from)?.value ?? last;
  const toShown = weeks.findLast((w) => filters.to === null || Number(w.value) <= filters.to)?.value ?? first;

  return (
    <Card title="On the field" actions={kinds.length > 1 ? <Segmented label="Plays" options={kinds.map((k) => ({ value: k, label: KIND_LABELS[k] }))} value={kind} onChange={(k) => change((p) => (k === kinds[0] ? p.delete("plays") : p.set("plays", k)))} /> : undefined}>
      <div className={css.filters} role="group" aria-label="Which plays">
        <Pick label="Down" value={filters.down} options={DOWNS.map((d) => ({ value: d, label: DOWN_LABELS[d] }))} onChange={(down) => setFilters({ ...filters, down })} />
        <Pick label="Where" value={filters.near} options={NEAR.map((n) => ({ value: n, label: NEAR_LABELS[n] }))} onChange={(near) => setFilters({ ...filters, near })} />
        {weeks.length > 1 && (
          <>
            <Pick label="From" value={fromShown} options={weeks.filter((w) => Number(w.value) <= Number(toShown))} onChange={(w) => setFilters({ ...filters, from: w === first ? null : Number(w) })} />
            <Pick label="To" value={toShown} options={weeks.filter((w) => Number(w.value) >= Number(fromShown))} onChange={(w) => setFilters({ ...filters, to: w === last ? null : Number(w) })} />
          </>
        )}
        {on && (
          <button type="button" className={css.clear} onClick={() => setFilters(NO_FILTERS)}>
            Clear filters
          </button>
        )}
      </div>
      <p className={css.summary} role="status">
        {kind === "throws" ? passSummary(throws.filter(show), "throw") : kind === "targets" ? passSummary(shownTargets, "target") : runSummary(shownRuns)}
      </p>
      {kind === "throws" && <PassField label={label} plays={throws} show={on ? show : undefined} view={view} onView={setView} league={on ? null : league?.passing} leftOut={on ? undefined : file.throws?.leftOut[type]} />}
      {kind === "targets" && <PassSideView label={label} noun="target" plays={shownTargets} extent={targetScale.extent} peak={targetScale.peak} league={on ? null : league?.passing} leftOut={on ? undefined : file.targets?.leftOut[type]} />}
      {kind === "runs" && <RunSideView label={label} plays={shownRuns} peak={runScale} league={on ? null : league?.rushing} leftOut={on ? undefined : file.runs?.leftOut[type]} />}
      {kind === "runs" && scrambles > 0 && <p className={css.note}>Called runs only. {scrambles === 1 ? "One scramble is" : `${scrambles} scrambles are`} left out here and counted in the carries above.</p>}
      {on && <p className={css.note}>League numbers cover every play, so they are hidden while a filter is on.</p>}
    </Card>
  );
}
