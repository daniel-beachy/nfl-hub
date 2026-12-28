import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { epTableSchema } from "../../../../shared/ep.ts";
import { normalizeSummary } from "../../lib/espn/game.ts";
import { parseSummary } from "../../lib/espn/schemas.ts";
import { viewAt } from "../../lib/espn/timeshift.ts";
import { analyze } from "./analysis.ts";
import { storyOf } from "./story.ts";

// Five real finals, checked by hand against their scoring summaries.

const root = join(import.meta.dirname, "../../../..");
const table = epTableSchema.parse(JSON.parse(readFileSync(join(root, "e2e/fixtures/data/live/ep-table.json"), "utf8")));
function load(id: string, cutoff = Infinity) {
  const p = parseSummary(JSON.parse(readFileSync(join(root, `app/src/lib/espn/fixtures/summary-${id}.json`), "utf8")));
  if (!p.ok) throw new Error(p.error);
  const view = viewAt(normalizeSummary(p.value, Date.now())!, cutoff);
  const a = analyze(view, table);
  return { view, a, story: storyOf(view, a) };
}
const text = (id: string) => {
  const s = load(id).story!;
  return [s.result, ...s.lines].join(" ");
};

describe("the story of a finished game (L2)", () => {
  it("a playoff blowout: SEA 41, SF 6", () => {
    expect(text("401772984")).toBe("The Seahawks won by 35. They never trailed, and led for good from Q1 14:47.");
  });
  it("a comeback: BUF 35 at NE 31, down 21", () => {
    expect(text("401772795")).toBe("The Bills won by 4. They trailed by as many as 21 (Q2 5:53) and went ahead for good at Q4 6:48. The lead changed hands 3 times. At the worst moment, after Q2 5:53, they had a 6% chance to win.");
  });
  it("overtime: JAX 30 at LV 29, won on a failed two-point pass", () => {
    expect(text("401772873")).toBe("The Jaguars won by 1 in overtime. They trailed by as many as 6 (Q2 0:35) and went ahead for good at OT 3:24. The lead changed hands 5 times. At the worst moment, after Q4 1:52, they had a 24% chance to win.");
  });
  it("a tie: GB 40 at DAL 40", () => {
    expect(text("401772921")).toBe("Nobody won: 40–40 after overtime. The Packers led by as many as 13, the Cowboys by as many as 3. The lead changed hands 7 times.");
    expect(load("401772921").story!.winner).toBeNull();
  });
  it("a playoff game in overtime: DEN 33, BUF 30", () => {
    const { story, a } = load("401772982");
    expect(story!.winner).toBe("DEN");
    expect(story!.result).toBe("The Broncos won by 3 in overtime.");
    // Playoff overtime is 15 minutes, so the line has to end inside it.
    expect(a.ot).toBe(900);
    expect(a.wp.at(-1)!.elapsed).toBeLessThanOrEqual(a.length);
  });

  it.each([["401772984", 1], ["401772795", 0], ["401772873", 0], ["401772921", 0.5], ["401772982", 1]])("the line of %s ends on the result and never runs backwards", (id, result) => {
    const { a } = load(id);
    expect(a.result).toBe(result);
    expect(a.wp.at(-1)!.wp).toBe(result);
    expect(a.wp.every((p, i) => i === 0 || p.elapsed >= a.wp[i - 1]!.elapsed)).toBe(true);
    expect(a.swings.length).toBeGreaterThanOrEqual(3);
    // A timeout, a kneel or "END GAME" is never what moved a game.
    expect(a.swings.filter((r) => /timeout|end|kneel/i.test(r.play.type) || /kneels/.test(r.play.text))).toEqual([]);
  });

  it("a winner that never trailed but let a big lead go: the lead is in it", () => {
    // Made-up scores on a real game's plays: 14-0, 14-14, 21-14.
    const { view } = load("401772984");
    const plays = view.plays.map((p, i) => ({ ...p, homeScore: i < 20 ? 0 : i < 100 ? 14 : 21, awayScore: i < 60 ? 0 : 14 }));
    const v = { ...view, plays, score: { home: 21, away: 14 } };
    const at = (i: number) => `Q${plays[i]!.period} ${plays[i]!.clock}`;
    expect(storyOf(v, analyze(v, table))!.lines[0]).toBe(`They led by as many as 14 (${at(20)}), let the 49ers draw level, and went ahead for good at ${at(100)}.`);
    // Seven points are no story.
    const small = plays.map((p) => ({ ...p, homeScore: Math.max(0, p.homeScore - 7), awayScore: Math.max(0, p.awayScore - 7) }));
    const w = { ...v, plays: small, score: { home: 14, away: 7 } };
    expect(storyOf(w, analyze(w, table))!.lines[0]).toMatch(/^They never trailed/);
  });

  it("says nothing before the viewer has seen the end", () => {
    const full = load("401772795").view;
    const { story, a, view } = load("401772795", full.plays.at(-1)!.at - 1);
    expect(view.status).toBe("in");
    expect(story).toBeNull();
    expect(a.result).toBeNull();
    // ESPN's own number stands as the newest one.
    expect(a.wp.at(-1)!.wp).toBe(a.rows.findLast((r) => r.play.homeWp !== null)!.play.homeWp);
  });
});
