import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { epTableSchema } from "../../../../shared/ep.ts";
import { estimateEpa, teamEpa } from "../../../../shared/epa.ts";
import { normalizeSummary } from "../../lib/espn/game.ts";
import { summaryAt } from "../../lib/espn/replay.ts";
import { parseSummary } from "../../lib/espn/schemas.ts";
import { viewAt } from "../../lib/espn/timeshift.ts";
import { analyze, elapsedAt, playerEpa, shortNames } from "./analysis.ts";
import { explain, type StatId } from "./explainers.ts";

// The game page's numbers, on the real fixture game (SF 46 at DAL 40) with the real
// published EP table.

const root = join(import.meta.dirname, "../../../..");
const parsed = parseSummary(JSON.parse(readFileSync(join(root, "app/src/lib/espn/fixtures/summary-401873063.json"), "utf8")));
if (!parsed.ok) throw new Error(parsed.error);
const full = parsed.value;
const table = epTableSchema.parse(JSON.parse(readFileSync(join(root, "e2e/fixtures/data/live/ep-table.json"), "utf8")));
const game = normalizeSummary(full, Date.now())!;
const view = viewAt(game, Infinity);
const a = analyze(view, table);

describe("analyze", () => {
  it("has one row per visible play and the team totals of the shared estimator", () => {
    expect(a.rows).toHaveLength(view.plays.length);
    const est = estimateEpa(view.plays, view.home, table);
    for (const side of ["home", "away"] as const) {
      const ref = teamEpa(est, view[side]);
      const t = a.teams[side];
      expect(t.plays).toBe(ref.plays);
      expect(t.epa).toBeCloseTo(ref.epa, 9);
      expect(t.successRate).toBeCloseTo(ref.successRate!, 9);
      expect(t.dropbacks + t.carries).toBe(t.plays);
      expect(t.thirdDowns.conv).toBeLessThanOrEqual(t.thirdDowns.att);
      expect(t.thirdDowns.att).toBeGreaterThan(5);
    }
    // DAL threw an interception and lost a fumble on the last play's laterals, which ESPN does not flag.
    expect(a.teams.home.turnovers).toBe(2);
    expect(a.teams.away.turnovers).toBe(0);
    // A 46-40 shootout: both offenses well above zero.
    expect(a.teams.away.epaPerPlay!).toBeGreaterThan(0.1);
    expect(a.teams.home.epaPerPlay!).toBeGreaterThan(0);
  });

  it("orders swings biggest first and counts win probability per play", () => {
    expect(a.swings.length).toBe(5);
    const sizes = a.swings.map((r) => Math.abs(r.wpa!));
    expect(sizes).toEqual([...sizes].sort((x, y) => y - x));
    expect(a.wp.length).toBe(view.plays.filter((p) => p.homeWp !== null).length);
    // Elapsed game time never goes backwards.
    expect(a.wp.every((p, i) => i === 0 || p.elapsed >= a.wp[i - 1]!.elapsed)).toBe(true);
    expect(a.length).toBe(3600);
  });

  it("draws touchdown drives to the end zone and every drive inside the field", () => {
    expect(a.drives).toHaveLength(view.drives.length);
    for (const d of a.drives) {
      if (d.from !== null) expect(d.from).toBeGreaterThanOrEqual(0);
      if (d.to !== null) expect(d.to).toBeLessThanOrEqual(100);
      if (d.drive.result === "Touchdown") expect(d.to).toBe(100);
    }
  });

  it("without an EP table, keeps everything except EPA", () => {
    const b = analyze(view, null);
    expect(b.hasEpa).toBe(false);
    expect(b.rows.every((r) => r.epa === null)).toBe(true);
    expect(b.teams.away.epaPerPlay).toBeNull();
    expect(b.teams.away.plays).toBe(a.teams.away.plays);
    expect(b.teams.away.explosive).toBe(a.teams.away.explosive);
  });

  it("on a delayed view, uses only the plays released by the cutoff", () => {
    const t = Date.parse(full.drives!.previous[10]!.plays[0]!.wallclock!);
    const early = viewAt(normalizeSummary(summaryAt(full, Date.now()), Date.now())!, t);
    const e = analyze(early, table);
    expect(e.rows.length).toBe(early.plays.length);
    expect(e.rows.every((r) => r.play.at <= t)).toBe(true);
    expect(e.teams.away.plays + e.teams.home.plays).toBeLessThan(a.teams.away.plays + a.teams.home.plays);
  });
});

describe("players", () => {
  it("makes ESPN's short names from box score names", () => {
    expect(shortNames("Brock Purdy")).toEqual(["B.Purdy"]);
    expect(shortNames("Deebo Samuel Sr.")).toEqual(["D.Samuel Sr.", "D.Samuel"]);
    expect(shortNames("Amon-Ra St. Brown")).toEqual(["A.St. Brown"]);
  });

  it("credits every SF dropback to its only passer, and targets only to receivers", () => {
    const box = view.box.state === "ok" ? view.box.box : null;
    expect(box).not.toBeNull();
    const players = playerEpa(a.rows, box!.players);
    const purdy = box!.players.find((g) => g.team === "SF" && g.name === "passing")!.players[0]!;
    const p = players.get(purdy.id)!;
    expect(p.dropbacks).toBe(a.teams.away.dropbacks);
    const sfReceivers = box!.players.find((g) => g.team === "SF" && g.name === "receiving")!.players;
    const targets = sfReceivers.reduce((n, r) => n + (players.get(r.id)?.targets ?? 0), 0);
    // Every target counted is a real SF receiver, and most dropbacks have one.
    expect(targets).toBeLessThanOrEqual(p.dropbacks);
    expect(targets).toBeGreaterThan(p.dropbacks * 0.7);
    // Kittle's box line says how many targets he had; the play text should agree.
    const kittle = sfReceivers.find((r) => r.name === "George Kittle")!;
    const tgts = Number(kittle.stats[box!.players.find((g) => g.team === "SF" && g.name === "receiving")!.labels.indexOf("TGTS")]);
    expect(players.get(kittle.id)!.targets).toBe(tgts);
  });
});

describe("elapsedAt", () => {
  it("counts game time across quarters and overtime", () => {
    expect(elapsedAt(1, "15:00")).toBe(0);
    expect(elapsedAt(2, "7:30")).toBe(900 + 450);
    expect(elapsedAt(4, "0:00")).toBe(3600);
    expect(elapsedAt(5, "10:00")).toBe(3600);
    expect(elapsedAt(5, "0:00", 600)).toBe(4200);
    expect(elapsedAt(5, "5:00", 900)).toBe(3600 + 600);
  });
});

describe("explainers (M2-7)", () => {
  const stats: StatId[] = ["epa", "epaPerPlay", "success", "wp", "wpa", "explosive", "passEpa", "rushEpa", "playerEpa", "estimated"];
  it("every stat has all three parts, and the game stats an example from this game", () => {
    for (const s of stats) {
      const e = explain(s, view, a);
      expect(e.title && e.what && e.how && e.good).toBeTruthy();
      if (s !== "playerEpa" && s !== "estimated") expect(e.example, s).toBeTruthy();
    }
  });
  it("gives no example before there is a game", () => {
    for (const s of stats) expect(explain(s, null, null).example).toBeNull();
  });
});
