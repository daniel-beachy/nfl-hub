import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { epTableSchema } from "../../../../shared/ep.ts";
import { estimateEpa, teamEpa } from "../../../../shared/epa.ts";
import { officialGameSchema } from "../../../../shared/official.ts";
import { normalizeSummary } from "../../lib/espn/game.ts";
import { summaryAt } from "../../lib/espn/replay.ts";
import { parseSummary } from "../../lib/espn/schemas.ts";
import { viewAt } from "../../lib/espn/timeshift.ts";
import { analyze, elapsedAt, playerEpa, sameName, shortNames } from "./analysis.ts";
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

// Each fixture game against ESPN's own box score (B1, B3 of docs/cruise-queue.md).
describe.each(["401772718", "401772795", "401772921", "401873063"])("against the box score of %s", (id) => {
  const p = parseSummary(JSON.parse(readFileSync(join(root, `app/src/lib/espn/fixtures/summary-${id}.json`), "utf8")));
  if (!p.ok) throw new Error(p.error);
  const v = viewAt(normalizeSummary(p.value, Date.now())!, Infinity);
  const stat = (team: string, name: string) => (v.box.state === "ok" ? v.box.box.teams.find((t) => t.team === team)!.stats.find((s) => s.name === name)!.value : "");
  const withBox = analyze(v, table);
  // What a delayed viewer without a box score gets: everything from the plays.
  const without = analyze({ ...v, box: { state: "none" } }, table);

  it("has the same turnovers", () => {
    for (const side of ["home", "away"] as const) {
      expect(withBox.teams[side].turnovers, v[side]).toBe(Number(stat(v[side], "turnovers")));
      expect(without.teams[side].turnovers, v[side]).toBe(Number(stat(v[side], "turnovers")));
    }
  });

  it("has the same plays, yards and yards per play, and nearly so without a box score", () => {
    for (const side of ["home", "away"] as const) {
      const yards = Number(stat(v[side], "totalYards"));
      expect(withBox.teams[side].yardsPerPlay!.toFixed(1), v[side]).toBe(stat(v[side], "yardsPerPlay"));
      expect(withBox.teams[side].total).toEqual({ plays: Number(stat(v[side], "totalOffensivePlays")), yards });
      expect(without.teams[side].total.plays, v[side]).toBe(Number(stat(v[side], "totalOffensivePlays")));
      expect(Math.abs(without.teams[side].total.yards - yards), v[side]).toBeLessThanOrEqual(3);
      expect(without.teams[side].thirdDowns.att + "", v[side]).toBe(stat(v[side], "thirdDownEff").split("-")[1]);
    }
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

// M2-8: a 2025 game (ARI 20 at NO 13, week 1) with nflverse's official file as the
// pipeline writes it (pipeline/live-model/official.ts), committed for the browser tests.
describe("official EPA (M2-8)", () => {
  const read = (path: string) => JSON.parse(readFileSync(join(root, path), "utf8")) as unknown;
  const p2025 = parseSummary(read("app/src/lib/espn/fixtures/summary-401772718.json"));
  if (!p2025.ok) throw new Error(p2025.error);
  const final2025 = viewAt(normalizeSummary(p2025.value, Date.now())!, Infinity);
  const official = officialGameSchema.parse(read("e2e/fixtures/data/live/official/2025/401772718.json"));
  const o = analyze(final2025, table, official);
  const est = analyze(final2025, table);

  it("uses nflverse's EPA on every play it matched, and its win probability", () => {
    expect(final2025.status).toBe("final");
    expect(o).toMatchObject({ epaSource: "official", wpSource: "nflverse", hasEpa: true });
    expect(est).toMatchObject({ epaSource: "estimated", wpSource: "espn", official: null });
    expect(o.official!.countedOfficial).toBe(o.official!.counted);
    expect(o.official!.matched).toBe(o.official!.matchable);
    for (const side of ["home", "away"] as const) {
      const team = final2025[side];
      const counted = o.rows.filter((r) => r.counts && r.offense === team);
      // The team total is nflverse's own EPA summed over the same plays, not the estimate.
      expect(o.teams[side].epa).toBeCloseTo(counted.reduce((s, r) => s + r.official!.epa!, 0), 9);
      expect(o.teams[side].epa).not.toBeCloseTo(est.teams[side].epa!, 1);
      expect(o.teams[side].successRate).toBeCloseTo(counted.filter((r) => r.official!.epa! > 0).length / counted.length, 9);
    }
    // Win probability is nflverse's after every matched play, ESPN's nowhere.
    expect(o.wp.every((p) => p.row.official !== null && p.wp === p.row.official.homeWp)).toBe(true);
    expect(o.wp.length).toBeGreaterThan(150);
    expect(o.swings).toHaveLength(5);
  });

  it("is ignored before the game is final for the viewer, and for another game", () => {
    const t = Date.parse(p2025.value.drives!.previous[10]!.plays[0]!.wallclock!);
    const early = viewAt(normalizeSummary(p2025.value, Date.now())!, t);
    expect(early.status).not.toBe("final");
    expect(analyze(early, table, official)).toMatchObject({ epaSource: "estimated", wpSource: "espn", official: null });
    expect(analyze(view, table, official).epaSource).toBe("estimated");
  });

  it("credits players by nflverse's names", () => {
    expect(sameName("K.Murray", "Kyler Murray")).toBe(true);
    expect(sameName("Mi.Wilson", "Michael Wilson")).toBe(true);
    expect(sameName("Mi.Wilson", "Mike Williams")).toBe(false);
    expect(sameName("A.St. Brown", "Amon-Ra St. Brown")).toBe(true);
    expect(sameName("M.Harrison", "Marvin Harrison Jr.")).toBe(true);
    expect(sameName("Murray", "Kyler Murray")).toBe(false);
    const box = final2025.box.state === "ok" ? final2025.box.box : null;
    const players = playerEpa(o.rows, box!.players);
    const receiving = box!.players.find((g) => g.team === "ARI" && g.name === "receiving")!;
    // Michael Wilson ("Mi.Wilson" in play text) cannot be found from ESPN's text, but is from nflverse's name.
    const wilson = receiving.players.find((r) => r.name === "Michael Wilson")!;
    expect(playerEpa(est.rows, box!.players).get(wilson.id)?.targets ?? 0).toBe(0);
    expect(players.get(wilson.id)!.targets).toBe(Number(wilson.stats[receiving.labels.indexOf("TGTS")]));
  });

  it("says which EPA is shown", () => {
    expect(explain("epaSource", final2025, o).title).toBe("EPA: official (nflverse)");
    expect(explain("epaSource", final2025, o).how).toMatch(/passes and runs got their official EPA/);
    expect(explain("epaSource", final2025, est).title).toBe("Why “estimated”");
    expect(explain("wp", final2025, o).how).toMatch(/nflverse's win probability/);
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
  const stats: StatId[] = ["epa", "epaPerPlay", "success", "wp", "wpa", "explosive", "passEpa", "rushEpa", "playerEpa", "epaSource"];
  it("every stat has all three parts, and the game stats an example from this game", () => {
    for (const s of stats) {
      const e = explain(s, view, a);
      expect(e.title && e.what && e.how && e.good).toBeTruthy();
      if (s !== "playerEpa" && s !== "epaSource") expect(e.example, s).toBeTruthy();
    }
  });
  it("gives no example before there is a game", () => {
    for (const s of stats) expect(explain(s, null, null).example).toBeNull();
  });
});
