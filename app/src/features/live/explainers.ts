import type { GameView } from "../../lib/espn/timeshift.ts";
import { periodLabel } from "../../lib/periods.ts";
import { EXPLOSIVE, pct, signed, type Analysis, type PlayRow } from "./analysis.ts";

// Plan 9.1, "teach without dumbing down" (M2-7): every advanced stat on the Live pages
// has a tap-through explainer saying what it is, how it is worked out, what a good number
// looks like, and an example from this game's own plays (the delayed ones the viewer has
// seen, never later ones).

export type StatId = "epa" | "epaPerPlay" | "success" | "wp" | "wpa" | "explosive" | "passEpa" | "rushEpa" | "playerEpa" | "epaSource";

export interface Explainer {
  title: string;
  what: string;
  how: string;
  good: string;
  /** This game's own example, or null when the game has not given one yet. */
  example: string | null;
}

/** Cut at a word, never inside one. */
const short = (text: string, max = 90) => {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max * 0.6)).replace(/[\s,.;:(-]+$/, "")}…`;
};
const when = (r: PlayRow) => `${periodLabel(r.play.period)} ${r.play.clock}`;
const nick = (id: string | null) => id ?? "";

function extreme(rows: readonly PlayRow[], pick: (r: PlayRow) => number | null, dir: 1 | -1): PlayRow | null {
  let best: PlayRow | null = null;
  for (const r of rows) {
    const v = pick(r);
    if (v === null) continue;
    if (!best || v * dir > pick(best)! * dir) best = r;
  }
  return best;
}

export function explain(id: StatId, view: GameView | null, a: Analysis | null): Explainer {
  const rows = a?.rows.filter((r) => r.counts) ?? [];
  const sofar = view?.status === "final" ? "of the game" : "so far";
  switch (id) {
    case "epa": {
      const top = extreme(rows, (r) => r.epa, 1);
      const low = extreme(rows, (r) => r.epa, -1);
      return {
        title: "EPA: expected points added",
        what: "How much a play changed the number of points the offense can expect to score on this drive. It values a play by the situation it leaves, not just its yards: 4 yards on 3rd and 3 is worth far more than 4 yards on 3rd and 10.",
        how: "Every down, distance and field position has an expected-points value, measured from years of real NFL plays (1st and 10 at your own 25 is worth about +0.9; 1st and goal at the 1 about +5.4). EPA is the value after the snap minus the value before it. A touchdown counts as its points minus what the other team is expected to score after the kickoff; a turnover hands the value to the other team.",
        good: "Most plays fall between −1 and +1. Anything above +2 is a big play; below −2 is a disaster (sacks on 3rd down, interceptions).",
        example: top && low && top !== low ? `Best ${sofar}: ${when(top)}, ${nick(top.offense)}, “${short(top.play.text)}” ${signed(top.epa!, 1)}. Worst: ${when(low)}, ${nick(low.offense)}, “${short(low.play.text)}” ${signed(low.epa!, 1)}.` : null,
      };
    }
    case "epaPerPlay": {
      const t = view && a ? [a.teams.away, a.teams.home].filter((s) => s.epaPerPlay !== null) : [];
      return {
        title: "EPA per play",
        what: "An offense's average EPA over its passes and runs: the best single number for how well it is moving the ball, because it accounts for down, distance and field position.",
        how: "Add up the EPA of every pass (including sacks and scrambles) and every run, and divide by how many there were. Kicks, kneel-downs and penalties without a play are left out.",
        good: "Over a season, +0.10 per play is a good offense and +0.20 an elite one; 0 is average and −0.10 is poor. A single game swings much more.",
        example: t.length ? t.map((s) => `${s.team} ${signed(s.epaPerPlay!)} over ${s.plays} plays (${signed(s.epa!, 1)} in all)`).join("; ") + "." : null,
      };
    }
    case "success": {
      // A flag can make a sack a success: that teaches nothing about short gains.
      const plain = rows.filter((r) => r.gain !== null && !r.play.penalty && !/\bpenalty\b/i.test(r.play.text));
      const small = plain.filter((r) => r.success === true && r.gain! >= 1 && r.gain! <= 4);
      const yes = small.find((r) => r.gain! > 1) ?? small[0];
      const no = plain.find((r) => r.success === false && r.gain! >= 4);
      const parts = [yes && `${when(yes)}, “${short(yes.play.text, 70)}” gained only ${yes.gain} ${yes.gain === 1 ? "yard" : "yards"} but was a success (${signed(yes.epa!)} EPA)`, no && `${when(no)}, “${short(no.play.text, 70)}” gained ${no.gain} and was not (${signed(no.epa!)})`].filter(Boolean);
      return {
        title: "Success rate",
        what: "The share of an offense's plays that left it better off than before the snap. It rewards staying on schedule, and one long play cannot inflate it the way it inflates yards per play.",
        how: "A play is a success when its EPA is above zero. Success rate is successful plays divided by all passes and runs.",
        good: "Around 45% is average for an NFL offense; 50% is very good. Above 55% in a game usually wins it.",
        example: parts.length ? `${parts.join("; ")}.` : null,
      };
    }
    case "wp": {
      const first = a?.wp[0];
      const last = a?.wp.at(-1);
      return {
        title: "Win probability",
        what: "The chance each team wins from the current situation: score, time left, down, distance, field position and timeouts.",
        how:
          a?.wpSource === "nflverse"
            ? "This finished game shows nflverse's win probability, from the official play-by-play published after the game (nflfastR's model of past games, a play's value after any try). During a game the page shows ESPN's live numbers instead; the two often differ, by 9 points on average. nflverse's starts every game close to even, because it does not know which team is better, so early on it can say something else than the pregame odds. The hub does not compute its own."
            : "These are ESPN's own live numbers, published after every play, from its model of thousands of past games. The hub does not compute its own. Before kickoff the hub model's pregame odds are shown instead.",
        good: "It is a probability, not a prediction: a team at 80% still loses one game in five. Watch the swings rather than the level.",
        example: view && first && last ? `${view.home} stood at ${pct(first.wp)} after the first play and ${pct(last.wp)} after ${when(last.row)}.` : null,
      };
    }
    case "wpa": {
      const big = a?.swings[0];
      return {
        title: "Win probability added (WPA)",
        what: "How much one play changed a team's chance of winning. Unlike EPA it cares about the score and the clock, so a 3-yard run can be huge late in a close game and meaningless in a blowout.",
        how: `Win probability after the play minus win probability after the play before, from ${a?.wpSource === "nflverse" ? "nflverse's" : "ESPN's"} numbers. The feed shows it for the team that gained.`,
        good: `Most plays move it by under 2 percentage points. A swing of 10 points or more is one of the game's turning points. ${view?.status === "final" ? "The three biggest are" : "The biggest, up to five, are"} numbered on the chart and listed with it.`,
        example: big && view ? `Biggest ${sofar}: ${when(big)}, “${short(big.play.text)}” moved ${(big.wpa! > 0 ? view.home : view.away)} ${Math.abs(big.wpa! * 100).toFixed(1)} percentage points.` : null,
      };
    }
    case "explosive": {
      const best = extreme(
        rows.filter((r) => r.explosive),
        (r) => r.gain,
        1,
      );
      return {
        title: "Explosive plays",
        what: "Long gains. Offenses that produce them score far more often, because they skip the downs where drives usually die.",
        how: `A completed pass or scramble of ${EXPLOSIVE.pass} yards or more, or a run of ${EXPLOSIVE.rush} or more, counted from the play's own yardage.`,
        good: "An NFL offense averages about 5 a game. Eight or more is a big day.",
        example: best ? `Longest ${sofar}: ${when(best)}, ${nick(best.offense)}, “${short(best.play.text)}”.` : null,
      };
    }
    case "passEpa":
    case "rushEpa": {
      const pass = id === "passEpa";
      const t = view && a ? [a.teams.away, a.teams.home].filter((s) => (pass ? s.passEpa : s.rushEpa) !== null) : [];
      return {
        title: pass ? "EPA per dropback" : "EPA per carry",
        what: pass ? "EPA per play on passing plays: every pass attempt, sack and scramble. Sacks count, because they are the quarterback's and the line's to avoid." : "EPA per play on designed runs (quarterback scrambles count as dropbacks instead).",
        how: `Total EPA on those plays divided by how many there were.`,
        good: pass ? "Passing is usually worth more than running: about +0.05 per dropback is average, +0.20 excellent." : "Running is usually a little below zero, about −0.05 per carry on average. Anything above 0 is a good day on the ground.",
        example: t.length ? t.map((s) => `${s.team} ${signed((pass ? s.passEpa : s.rushEpa)!)} on ${pass ? s.dropbacks : s.carries} ${pass ? "dropbacks" : "carries"}`).join("; ") + "." : null,
      };
    }
    case "playerEpa":
      return {
        title: "Player EPA",
        what: "The EPA of the plays a player was the passer, runner or target on, divided by how many there were: EPA per dropback for passers, per carry for runners, per target for receivers.",
        how: `${a?.epaSource === "official" ? "Each play is credited to the passer, runner and target nflverse names for it, or, where it has no row for the play, from ESPN's play text" : "Each play is credited from ESPN's play text"} (“B.Purdy pass short right to G.Kittle”). A target is credited with the whole play, including a bad throw, so per-target EPA mixes the receiver with his quarterback.`,
        good: "Small samples swing wildly: a receiver with two targets can be at +3.0. Look at players with ten or more plays.",
        example: null,
      };
    case "epaSource": {
      const o = a?.official;
      if (a?.epaSource === "official" && o) {
        const rest = o.counted - o.countedOfficial;
        return {
          title: "EPA: official (nflverse)",
          what: "This game is over and nflverse has published its play-by-play, so the EPA here is nflverse's official number (nflfastR's model), the one analysts quote, instead of the estimate worked out live.",
          how: `nflverse's plays carry no ESPN ids, so each is paired with ESPN's play by quarter, clock and team with the ball, in order. ${o.countedOfficial} of ${o.counted} passes and runs got their official EPA${rest > 0 ? `; the other ${rest} keep the estimate` : ""}.${a.wpSource === "nflverse" ? " Win probability is nflverse's too." : " Win probability stays ESPN's, because too few plays could be paired to draw nflverse's."}`,
          good: "The official numbers are final. During a game the page estimates EPA in your browser; on 2025 games the estimate's team totals were within 2 points of these about 85% of the time.",
          example: null,
        };
      }
      return {
        title: "Why “estimated”",
        what: "During a game, EPA is worked out in your browser from ESPN's play-by-play and an expected-points table the hub builds from nflverse every day.",
        how: "Checked against nflverse's official EPA on every 2025 game: per play the two agree closely (correlation 0.99), and a team's game total is within 2 points of the official one about 85% of the time.",
        good:
          view?.status === "final"
            ? "Good enough to follow a game. Once nflverse publishes this game's play-by-play (usually the next morning), the page shows the official numbers instead."
            : "Good enough to follow a game. Once the game is over and nflverse publishes its play-by-play (usually the next morning), the page shows the official numbers instead.",
        example: null,
      };
    }
  }
}
