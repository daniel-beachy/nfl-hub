import { withoutTry } from "../../../../shared/epa.ts";
import { teamFromGamebook, type TeamId } from "../../../../shared/teams.ts";
import { yardsToEndzone, type LivePlay } from "../../lib/espn/game.ts";

// What a play came to, read from the league's own description, which ESPN passes on.
// ESPN's structured fields answer a different question: `statYardage` is the net change
// with penalties in it, and `isTurnover` is also set on a blocked kick. Pure; tested in
// ruling.test.ts, and against the box scores of the fixture games in analysis.test.ts.

/** The ruling that stood: nothing before a replay review's "REVERSED", nothing of the try after a touchdown. */
export function ruling(text: string): string {
  const parts = withoutTry(text).split(/\bthe play was REVERSED\b\.?/);
  return parts.at(-1)!.trim();
}

const wiped = (text: string) => /- No Play\b/.test(text);

/**
 * The teams that gave the ball away on a play, one entry for each time: an interception,
 * or a fumble or muffed kick the other team recovered. The description prints "RECOVERED"
 * in capitals only when the ball changed hands. A blocked kick, a missed field goal and a
 * failed fourth down are not turnovers in a box score, so not here.
 */
export function giveaways(play: Pick<LivePlay, "text" | "type" | "turnover"> & { start: { team: TeamId | null } }, home: TeamId, away: TeamId): TeamId[] {
  const offense = play.start.team;
  const text = ruling(play.text);
  if (wiped(text) || !text) return [];
  const out: TeamId[] = [];
  let loose = false;
  for (const m of text.matchAll(/\b(?:(INTERCEPTED)|(FUMBLES|MUFFS)|RECOVERED by ([A-Z]{2,3})-|(in End Zone, Touchback))/g)) {
    if (m[1]) {
      if (offense) out.push(offense);
    } else if (m[2]) loose = true;
    else if (m[4]) {
      // Fumbled out through the end zone he was about to score in: the other team's ball. (A kick fumbled there is a touchback for the same team.)
      if (loose && offense && !/punt|kick/i.test(play.type)) out.push(offense);
      loose = false;
    }
    else if (loose) {
      const by = teamFromGamebook(m[3]!)?.id;
      if (by === home || by === away) out.push(by === home ? away : home);
      loose = false;
    }
  }
  // Some scores come in a short form ("Jaquan Brisker 57 Yd Interception Return"): there ESPN's flag is all there is.
  if (!out.length && play.turnover && offense && /interception|fumble/i.test(play.type)) return [offense];
  return out;
}

/**
 * How far from the end zone the offense lost a snap that got away ("FUMBLES (Aborted) at DEN 30, RECOVERED by
 * KC-F.Clark at DEN 28"), or null for any other play. The box score counts no yards for it, the drive does.
 */
export function lostSnapAt(play: Pick<LivePlay, "text"> & { start: { team: TeamId | null } }): number | null {
  const offense = play.start.team;
  const m = /\bFUMBLES \(Aborted\) at (?:[A-Z]{2,3} )?-?\d+\b[\s\S]*?\bRECOVERED by \S+ at ((?:[A-Z]{2,3} )?-?\d+)/.exec(ruling(play.text));
  return m && offense ? yardsToEndzone(m[1]!, offense) : null;
}

/**
 * Yards the offense is credited with on a pass or a run, as a box score counts them:
 * penalty yards left out, and a gain cut back to the spot of the offense's own foul when
 * the foul was in front of where the play ended. ESPN's own number when the description
 * gives none.
 */
export function gainOn(play: Pick<LivePlay, "text" | "yards"> & { start: { team: TeamId | null; yardsToEndzone: number | null } }): number | null {
  const offense = play.start.team;
  const text = ruling(play.text);
  if (/\bINTERCEPTED\b|\bpass incomplete\b/.test(text)) return 0;
  // "Geno Stone 32 Yd Interception Return": those are the defense's yards.
  if (/\b(?:Interception|Fumble) (?:Return|Recovery)\b/.test(text)) return 0;
  // A bad snap picked up and played on is one play, from there ("... for -5 yards. FUMBLES, and recovers at KC 35. C.Oladokun pass ... for 12 yards").
  const live = text.replace(/^(?:(?!\bfor |\bsacked\b|\bpass\b)[\s\S])*\bfor (?:-?\d+ yards?|no gain)\. FUMBLES, (?:and recovers|recovered by \S+) at (?:[A-Z]{2,3} )?-?\d+\.(?=[\s\S]*\bfor (?:-?\d+ yards?|no gain))/, "");
  // Only up to a fumble or a flag: not what happened with the ball afterwards.
  const own = live.split(/\bFUMBLES\b|\bPENALTY\b|\bPenalty\b/)[0]!;
  const gains = [...own.matchAll(/\bfor (?:(-?\d+) yards?|no gain)\b/g)].map((m) => Number(m[1] ?? 0));
  // A snap that got away and went to the other team is worth nothing to the offense: ESPN's number is their return.
  if (!gains.length) return lostSnapAt(play) === null ? play.yards : 0;
  let gain = /\bLateral\b/.test(own) ? gains.reduce((s, g) => s + g, 0) : gains[0]!;
  const from = play.start.yardsToEndzone;
  if (!offense || from === null) return gain;
  const cutTo = (spot: string) => {
    const at = yardsToEndzone(spot, offense);
    if (at !== null) gain = Math.min(gain, from - at);
  };
  // A runner's or receiver's fumble that rolled back costs him those yards; a sack keeps its own.
  const fumble = /\bFUMBLES\b(?:(?!\bfor )[\s\S])*?\b(?:recovers|recovered by \S+(?: \S+)?|RECOVERED by \S+(?: \S+)?) at ((?:[A-Z]{2,3} )?-?\d+)/.exec(live);
  if (fumble && !/\bsacked\b/.test(own)) cutTo(fumble[1]!);
  for (const m of live.matchAll(/\bPENALTY on ([A-Z]{2,3})\b(?:(?!PENALTY)[\s\S])*?, \d+ yards?, enforced at ((?:[A-Z]{2,3} )?-?\d+)/g)) if (teamFromGamebook(m[1]!)?.id === offense) cutTo(m[2]!);
  return gain;
}
