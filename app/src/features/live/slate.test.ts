import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { modelSeasonSchema, type ModelSeason } from "../../../../shared/model.ts";
import { normalizeScoreboard, normalizeSummary } from "../../lib/espn/game.ts";
import { parseScoreboard, parseSummary } from "../../lib/espn/schemas.ts";
import { slateAt, viewAt, type SlateGameView } from "../../lib/espn/timeshift.ts";
import { groupSlate, hubHomeWin, parseWeek, weekKey, weekLabel, weekOptions } from "./slate.ts";

// A real scoreboard (2026-11-16: thirteen finals and the Monday night game), plus made-up
// live games, grouped as the slate page shows them.

const parsed = parseScoreboard(JSON.parse(readFileSync(join(import.meta.dirname, "../../lib/espn/fixtures/scoreboard-2026-11-16.json"), "utf8")));
if (!parsed.ok) throw new Error(parsed.error);
const slate = normalizeScoreboard(parsed.value, 0);
const view = slateAt([{ at: 0, value: slate }], Infinity)!;

describe("groupSlate", () => {
  it("splits live, upcoming and final, every game once", () => {
    const live: SlateGameView = { ...view.games[0]!, id: "x1", state: "in", kickoff: 2, syncing: false };
    const g = groupSlate({ ...view, games: [...view.games, live] }, null);
    expect(g.pinned).toBeNull();
    expect(g.live.map((x) => x.id)).toEqual(["x1"]);
    expect(g.upcoming.map((x) => x.id)).toEqual(["401873065"]);
    expect(g.final).toHaveLength(13);
    expect(g.final.every((x, i) => i === 0 || x.kickoff <= g.final[i - 1]!.kickoff)).toBe(true);
  });

  it("pins the favorite team's game first and does not list it twice", () => {
    const fav = view.games.find((x) => x.state === "post")!;
    const g = groupSlate(view, fav.home);
    expect(g.pinned?.id).toBe(fav.id);
    expect([...g.live, ...g.upcoming, ...g.final].some((x) => x.id === fav.id)).toBe(false);
  });

  it("keeps a syncing game with the live ones", () => {
    const syncing: SlateGameView = { ...view.games[0]!, state: "in", score: null, syncing: true };
    expect(groupSlate({ ...view, games: [syncing] }, null).live).toHaveLength(1);
  });
});

// ESPN's shape for a game that was called off, checked on 2022 week 17 (Buffalo at Cincinnati, "Canceled").
describe("cancelled and postponed games", () => {
  const event = (id: string, home: string, away: string, word: string) => ({
    id,
    date: "2026-11-15T18:00Z",
    competitions: [
      {
        competitors: [
          { homeAway: "home", team: { id: home }, score: "0" },
          { homeAway: "away", team: { id: away }, score: "0" },
        ],
        status: { displayClock: "0:00", period: 0, type: { state: "post", shortDetail: word } },
      },
    ],
  });
  const made = parseScoreboard({ events: [event("1", "4", "2", "Canceled"), event("2", "12", "13", "Postponed"), event("3", "22", "25", "Final")] });
  if (!made.ok) throw new Error(made.error);
  const v = slateAt([{ at: 0, value: normalizeScoreboard(made.value, 0) }], Infinity)!;

  it("have no score and stay out of the finals", () => {
    const g = groupSlate(v, null);
    expect(g.off.map((x) => [x.id, x.detail, x.score])).toEqual([["1", "Canceled", null], ["2", "Postponed", null]]);
    expect(g.final.map((x) => x.id)).toEqual(["3"]);
    expect(g.final[0]!.score).toEqual({ home: 0, away: 0 });
  });

  it("can still be the favorite's pinned game, once", () => {
    const g = groupSlate(v, "BUF");
    expect(g.pinned?.id).toBe("1");
    expect(g.off.map((x) => x.id)).toEqual(["2"]);
  });

  it("open as a page with ESPN's word and no score, however recent and with any delay", () => {
    const raw = parseSummary({ header: { id: "1", competitions: [{ ...event("1", "4", "2", "Canceled").competitions[0], date: "2026-11-15T18:00Z" }] } });
    if (!raw.ok) throw new Error(raw.error);
    const now = Date.parse("2026-11-15T19:00Z");
    for (const cutoff of [Infinity, now - 60_000]) expect(viewAt(normalizeSummary(raw.value, now)!, cutoff)).toMatchObject({ off: "Canceled", status: "final", score: null, plays: [] });
  });
});

