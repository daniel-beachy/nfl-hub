import { useCallback, useEffect, useMemo, useState } from "react";
import { leagueSchema, passPlay, playsFileSchema, runPlay, type League, type PassPlay, type PlaysFile, type RunPlay, type SeasonType } from "../../../../shared/players.ts";
import { useAddress } from "../../lib/useAddress.ts";
import { FIELD_VIEWS, setPrefs, usePrefs, type FieldView } from "../../lib/prefs.ts";
import { useData } from "../../lib/useData.ts";
import { PassField, ViewSwitch } from "../../ui/field/PassField.tsx";
import { passExtent } from "../../ui/field/geometry.ts";
import { describePass, describeRun, leftOutText, signed, type LeagueMode } from "../../ui/field/model.ts";
import { usePlayState } from "../../ui/field/parts.tsx";
import { passPeak, PassSideView, runPeak, RunSideView } from "../../ui/field/SideView.tsx";
import { runResult } from "../../ui/field/strips.ts";
import { Card, Notice, Segmented } from "../../ui/primitives.tsx";
import { DOWN_LABELS, DOWNS, filtering, NEAR, NEAR_LABELS, NO_FILTERS, passes, readFilters, writeFilters, type Filters } from "./filters.ts";
import type { FieldKind } from "./headline.ts";
import { PlayList, SORTS, type ListedPlay, type Sort } from "./PlayList.tsx";
import { nextWeek, playFrom, weeksOf } from "./season.ts";
import css from "./Players.module.css";

// A player's plays on the field: which kind (throws, targets, runs), which view, and the
// situation, with the same plays as a list. A second player gets a field of his own on the
// same scale. Everything chosen is in the address, so a link opens the same picture.

const KIND_LABELS: Record<FieldKind, string> = { throws: "Throws", targets: "Targets", runs: "Runs" };
const NOUN = { throws: "throw", targets: "target", runs: "run" } as const;
/** How long "Play the season" stays on a week. */
const WEEK_MS = 700;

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

export interface FieldPlayer {
  id: string;
  name: string;
  /** His official receiving totals: yards and touchdowns after a lateral are in them and in no target. */
  box?: { yards: number; touchdowns: number };
}
/** What one man did on a team's plays. In the address as `as`, for a man who both threw and caught. */
export type Role = "receiver" | "passer" | "runner";
const ROLES: Record<Role, string> = { receiver: "Receivers", runner: "Runners", passer: "Passers" };
const MODES: readonly LeagueMode[] = ["off", "share", "epa"];

/** "80 more yards and 1 more touchdown", or null when the targets add up to the box score. */
function lateralText(box: FieldPlayer["box"], targets: readonly PassPlay[]): string | null {
  if (!box) return null;
  const caught = targets.filter((p) => p.result === "complete" || p.result === "touchdown");
  const say = (d: number, noun: string) => (d === 0 ? null : `${Math.abs(d)} ${d > 0 ? "more" : "fewer"} ${noun}${Math.abs(d) === 1 ? "" : "s"}`);
  const parts = [say(box.yards - caught.reduce((t, p) => t + p.yards, 0), "yard"), say(box.touchdowns - targets.filter((p) => p.result === "touchdown").length, "touchdown")].filter((x) => x !== null);
  return parts.length ? parts.join(" and ") : null;
}
export interface PlayFieldProps {
  /** One player, or two to compare. */
  players: readonly [FieldPlayer] | readonly [FieldPlayer, FieldPlayer];
  season: number;
  type: SeasonType;
  /** What can be shown: with two players, what both have. */
  kinds: readonly FieldKind[];
}

