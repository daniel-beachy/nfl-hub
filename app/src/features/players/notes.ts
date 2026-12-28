import type { LeftOut, PassPlay, RunPlay } from "../../../../shared/players.ts";

// The sentences under a field that say why its plays do not add up to the box score.

/** Official season totals. They hold what a man gained after a lateral, which is in no target or run of his. */
export interface BoxTotals {
  targets: { yards: number; touchdowns: number };
  runs: { yards: number; touchdowns: number; carries: number };
}

/** "80 more yards and 1 more touchdown", or null when there is no difference. */
function difference(yards: number, touchdowns: number): string | null {
  const say = (d: number, noun: string) => (d === 0 ? null : `${Math.abs(d)} ${d > 0 ? "more" : "fewer"} ${noun}${Math.abs(d) === 1 ? "" : "s"}`);
  const parts = [say(yards, "yard"), say(touchdowns, "touchdown")].filter((x) => x !== null);
  return parts.length ? parts.join(" and ") : null;
}

/** `whose` is "His" or "Le'Veon Bell's". */
export function targetsNote(whose: string, box: BoxTotals | undefined, targets: readonly PassPlay[]): string | null {
  if (!box) return null;
  const caught = targets.filter((p) => p.result === "complete" || p.result === "touchdown");
  const diff = difference(box.targets.yards - caught.reduce((t, p) => t + p.yards, 0), box.targets.touchdowns - targets.filter((p) => p.result === "touchdown").length);
  return diff && `${whose} official receiving total has ${diff} than these targets: after a lateral, yards count for whoever took the ball, not for the man the pass was thrown to.`;
}

/**
 * The same for runs, scrambles included. Only said when every carry of his is among them:
 * a kneel-down or a carry the play-by-play names no runner for makes a difference of its own.
 */
export function runsNote(whose: string, box: BoxTotals | undefined, runs: readonly RunPlay[], leftOut: LeftOut | undefined): string | null {
  if (!box || box.runs.carries !== runs.length || Object.values(leftOut ?? {}).some((n) => n > 0)) return null;
  const diff = difference(box.runs.yards - runs.reduce((t, p) => t + p.yards, 0), box.runs.touchdowns - runs.filter((p) => p.touchdown).length);
  return diff && `${whose} official rushing total has ${diff} than these runs${runs.some((p) => p.scramble) ? " and scrambles" : ""}: after a lateral, yards count for whoever took the ball, not for the man who started the run.`;
}

/** Which scrambles are left out: "52 scrambles are", or by name when two players are compared. */
export function scramblesLeftOut(sides: readonly { name: string; scrambles: number }[], comparing: boolean): string | null {
  const some = sides.filter((s) => s.scrambles > 0);
  if (!some.length) return null;
  const each = some.map((s) => `${comparing ? `${s.name}'s ` : ""}${s.scrambles === 1 ? "one scramble" : `${s.scrambles} scrambles`}`);
  const text = `${each.join(" and ")} ${some.length === 1 && some[0]!.scrambles === 1 ? "is" : "are"} left out here`;
  return comparing ? text : text.replace(/^o/, "O");
}