describe("hubHomeWin", () => {
  const game = view.games.find((x) => x.id === "401873065")!;
  const date = new Date(game.kickoff).toISOString().slice(0, 10);
  const model = { current: { date, winDist: {}, games: [{ id: "m", week: 10, date, home: game.home, away: game.away, homeWinProb: 0.62 }] } } as unknown as ModelSeason;
  it("finds the model's pregame odds for the same two teams that week", () => {
    expect(hubHomeWin(model, game)).toBe(0.62);
  });
  it("works a played game's odds out from the ratings of that morning, the same number the file had listed", () => {
    const file = modelSeasonSchema.parse(JSON.parse(readFileSync(join(import.meta.dirname, "../../../../e2e/fixtures/data/model/2026.json"), "utf8")));
    const last = file.points.at(-1)!;
    const listed = file.current!.games.filter((g) => g.week === Math.min(...file.current!.games.map((x) => x.week)) + 1);
    expect(listed.length).toBeGreaterThan(5);
    // The file as it will be once those games are played: gone from the list, and newer points.
    const later = { ...file, current: null, points: [...file.points, { ...last, date: "2027-02-20" }] };
    let same = 0;
    for (const g of listed) {
      const p = hubHomeWin(later, { home: g.home, away: g.away, kickoff: Date.parse(`${g.date}T18:00:00Z`) })!;
      if (Math.abs(p - g.homeWinProb) < 0.0006) same++;
      expect(hubHomeWin(later, { home: g.home, away: g.away, kickoff: Date.parse(`${g.date}T18:00:00Z`), neutral: true })!).toBeLessThan(p);
    }
    // All but a game abroad, where the file knows there is no home advantage.
    expect(same).toBeGreaterThanOrEqual(listed.length - 1);
    // Newer than the last ratings: not known.
    expect(hubHomeWin({ ...file, current: null }, { home: "KC", away: "LV", kickoff: Date.parse("2027-02-14T18:00:00Z") })).toBeNull();
  });
  it("is null when the teams are swapped, the date is far off, or there is no model", () => {
    expect(hubHomeWin(model, { ...game, home: game.away, away: game.home })).toBeNull();
    expect(hubHomeWin(model, { ...game, kickoff: game.kickoff + 7 * 86_400_000 })).toBeNull();
    expect(hubHomeWin(null, game)).toBeNull();
  });
});

describe("choosing a week (M2-8)", () => {
  it("offers every regular week and the playoffs, 17 weeks in 2020 and 18 after", () => {
    expect(weekOptions(2020)).toHaveLength(17 + 4);
    expect(weekOptions(2025).map((o) => o.key)).toEqual([...Array.from({ length: 18 }, (_, i) => String(i + 1)), "wc", "div", "conf", "sb"]);
    // ESPN's week 4 of the postseason is the Pro Bowl: the Super Bowl is week 5.
    expect(weekOptions(2025).at(-1)).toEqual({ key: "sb", label: "Super Bowl", query: { season: 2025, seasonType: 3, week: 5 } });
  });

  it("reads the address, and ignores what it does not offer", () => {
    expect(parseWeek("2025", "3", 2026)).toEqual({ season: 2025, seasonType: 2, week: 3 });
    expect(parseWeek("2024", "conf", 2026)).toEqual({ season: 2024, seasonType: 3, week: 3 });
    for (const [s, w] of <[string | null, string | null][]>[["2019", "3"], ["2027", "3"], ["2020", "18"], ["2025", "19"], ["2025", "probowl"], ["x", "1"], [null, "1"], ["2025", null]]) {
      expect(parseWeek(s, w, 2026)).toBeNull();
    }
  });

  it("names the week the scoreboard shows", () => {
    expect(weekKey({ seasonType: 2, week: 15 })).toBe("15");
    expect(weekKey({ seasonType: 3, week: 5 })).toBe("sb");
    expect(weekKey({ seasonType: 3, week: 4 })).toBeNull();
    expect(weekKey({ seasonType: 1, week: 2 })).toBeNull();
    expect(weekLabel({ seasonType: 3, week: 1 })).toBe("Wild Card");
    expect(weekLabel({ seasonType: 2, week: 18 })).toBe("Week 18");
    expect(weekLabel(slate)).toBe("Week 10");
    // ESPN counts the preseason from the Hall of Fame game, and the Pro Bowl as a playoff week (Z1-8, Z1-21).
    expect([1, 2, 4].map((week) => weekLabel({ seasonType: 1, week }))).toEqual(["Hall of Fame Game", "Preseason Week 1", "Preseason Week 3"]);
    expect(weekLabel({ seasonType: 3, week: 4 })).toBe("Pro Bowl week");
    expect(weekLabel({ seasonType: 4, week: 1 })).toBeNull();
  });
});
