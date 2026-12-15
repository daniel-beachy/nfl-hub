import { describe, expect, it } from "vitest";
import type { Row } from "../nflverse/read.ts";
import { buildOfficialGame, buildSeason, MIN_ROWS } from "./official.ts";

let id = 0;
const row = (more: Partial<Row>): Row => ({ game_id: "2025_01_A_H", play_id: ++id, qtr: 1, time: "10:00", posteam: "ARI", defteam: "NO", down: 1, yardline_100: 75, play_type: "run", epa: 0.25, home_wp_post: 0.5, touchdown: 0, two_point_attempt: 0, passer_player_name: null, rusher_player_name: "J.Conner", receiver_player_name: null, ...more }) as Row;
const meta = { gameId: "2025_01_A_H", season: 2025, week: 1, espnId: "401772718", home: "NO", away: "ARI" };
/** Enough ordinary snaps for a game to count as complete. */
const filler = (n = MIN_ROWS) => Array.from({ length: n }, () => row({}));

describe("buildOfficialGame", () => {
  it("keeps snaps and kickoffs in play order, as ESPN lists them", () => {
    const rows = [
      row({ play_id: 1, play_type: null, posteam: null, time: "15:00" }), // GAME
      row({ play_id: 2, play_type: "kickoff", posteam: "ARI", defteam: "NO", down: null, yardline_100: 35, epa: -0.4, time: "15:00", home_wp_post: 0.57 }),
      row({ play_id: 4, time: "09:28", passer_player_name: "K.Murray", rusher_player_name: null, receiver_player_name: "T.McBride", play_type: "pass", epa: 0.9034 }),
      row({ play_id: 3, time: "14:56" }),
      row({ play_id: 5, play_type: null, time: "09:00" }), // timeout
      ...filler(),
    ];
    const g = buildOfficialGame(rows, meta, "2026-11-28T19:12:15Z")!;
    expect(g.plays[0]).toEqual([1, "15:00", "NO", null, null, null, 0.57, null, "J.Conner", null]);
    expect(g.plays[1]![1]).toBe("14:56");
    expect(g.plays[2]).toEqual([1, "9:28", "ARI", 1, 75, 0.903, 0.5, "K.Murray", null, "T.McBride"]);
    expect(g.plays).toHaveLength(3 + MIN_ROWS);
    expect(g).toMatchObject({ espnId: "401772718", home: "NO", away: "ARI", pbpUpdatedAt: "2026-11-28T19:12:15Z" });
  });

  it("drops the try and gives its win probability to the touchdown, through a timeout", () => {
    const rows = [
      ...filler(),
      row({ touchdown: 1, home_wp_post: 0.3, time: "02:43" }),
      row({ play_type: null, home_wp_post: 0.3 }), // timeout row: no play type
      row({ play_type: "extra_point", home_wp_post: 0.28, down: null }),
      row({ play_type: "kickoff", posteam: "NO", defteam: "ARI", home_wp_post: 0.29 }),
      row({ play_type: "two_point_attempt" as string, two_point_attempt: 1, home_wp_post: 0.1 }), // after a kickoff: not a touchdown's
    ];
    const g = buildOfficialGame(rows, meta, "x")!;
    expect(g.plays.at(-2)!.slice(0, 7)).toEqual([1, "2:43", "ARI", 1, 75, 0.25, 0.28]);
    expect(g.plays.at(-1)!.slice(0, 7)).toEqual([1, "10:00", "ARI", null, null, null, 0.29]);
    expect(g.plays).toHaveLength(MIN_ROWS + 2);
  });

  it("takes a game with too few rows as unfinished", () => {
    expect(buildOfficialGame(filler(MIN_ROWS - 1), meta, "x")).toBeNull();
  });
});

describe("buildSeason", () => {
  const games = [
    { game_id: "G1", season: 2025, week: 1, espn: "401", home_team: "NO", away_team: "ARI", home_score: 13, away_score: 20 },
    { game_id: "G2", season: 2025, week: 2, espn: null, home_team: "NO", away_team: "ARI", home_score: 1, away_score: 2 },
    { game_id: "G3", season: 2025, week: 3, espn: "403", home_team: "NO", away_team: "ARI", home_score: null, away_score: null },
  ] as Row[];
  const pbp = (gameIds: string[]) => gameIds.flatMap((g) => filler().map((r) => ({ ...r, game_id: g })));

  it("writes games with an ESPN id that are final", () => {
    const many = [...games, ...Array.from({ length: 30 }, (_, i) => ({ ...games[0]!, game_id: `X${i}`, espn: String(500 + i) }))];
    const r = buildSeason(pbp(["G1", "G2", "G3", ...Array.from({ length: 30 }, (_, i) => `X${i}`)]), many, 2025, "x");
    expect(r.files.map((f) => f.espnId)).toContain("401");
    expect(r.files).toHaveLength(31);
    expect(r.noEspnId).toEqual(["G2"]);
    expect(r.skipped).toEqual(["G3"]);
  });

  it("fails the season when most games cannot be built (a broken file, not a few unfinished games)", () => {
    expect(() => buildSeason(pbp(["G1", "G2", "G3"]), games, 2025, "x")).toThrow(/only 1 of 3 games/);
  });
});
