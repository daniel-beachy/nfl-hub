// What a viewer who has reached `cutoff` may see of the score, worked out from the fixture alone.

export interface FixturePlay {
  id: string;
  wallclock: string;
  homeScore: number;
  awayScore: number;
  text?: string;
  type?: { text: string };
  scoringPlay?: boolean;
  scoringType?: { name: string };
}

const TRY_MS = 90_000;

/** "7–3" at the cutoff, away first. A touchdown just seen is worth 6: ESPN's row holds the try too, which is still to come. */
export function scoreAt(plays: readonly FixturePlay[], cutoff: number): string {
  const visible = plays.filter((p) => Date.parse(p.wallclock) <= cutoff);
  const last = visible.at(-1)!;
  const before = visible.at(-2) ?? { homeScore: 0, awayScore: 0 };
  if (last.scoringType?.name !== "touchdown" || cutoff >= Date.parse(last.wallclock) + TRY_MS) return `${last.awayScore}–${last.homeScore}`;
  return last.homeScore > before.homeScore ? `${before.awayScore}–${before.homeScore + 6}` : `${before.awayScore + 6}–${before.homeScore}`;
}

/** Whether the newest drive has just ended with a score the viewer has seen. */
export function justScored(plays: readonly FixturePlay[], cutoff: number): boolean {
  return plays.filter((p) => Date.parse(p.wallclock) <= cutoff).findLast((p) => !/timeout|end period|two-minute/i.test(p.type?.text ?? ""))?.scoringPlay === true;
}
