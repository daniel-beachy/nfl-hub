import { getTeam, type TeamId } from "../../../../shared/teams.ts";
import type { GameView } from "../../lib/espn/timeshift.ts";
import { periodLabel } from "../../lib/periods.ts";
import { pct, type Analysis } from "./analysis.ts";

// A finished game in a few sentences (L2 of docs/cruise-queue.md): who won, whether they
// came from behind, when they went ahead for good. Counted from the plays' own scores and
// win probability, nothing else. Pure; tested in story.test.ts on five real finals.

export interface Story {
  /** Null for a tie. */
  winner: TeamId | null;
  /** "The Broncos won by 1." */
  result: string;
  /** How it went, one sentence each. */
  lines: string[];
}

/** The game on the scoreboard: every moment the score changed. */
interface Moment {
  home: number;
  away: number;
  when: string;
}

const at = (p: { period: number; clock: string }) => `${periodLabel(p.period)} ${p.clock}`;
const the = (t: TeamId) => `The ${getTeam(t).nickname}`;

/** A lead this big that got away is part of the story. */
const BIG_LEAD = 10;

/** Null until the game is final for the viewer. */
export function storyOf(view: GameView, a: Analysis): Story | null {
  if (view.status !== "final" || !view.score || a.result === null) return null;
  const moments: Moment[] = [];
  for (const p of view.plays) {
    const last = moments.at(-1) ?? { home: 0, away: 0 };
    if (p.homeScore !== last.home || p.awayScore !== last.away) moments.push({ home: p.homeScore, away: p.awayScore, when: at(p) });
  }
  const overtime = a.periods > 4;
  const leaderOf = (m: Moment): TeamId | null => (m.home > m.away ? view.home : m.away > m.home ? view.away : null);
  const leaders = moments.map(leaderOf).filter((t): t is TeamId => t !== null);
  const changes = leaders.filter((t, i) => i > 0 && t !== leaders[i - 1]).length;
  const changed = changes >= 3 ? `The lead changed hands ${changes} times.` : null;
  const most = (t: TeamId) => Math.max(0, ...moments.map((m) => (t === view.home ? m.home - m.away : m.away - m.home)));

  if (a.result === 0.5) {
    const [h, w] = [most(view.home), most(view.away)];
    const led = h && w ? `${the(view.away)} led by as many as ${w}, the ${getTeam(view.home).nickname} by as many as ${h}.` : h || w ? `${the(h ? view.home : view.away)} led by as many as ${h || w}; the ${getTeam(h ? view.away : view.home).nickname} never led.` : null;
    return { winner: null, result: `Nobody won: ${view.score.away}–${view.score.home}${overtime ? " after overtime" : ""}.`, lines: [led, changed].filter((l) => l !== null) };
  }

  const winner = a.result === 1 ? view.home : view.away;
  const loser = a.result === 1 ? view.away : view.home;
  const behind = most(loser);
  const forGood = moments[moments.findLastIndex((m) => leaderOf(m) !== winner) + 1];
  const deepest = moments.find((m) => (loser === view.home ? m.home - m.away : m.away - m.home) === behind);
  // Never behind, but a big lead was gone before the last time they went ahead.
  const lead = (m: Moment) => (winner === view.home ? m.home - m.away : m.away - m.home);
  const top = moments.slice(0, moments.findLastIndex((m) => leaderOf(m) !== winner) + 1).reduce<Moment | null>((b, m) => (lead(m) > (b ? lead(b) : 0) ? m : b), null);
  const lostLead = top && lead(top) >= BIG_LEAD ? { by: lead(top), when: top.when } : null;
  const lines: string[] = [];
  if (behind > 0 && forGood) lines.push(`They trailed by ${behind > 1 ? "as many as " : ""}${behind} (${deepest!.when}) and went ahead for good at ${forGood.when}.`);
  else if (forGood && lostLead) lines.push(`They led by as many as ${lostLead.by} (${lostLead.when}), let the ${getTeam(loser).nickname} draw level, and went ahead for good at ${forGood.when}.`);
  else if (forGood) lines.push(`They never trailed, and led for good from ${forGood.when}.`);
  if (changed) lines.push(changed);
  const chances = a.wp.map((p) => ({ chance: a.result === 1 ? p.wp : 1 - p.wp, row: p.row }));
  const low = chances.reduce((m, c) => (c.chance < m.chance ? c : m), chances[0] ?? { chance: 1, row: null });
  // Worth a sentence only when they were in real trouble.
  if (low.row && low.chance < 0.3) lines.push(`At the worst moment, after ${at(low.row.play)}, they had ${low.chance < 0.005 ? "less than a 1%" : `${/^(8|11|18)/.test(pct(low.chance)) ? "an" : "a"} ${pct(low.chance)}`} chance to win.`);
  return { winner, result: `${the(winner)} won by ${Math.abs(view.score.home - view.score.away)}${overtime ? " in overtime" : ""}.`, lines };
}