export function PlayField({ players, season, type, kinds }: PlayFieldProps) {
  const [a, b] = players;
  const first = useData(`players/${season}/plays/${a.id}.json`, playsFileSchema);
  const second = useData(b ? `players/${season}/plays/${b.id}.json` : null, playsFileSchema);
  const league = useData(`players/${season}/league.json`, leagueSchema);
  if (kinds.length === 0) {
    return b ? (
      <Card title="On the field">
        <Notice title="Nothing to compare here">{a.name} and {b.name} have no kind of play in common.</Notice>
      </Card>
    ) : null;
  }
  const files = b ? [first, second] : [first];
  if (files.some((f) => f === null)) return <Card title="On the field"><div className={css.waiting}><Notice title="Loading plays" /></div></Card>;
  const bad = files.find((f) => f!.state !== "ok");
  if (bad) {
    return (
      <Card title="On the field">
        <Notice tone={bad.state === "error" ? "bad" : "neutral"} title="The play list could not be loaded">{bad.state === "error" ? bad.message : "Nothing has been published for this season yet."}</Notice>
      </Card>
    );
  }
  const loaded = files.flatMap((f) => (f?.state === "ok" ? [f.data] : []));
  // A kind can be in the box score with nothing to draw: a kneel-down is a carry.
  const drawable = kinds.filter((k) => loaded.every((f) => hasPlays(f, type, k)));
  if (drawable.length === 0) {
    const out = b ? null : kinds.map((k) => loaded[0]![k]?.leftOut[type]).flatMap((l) => (l ? leftOutText(l) : null) ?? []);
    return (
      <Card title="On the field">
        <Notice title="Nothing to draw here">{b ? `${a.name} and ${b.name} have no kind of play in common.` : `${a.name} has no throw, target or called run that can be drawn.${out?.length ? ` Not counted: ${out.join(" and ")}.` : ""}`}</Notice>
      </Card>
    );
  }
  return (
    <FieldCard
      key={`${season}|${type}|${players.map((p) => p.id).join()}`} files={loaded} players={players} note={`${season} ${type === "reg" ? "regular season" : "playoffs"}`} type={type} kinds={drawable}
      league={league?.state === "ok" ? league.data[type] : null} leagueFailed={league !== null && league.state !== "ok"}
    />
  );
}

/** Whether a file has a play of this kind to draw. Scrambles are not called runs, so they don't count. */
const hasPlays = (f: PlaysFile, type: SeasonType, kind: FieldKind): boolean => {
  const mine = (game: number) => f.games[game]!.seasonType === type;
  return kind === "runs" ? (f.runs?.plays ?? []).some((t) => mine(t[0]) && t[9] === 0) : (f[kind]?.plays ?? []).some((t) => mine(t[0]));
};

/** Every play of one player's season type, by kind. A quarterback's scrambles are counted, not shown. */
function playsOf(file: PlaysFile, type: SeasonType) {
  const mine = (p: { game: { seasonType: SeasonType } }) => p.game.seasonType === type;
  const runs = (file.runs?.plays ?? []).map((t) => runPlay(file, t)).filter(mine);
  const designed = runs.filter((r) => !r.scramble);
  return {
    file,
    throws: (file.throws?.plays ?? []).map((t) => passPlay(file, t)).filter(mine),
    targets: (file.targets?.plays ?? []).map((t) => passPlay(file, t)).filter(mine),
    runs: designed,
    scrambles: runs.length - designed.length,
  };
}

