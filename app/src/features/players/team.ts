import { passPlay, runPlay, type MetricId, type MetricValues, type PlaysFile, type PlaysPerson, type SeasonType, type TeamSeasonType } from "../../../../shared/players.ts";

// Who gets the ball on one team. The files' own target and carry shares count only the games
// a man played, so a team's add up to more than 100%. Here a share is of the whole season's
// targets or called runs, counted from the play list, which also has the odd man with no page
// of his own (a cornerback who catches passes).

export const TEAM_HEADLINE: readonly MetricId[] = ["epaPerDropback", "dropbackSuccess", "passYards", "sackRate", "epaPerCarry", "rushSuccess", "rushYards", "explosiveRunRate"];

export interface BallRow {
  id: string;
  name: string;
  /** False when he has no player page. */
  linked: boolean;
  /** Targets or called runs. */
  plays: number;
  /** Of all the team's, 0 to 1. */
  share: number;
  yards: number;
  /** Catches of targets for a receiver, plays with positive EPA for a runner; 0 to 1. */
  rate: number;
  epaEach: number;
}
type Tally = { person: PlaysPerson; plays: number; yards: number; good: number; epa: number };

const rows = (tally: Map<string, Tally>, metrics: Map<string, MetricValues>, of: { yards: MetricId | null; rate: MetricId; epaEach: MetricId }): BallRow[] => {
  const all = [...tally.values()];
  const total = all.reduce((t, x) => t + x.plays, 0);
  return all
    .map(({ person, plays, yards, good, epa }) => {
      // The file's own number where there is one: it also has yards from a lateral.
      const m = metrics.get(person.id);
      return { id: person.id, name: person.name, linked: m !== undefined, plays, share: plays / total, yards: (of.yards && m?.[of.yards]) ?? yards, rate: m?.[of.rate] ?? good / plays, epaEach: m?.[of.epaEach] ?? epa / plays };
    })
    .sort((a, b) => b.plays - a.plays || a.name.localeCompare(b.name));
};
function count(tally: Map<string, Tally>, person: PlaysPerson, yards: number, good: boolean, epa: number): void {
  const t = tally.get(person.id) ?? { person, plays: 0, yards: 0, good: 0, epa: 0 };
  t.plays++;
  t.yards += yards;
  t.good += good ? 1 : 0;
  t.epa += epa;
  tally.set(person.id, t);
}

/** Receivers by targets and runners by called runs, most first. A throw to nobody and a scramble are nobody's. */
export function whoGetsTheBall(file: PlaysFile, part: Pick<TeamSeasonType, "players">, type: SeasonType): { receivers: BallRow[]; runners: BallRow[] } {
  const metrics = new Map(part.players.map((p) => [p.id, p.metrics]));
  const [targets, runs] = [new Map<string, Tally>(), new Map<string, Tally>()];
  for (const p of (file.throws?.plays ?? []).map((t) => passPlay(file, t))) {
    if (p.game.seasonType !== type || !p.receiver) continue;
    const caught = p.result === "complete" || p.result === "touchdown";
    count(targets, p.receiver, caught ? p.yards : 0, caught, p.epa);
  }
  for (const r of (file.runs?.plays ?? []).map((t) => runPlay(file, t))) if (r.game.seasonType === type && !r.scramble) count(runs, r.runner, r.yards, r.epa > 0, r.epa);
  return {
    receivers: rows(targets, metrics, { yards: "recYards", rate: "catchRate", epaEach: "epaPerTarget" }),
    // His rushing yards would count a quarterback's scrambles too.
    runners: rows(runs, metrics, { yards: null, rate: "rushSuccess", epaEach: "epaPerCarry" }),
  };
}

/** The weeks each passer threw in: how a change of quarterback shows. */
export function weeksThrown(file: PlaysFile, type: SeasonType): Map<string, number[]> {
  const by = new Map<string, Set<number>>();
  for (const p of (file.throws?.plays ?? []).map((t) => passPlay(file, t))) {
    if (p.game.seasonType === type) by.set(p.passer.id, (by.get(p.passer.id) ?? new Set()).add(p.game.week));
  }
  return new Map([...by].map(([id, w]) => [id, [...w].sort((a, b) => a - b)]));
}
/** "1 to 5, 8, 10, 11" */
export function rangesText(weeks: readonly number[]): string {
  const runs: [number, number][] = [];
  for (const w of weeks) {
    const last = runs.at(-1);
    if (last && w === last[1] + 1) last[1] = w;
    else runs.push([w, w]);
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : b === a + 1 ? `${a}, ${b}` : `${a} to ${b}`)).join(", ");
}
