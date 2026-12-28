import type { PlaysGame, PlaysFile, SeasonType } from "../../../../shared/players.ts";

// The weeks a field can show, and which one "Play the season" shows next.

export interface Week { week: number; label: string }

/** The weeks of one season type any of these files has a game in. One player's weeks name the opponent; two players' cannot. */
export function weeksOf(files: readonly Pick<PlaysFile, "games">[], type: SeasonType): Week[] {
  const by = new Map<number, PlaysGame>();
  for (const f of files) for (const g of f.games) if (g.seasonType === type && !by.has(g.week)) by.set(g.week, g);
  return [...by.values()].sort((a, b) => a.week - b.week).map((g) => ({ week: g.week, label: files.length > 1 ? `Week ${g.week}` : `Week ${g.week} ${g.home ? "vs" : "at"} ${g.opponent}` }));
}

/**
 * The first and last week the boxes name. An end that is not set is his own first or last week,
 * unless the other end lies outside those: then it is that week, as nothing beyond it is shown.
 */
export function weeksShown(set: { from: number | null; to: number | null }, first: number | null, last: number | null): [number | null, number | null] {
  const from = set.from ?? (set.to !== null && first !== null ? Math.min(first, set.to) : first);
  const to = set.to ?? (set.from !== null && last !== null ? Math.max(last, set.from) : last);
  return [from, to];
}

/** Where playing starts: after the week shown now, or over again from the first when it already shows the last. */
export function playFrom(weeks: readonly number[], through: number | null): number | null {
  if (!weeks.length) return null;
  return through === null || through >= weeks.at(-1)! ? weeks[0]! : (weeks.find((w) => w > through) ?? weeks[0]!);
}
export const nextWeek = (weeks: readonly number[], through: number): number | null => weeks.find((w) => w > through) ?? null;