export interface FieldCardProps {
  files: readonly PlaysFile[];
  players: readonly FieldPlayer[];
  /** "2025 regular season" */
  note: string;
  type: SeasonType;
  kinds: readonly FieldKind[];
  league: League["reg"] | null;
  /** The league's numbers could not be loaded, so nothing can be compared with them. */
  leagueFailed?: boolean;
  /** The one file is a team's: its plays name both men, and one man's can be picked out (who={id} in the address). */
  team?: boolean;
}
/** The card itself, for whoever has the files. Give it a new key for another season, season type or player. */
export function FieldCard({ files, players, note, type, kinds, league, leagueFailed = false, team = false }: FieldCardProps) {
  const [params, setParams] = useAddress();
  const prefs = usePrefs();
  const state = usePlayState();
  const comparing = files.length > 1;
  const kind = kinds.find((k) => k === params.get("plays")) ?? kinds[0]!;
  const view = FIELD_VIEWS.find((v) => v === params.get("view")) ?? (comparing ? prefs.fieldViewCompare : prefs.fieldView);
  const mode = MODES.find((m) => m === params.get("against")) ?? "off";
  const sort: Sort = SORTS.find((s) => s === params.get("list")) ?? "order";
  const search = params.toString();
  const filters = useMemo(() => readFilters(new URLSearchParams(search)), [search]);
  const change = (edit: (p: URLSearchParams) => void) =>
    setParams((p) => {
      edit(p);
      return p;
    }, { replace: true });
  const setFilters = (f: Partial<Filters>) => change((p) => writeFilters(p, { ...readFilters(p), ...f }));
  const setMode = (m: LeagueMode) => change((p) => (m === "off" ? p.delete("against") : p.set("against", m)));
  const setView = (v: FieldView) => {
    setPrefs(comparing ? { fieldViewCompare: v } : { fieldView: v });
    change((p) => p.set("view", v));
  };

  const sides = useMemo(() => files.map((f, i) => ({ ...playsOf(f, type), key: f.id, name: players[i]!.name })), [files, players, type]);
  // One scale for every side, worked out from every play: a filter or a second player never bends it.
  const passScale = useMemo(() => {
    if (kind === "runs") return null;
    const each = sides.map((s) => s[kind]);
    return { extent: passExtent(each.flat().flatMap((p) => p.airYards ?? [])), peak: Math.max(...each.map(passPeak)) };
  }, [sides, kind]);
  const runScale = useMemo(() => (kind === "runs" ? Math.max(...sides.map((s) => runPeak(s.runs))) : 1), [sides, kind]);

  // The weeks he played, and the season played back: the last week shown while it runs, or
  // while the slider moves. It goes into the address as `to` when it comes to rest.
  const weeks = useMemo(() => weeksOf(files, type), [files, type]);
  const first = weeks[0]?.week ?? null;
  const last = weeks.at(-1)?.week ?? null;
  const [through, setThrough] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const range = useMemo(() => weeks.map((w) => w.week).filter((w) => filters.from === null || w >= filters.from), [weeks, filters.from]);
  const rest = through === last ? null : through;
  if (through !== null && !playing && rest === filters.to) setThrough(null);
  useEffect(() => {
    if (through === null) return;
    const id = setTimeout(() => {
      const next = playing ? nextWeek(range, through) : null;
      if (next !== null) setThrough(next);
      else if (playing) setPlaying(false);
      else setParams((p) => {
        writeFilters(p, { ...readFilters(p), to: rest });
        return p;
      }, { replace: true });
    }, playing ? WEEK_MS : 250);
    return () => clearTimeout(id);
  }, [through, playing, range, rest, setParams]);
  const play = () => {
    if (playing) return setPlaying(false);
    setThrough(playFrom(range, through ?? filters.to));
    setPlaying(true);
  };
  /** A choice of weeks by hand ends the playback, which leaves the last week where it had got to. */
  const setWeeks = (f: Partial<Filters>) => {
    setPlaying(false);
    setThrough(null);
    setFilters({ ...(through === null ? {} : { to: through }), ...f });
  };

  // On a team's field: whoever threw, caught or ran in plays of this kind, most plays first.
  const people = useMemo(() => {
    if (!team) return [];
    const by = new Map<string, { id: string; name: string; plays: number; role: Role }>();
    const add = (p: { id: string; name: string } | null, role: Role) => {
      if (!p) return;
      const k = `${role} ${p.id}`;
      by.set(k, { id: p.id, name: p.name, role, plays: (by.get(k)?.plays ?? 0) + 1 });
    };
    if (kind === "runs") sides[0]!.runs.forEach((r) => add(r.runner, "runner"));
    else sides[0]![kind].forEach((p) => (add(p.receiver, "receiver"), add(p.passer, "passer")));
    return [...by.values()].sort((a, b) => b.plays - a.plays);
  }, [team, sides, kind]);
  // A man who both threw and caught is two choices; without `as` it is the one he has more plays in.
  const both = people.filter((p) => p.id === params.get("who"));
  const who = both.find((p) => p.role === params.get("as")) ?? both[0] ?? null;
  const whoId = who?.id ?? null;
  const role = who?.role ?? null;
  const his = useCallback((p: PassPlay | RunPlay) => whoId === null || ("runner" in p ? p.runner : role === "passer" ? p.passer : p.receiver)?.id === whoId, [whoId, role]);

  const now = useMemo(() => (through === null ? filters : { ...filters, to: through }), [filters, through]);
  const on = filtering(now);
  const show = useCallback((p: PassPlay | RunPlay) => passes(now, p), [now]);
  const counts = useCallback((p: PassPlay | RunPlay) => show(p) && his(p), [show, his]);
  const shown = useMemo(() => sides.map((s) => ({ throws: s.throws.filter(counts), targets: s.targets.filter(counts), runs: s.runs.filter(counts) })), [sides, counts]);
  const named = comparing || team;

  // The list holds what the field shows: the same filters, and the results left switched on.
  const everyPlay = useMemo(
    () =>
      sides.flatMap((s, i): ListedPlay[] =>
        kind === "runs"
          ? s.runs.map((p, n) => ({ key: `${i}-${n}`, play: p, text: { ...describeRun(p), ...(named ? {} : { who: "" }) }, result: runResult(p) }))
          : s[kind].map((p, n) => {
              // On one man's own page his name on every row says nothing: only the other man is named.
              const other = kind === "throws" ? p.receiver && `To ${p.receiver.name}` : `From ${p.passer.name}`;
              return { key: `${i}-${n}`, play: p, text: { ...describePass(p), ...(named ? {} : { who: other ?? "" }) }, result: p.result };
            }),
      ).sort((a, b) => a.play.game.week - b.play.game.week), // stable: one player's plays stay in order within a week
    [sides, kind, named],
  );
  const { hidden } = state;
  const listed = useMemo(() => everyPlay.filter((x) => counts(x.play) && !hidden.has(x.result)), [everyPlay, counts, hidden]);

  // The address may name a week without a play of his (a bye, or the other man's game before
  // "Stop comparing"). The boxes say that week, because that is what the field shows.
  const [fromShown, toShown] = [now.from ?? first, now.to ?? last];
  const options = [...weeks, ...[...new Set([now.from, now.to])].flatMap((w) => (w === null || weeks.some((x) => x.week === w) ? [] : [{ week: w, label: `Week ${w}, no plays` }]))]
    .sort((x, y) => x.week - y.week).map((w) => ({ value: String(w.week), label: w.label }));

  const fieldOf = (i: number) => {
    const s = sides[i]!;
    const mine = shown[i]!;
    const label = `${s.name}${who ? `, ${who.name} only` : ""}, ${note}`;
    const leftOut = on || who ? undefined : s.file[kind]?.leftOut[type];
    if (kind === "runs") return <RunSideView label={label} plays={mine.runs} peak={runScale} league={on ? null : league?.rushing} leftOut={leftOut} state={state} />;
    if (kind === "targets") return <PassSideView label={label} noun="target" plays={mine.targets} {...passScale!} league={on ? null : league?.passing} leftOut={leftOut} state={state} />;
    // Compared, a field from above has no league shading: two players would each need their own switch.
    const passing = on || (comparing && view !== "side") ? null : league?.passing;
    return <PassField label={label} plays={s.throws} show={on ? show : undefined} focus={who ? his : null} view={view} onView={comparing ? undefined : setView} {...passScale!} league={passing} leftOut={leftOut} state={state} mode={mode} onMode={setMode} />;
  };
  const summaryOf = (i: number) => (kind === "runs" ? runSummary(shown[i]!.runs) : passSummary(shown[i]![kind], NOUN[kind]));
  const scrambled = sides.filter((s) => s.scrambles > 0);
  const laterals = kind === "targets" && !on && !who ? sides.flatMap((s, i) => {
    const t = lateralText(players[i]!.box, s.targets);
    return t ? [`${comparing ? `${s.name}'s` : "His"} official receiving total has ${t} than these targets: after a lateral, yards count for whoever took the ball, not for the man the pass was thrown to.`] : [];
  }) : [];
  const upright = kind !== "throws" || view === "side";

  return (
    <Card title="On the field" actions={kinds.length > 1 ? <Segmented label="Plays" options={kinds.map((k) => ({ value: k, label: KIND_LABELS[k] }))} value={kind} onChange={(k) => change((p) => (k === kinds[0] ? p.delete("plays") : p.set("plays", k)))} /> : undefined}>
      <div className={css.filters} tabIndex={-1} role="group" aria-label="Which plays">
        <Pick label="Down" value={filters.down} options={DOWNS.map((d) => ({ value: d, label: DOWN_LABELS[d] }))} onChange={(down) => setFilters({ down })} />
        <Pick label="Where" value={filters.near} options={NEAR.map((n) => ({ value: n, label: NEAR_LABELS[n] }))} onChange={(near) => setFilters({ near })} />
        {(weeks.length > 1 || filters.from !== null || filters.to !== null) && (
          <>
            <Pick label="From" value={String(fromShown)} options={options.filter((w) => Number(w.value) <= toShown!)} onChange={(w) => setWeeks({ from: Number(w) === first ? null : Number(w) })} />
            <Pick label="To" value={String(toShown)} options={options.filter((w) => Number(w.value) >= fromShown!)} onChange={(w) => setWeeks({ to: Number(w) === last ? null : Number(w) })} />
          </>
        )}
        {people.length > 0 && (
          <label className={css.pick}>
            <span>Player</span>
            <select
              value={who ? `${who.role} ${who.id}` : ""}
              onChange={(e) => {
                const next = people.find((p) => `${p.role} ${p.id}` === e.target.value);
                change((p) => {
                  p.delete("as");
                  if (!next) return p.delete("who");
                  p.set("who", next.id);
                  if (next.role !== "runner") p.set("as", next.role);
                });
              }}
            >
              <option value="">Everyone</option>
              {(["receiver", "runner", "passer"] as const).map((g) => {
                const mine = people.filter((p) => p.role === g);
                return mine.length > 0 ? (
                  <optgroup key={g} label={ROLES[g]}>
                    {mine.map((p) => (
                      <option key={p.id} value={`${g} ${p.id}`}>
                        {p.name}, {p.plays}
                      </option>
                    ))}
                  </optgroup>
                ) : null;
              })}
            </select>
          </label>
        )}
        {on && (
          <button type="button" className={css.quiet} onClick={(e) => {
            // The button goes away with the filters: the focus stays with them.
            e.currentTarget.parentElement?.focus({ preventScroll: true });
            setWeeks(NO_FILTERS);
          }}>
            Clear filters
          </button>
        )}
      </div>
      {range.length > 1 && (
        <div className={css.playback} role="group" aria-label="Play the season">
          <button type="button" className={css.quiet} onClick={play}>
            {playing ? "❚❚ Pause" : `▶ Play the ${type === "reg" ? "season" : "playoffs"}`}
          </button>
          <input
            type="range" min={0} max={range.length - 1} value={Math.max(0, range.findLastIndex((w) => w <= toShown!))} aria-label="Through week" aria-valuetext={`Week ${toShown}`}
            onChange={(e) => {
              setPlaying(false);
              setThrough(range[Number(e.target.value)]!);
            }}
          />
          <output>Through week {toShown}</output>
        </div>
      )}
      {!comparing ? (
        <>
          {/* Quiet while the season plays: a screen reader would read a new line every week. */}
          <p className={css.summary} role="status" aria-live={playing ? "off" : "polite"}>
            {summaryOf(0)}
          </p>
          <div className={css.fieldAndList}>
            {fieldOf(0)}
            <PlayList noun={NOUN[kind]} plays={listed} state={state} sort={sort} onSort={(s) => change((p) => (s === "order" ? p.delete("list") : p.set("list", s)))} />
          </div>
        </>
      ) : (
        <>
          {kind === "throws" && (
            <div className={css.switch}>
              <ViewSwitch view={view} onView={setView} />
            </div>
          )}
          <div className={css.pair} data-stacked={upright}>
            {sides.map((s, i) => (
              <section key={s.key} aria-label={s.name}>
                <h3>
                  <span className={css.key} data-side={i} aria-hidden="true" />
                  {s.name}
                </h3>
                <p className={css.summary} role="status" aria-live={playing ? "off" : "polite"}>
                  {summaryOf(i)}
                </p>
                {fieldOf(i)}
              </section>
            ))}
          </div>
          <p className={css.note}>Both on one scale: a yard is as wide and a {NOUN[kind]} as large for one as for the other. Results switched off for one are off for both.</p>
          <PlayList noun={NOUN[kind]} plays={listed} state={state} sort={sort} onSort={(s) => change((p) => (s === "order" ? p.delete("list") : p.set("list", s)))} />
        </>
      )}
      {kind === "runs" && scrambled.length > 0 && (
        <p className={css.note}>
          Called runs only. {scrambled.map((s) => `${comparing ? `${s.name}'s ` : ""}${s.scrambles === 1 ? "one scramble is" : `${s.scrambles} scrambles are`}`).join(" and ").replace(/^o/, "O")} left out here{team ? "." : " and counted in the carries above."}
        </p>
      )}
      {laterals.length > 0 && <p className={css.note}>{laterals.join(" ")}</p>}
      {leagueFailed && !on && <p className={css.note}>The league's numbers could not be loaded, so there is nothing to compare with.</p>}
      {on && <p className={css.note}>League numbers cover every play, so they are hidden while a filter is on.</p>}
    </Card>
  );
}
