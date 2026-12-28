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
import { analyze, elapsedAt, findPlayer, playerEpa, sameName, signed, type PlayRow } from "./analysis.ts";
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

  it("has the same third downs, with and without the box score", () => {
    for (const a of [withBox, without]) for (const side of ["home", "away"] as const) expect(`${a.teams[side].thirdDowns.conv}-${a.teams[side].thirdDowns.att}`, v[side]).toBe(stat(v[side], "thirdDownEff"));
  });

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
  it("finds box score names in the league's short form", () => {
    expect(findPlayer("(Shotgun) B.Purdy pass to G.Kittle", "Brock Purdy")).toBe(10);
    expect(findPlayer("D.Samuel Sr. left end", "Deebo Samuel Sr.")).toBe(0);
    expect(findPlayer("D.Samuel left end", "Deebo Samuel Sr.")).toBe(0);
    expect(findPlayer("to A.St. Brown for 4", "Amon-Ra St. Brown")).toBe(3);
    expect(findPlayer("J.Smith-Njigba to SEA 40", "Jonnu Smith")).toBe(-1);
    // More letters where two men would be the same (Z1-2), and only those of his own name.
    expect(findPlayer("Bi.Robinson left end", "Bijan Robinson")).toBe(0);
    expect(findPlayer("Bi.Robinson left end", "Brian Robinson Jr.")).toBe(-1);
    expect(findPlayer("Jos.Allen pass", "Josh Allen")).toBe(0);
  });

  // One team's plays and box score, made up in the league's form.
  const credit = (kind: "pass" | "rush", text: string, players: { passing?: string[]; rushing?: string[]; receiving?: string[] }) => {
    const row = { play: { text }, kind, offense: "SF", epa: 1, counts: true, official: null } as unknown as PlayRow;
    const groups = Object.entries(players).map(([name, list]) => ({ team: "SF" as const, name, keys: [], labels: [], players: list.map((n) => ({ id: n, name: n, jersey: null, stats: [] })) }));
    return Object.fromEntries([...playerEpa([row], groups)].map(([id, e]) => [id, [e.dropbacks, e.targets, e.carries]]));
  };
  it("credits men with more than one letter before the dot, the passer's targets too (Z1-2)", () => {
    const box = { passing: ["Josh Allen"], rushing: ["Bijan Robinson", "Brian Robinson Jr."], receiving: ["Bijan Robinson", "Brian Thomas Jr."] };
    expect(credit("rush", "(1:02) Bi.Robinson left end to ATL 40 for 4 yards (D.Payne).", box)).toEqual({ "Bijan Robinson": [0, 0, 1] });
    expect(credit("pass", "(Shotgun) Jos.Allen pass short right to Bri.Thomas to BUF 40 for 8 yards.", box)).toEqual({ "Josh Allen": [1, 0, 0], "Brian Thomas Jr.": [0, 1, 0] });
  });
  it("credits a man the box score calls something else, by his last name when nobody else fits (Z1-15)", () => {
    expect(credit("rush", "Z.Knight up the middle to NYJ 40 for 4 yards (J.Knight).", { rushing: ["Bam Knight", "Drew Lock"] })).toEqual({ "Bam Knight": [0, 0, 1] });
    const passing = { passing: ["Brock Purdy"] };
    expect(credit("pass", "B.Purdy pass incomplete deep left to M.Brown.", { ...passing, receiving: ["Hollywood Brown"] })).toEqual({ "Brock Purdy": [1, 0, 0], "Hollywood Brown": [0, 1, 0] });
    // Two of that last name, or another man named as the target: nobody.
    expect(credit("pass", "B.Purdy pass incomplete deep left to M.Brown.", { ...passing, receiving: ["Hollywood Brown", "Noah Brown"] })).toEqual({ "Brock Purdy": [1, 0, 0] });
    expect(credit("pass", "B.Purdy pass deep left intended for T.Hill INTERCEPTED by M.Brown at SF 4.", { ...passing, receiving: ["Hollywood Brown"] })).toEqual({ "Brock Purdy": [1, 0, 0] });
  });
  it("does not take a hurt teammate or the man who hurried the throw for the target (Z1-16)", () => {
    const box = { passing: ["Brock Purdy"], receiving: ["Jake Tonges", "George Kittle", "Leonard Williams"] };
    expect(credit("pass", "(Shotgun) B.Purdy pass incomplete short right [L.Williams]. SF-J.Tonges was injured during the play.", box)).toEqual({ "Brock Purdy": [1, 0, 0] });
    expect(credit("pass", "B.Purdy pass short right to G.Kittle to SF 40 for 9 yards. SF-J.Tonges was injured during the play.", box)).toEqual({ "Brock Purdy": [1, 0, 0], "George Kittle": [0, 1, 0] });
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
    // Michael Wilson is "Mi.Wilson" in ESPN's text and nflverse's names alike (Z1-2).
    const wilson = receiving.players.find((r) => r.name === "Michael Wilson")!;
    expect(playerEpa(est.rows, box!.players).get(wilson.id)!.targets).toBe(Number(wilson.stats[receiving.labels.indexOf("TGTS")]));
    expect(players.get(wilson.id)!.targets).toBe(Number(wilson.stats[receiving.labels.indexOf("TGTS")]));
  });

  it("says which EPA is shown", () => {
    expect(explain("epaSource", final2025, o).title).toBe("EPA: official (nflverse)");
    expect(explain("epaSource", final2025, o).how).toMatch(/passes and runs got their official EPA/);
    expect(explain("epaSource", final2025, est).title).toBe("Why “estimated”");
    expect(explain("wp", final2025, o).how).toMatch(/nflverse's win probability/);
  });
});

describe("a finished game's win probability with nflverse's numbers (L1)", () => {
  const read = (path: string) => JSON.parse(readFileSync(join(root, path), "utf8")) as unknown;
  const p = parseSummary(read("app/src/lib/espn/fixtures/summary-401772873.json"));
  if (!p.ok) throw new Error(p.error);
  const v = viewAt(normalizeSummary(p.value, Date.now())!, Infinity);
  const o = analyze(v, table, officialGameSchema.parse(read("e2e/fixtures/data/live/official/2025/401772873.json")));

  it("ends at the result, not at the 49% nflverse gives before the failed two-point pass", () => {
    expect(o.wpSource).toBe("nflverse");
    const td = o.rows.findLast((r) => r.kind === "pass")!;
    expect(td.official!.homeWp).toBeCloseTo(0.49, 2);
    // LV scored and lost the game on the try: 38% before, 0% after.
    expect(td.homeWp).toBe(0);
    expect(td.wpa).toBeLessThan(-0.3);
    expect(o.wp.at(-1)!.wp).toBe(0);
    expect(o.result).toBe(0);
  });
});

// L1: made-up drives. DEN is home; spots are yards from the end zone the offense attacks.
describe("drives on the field (L1)", () => {
  type Row = { type: string; text: string; team?: string; from: number; end?: [string, number]; score?: [number, number]; scoring?: boolean; scoringType?: string; down?: number };
  const ID: Record<string, string> = { DEN: "7", LV: "13" };
  function game(drives: { team: string; result: string; plays: Row[] }[]) {
    let n = 0;
    const raw = {
      header: { id: "1", competitions: [{ date: "2026-12-20T21:25Z", competitors: [{ homeAway: "home", team: { id: "7" }, score: "0" }, { homeAway: "away", team: { id: "13" }, score: "0" }], status: { type: { state: "post" } } }] },
      drives: {
        previous: drives.map((d, i) => ({
          id: `d${i}`,
          team: { id: ID[d.team] },
          displayResult: d.result,
          plays: d.plays.map((p) => ({
            id: `p${++n}`, type: { id: "1", text: p.type }, text: p.text, homeScore: p.score?.[0] ?? 0, awayScore: p.score?.[1] ?? 0, period: { number: 1 }, clock: { displayValue: "10:00" }, scoringPlay: p.scoring ?? p.score !== undefined, ...(p.scoringType && { scoringType: { name: p.scoringType } }), wallclock: new Date(Date.UTC(2026, 11, 20, 21, 25, n)).toISOString(),
            start: { down: p.down ?? 1, distance: 10, yardLine: 0, yardsToEndzone: p.from, team: { id: ID[p.team ?? d.team] } },
            end: p.end ? { down: 1, distance: 10, yardLine: 0, yardsToEndzone: p.end[1], team: { id: ID[p.end[0]] } } : undefined,
          })),
        })),
      },
    };
    const parsedGame = parseSummary(raw);
    if (!parsedGame.ok) throw new Error(parsedGame.error);
    return analyze(viewAt(normalizeSummary(parsedGame.value, Date.now())!, Infinity), null).drives.map((d) => [d.from, d.to, d.snaps]);
  }
  const loss: Row = { type: "Rush", text: "J.Runner left end to DEN 43 for -2 yards (M.Crosby).", from: 55, end: ["DEN", 57] };
  // ESPN's real mistake: a punt from the offense's own 43 comes as 43 yards from the end zone.
  const punt: Row = { type: "Punt", text: "J.Crawshaw punts 44 yards to LV 13, Center-M.Fraboni, fair catch by T.Tucker.", from: 43, end: ["LV", 87], down: 4 };

  it("a punt is not part of the drive: one that lost 2 yards goes from the 45 to the 43", () => {
    expect(game([{ team: "DEN", result: "Punt", plays: [loss, punt] }])).toEqual([[45, 43, 1]]);
    // A punt wiped out and kicked again changes nothing.
    const again: Row = { ...punt, type: "Penalty", text: "J.Crawshaw punts 44 yards to LV 13. PENALTY on LV-A.Man, Defensive Offside, 5 yards, enforced at DEN 43 - No Play.", end: ["DEN", 52] };
    expect(game([{ team: "DEN", result: "Punt", plays: [loss, again, punt] }])).toEqual([[45, 43, 1]]);
  });

  it("a flag on the try is after the touchdown, and a ball lost is lost where the play got to (Z1-3)", () => {
    const td: Row = { type: "Passing Touchdown", text: "B.Nix pass deep left to C.Sutton for 60 yards, TOUCHDOWN.", from: 60, end: ["DEN", 0], score: [6, 0] };
    const flag: Row = { type: "Penalty", text: "PENALTY on LV-X.Man, Unsportsmanlike Conduct, 8 yards, enforced at LV 15 - No Play.", from: 15, end: ["DEN", 7], score: [6, 0] };
    expect(game([{ team: "DEN", result: "Touchdown", plays: [td, flag] }])[0]!.slice(0, 2)).toEqual([40, 100]);
    // ESPN names the offense at the spot of an interception; and a snap that got away has the defense's return as its yards.
    const pick: Row = { type: "Pass Interception Return", text: "B.Nix pass deep left intended for C.Sutton INTERCEPTED by J.Chinn at LV 20.", from: 62, end: ["DEN", 20] };
    expect(game([{ team: "DEN", result: "Interception", plays: [loss, pick] }])).toEqual([[45, 38, 2]]);
    const snap: Row = { type: "Fumble Recovery (Opponent)", text: "B.Nix FUMBLES (Aborted) at DEN 30, RECOVERED by LV-M.Crosby at DEN 28. M.Crosby to DEN 14 for 14 yards.", from: 57, end: ["LV", 86] };
    expect(game([{ team: "DEN", result: "Fumble", plays: [snap] }])).toEqual([[43, 28, 1]]);
  });

  it("a touchdown taken back on review is none, though its row keeps the points (Z1-3)", () => {
    const back: Row = { type: "Pass Incompletion", text: "B.Nix pass short right to C.Sutton for 6 yards, TOUCHDOWN. The Replay Official reviewed the ruling, and the play was REVERSED. B.Nix pass incomplete short right to C.Sutton.", from: 6, end: ["DEN", 6], score: [6, 0], scoring: false };
    expect(game([{ team: "DEN", result: "Field Goal", plays: [back] }])).toEqual([[94, 94, 1]]);
    // And a real one whose points ESPN had put on the row before.
    const early: Row = { type: "Rush", text: "J.Runner left tackle to LV 23 for no gain.", from: 23, end: ["DEN", 23], score: [7, 0], scoring: false };
    const real: Row = { type: "Passing Touchdown", text: "B.Nix pass to C.Sutton for 23 yards, TOUCHDOWN.", from: 23, end: ["DEN", 15], score: [7, 0], scoringType: "touchdown" };
    expect(game([{ team: "DEN", result: "Touchdown", plays: [early, real] }])).toEqual([[77, 100, 2]]);
  });

  it("blocked and missed kicks end the drive where the last play did", () => {
    const run: Row = { type: "Rush", text: "J.Runner up the middle to LV 22 for 3 yards.", from: 25, end: ["DEN", 22] };
    expect(game([{ team: "DEN", result: "Blocked FG", plays: [run, { type: "Blocked Field Goal", text: "W.Lutz 40 yard field goal is BLOCKED (M.Crosby), RECOVERED by LV-T.Koonce at LV 30.", from: 22, end: ["LV", 60], down: 4 }] }])).toEqual([[75, 78, 1]]);
    expect(game([{ team: "DEN", result: "Missed FG", plays: [run, { type: "Field Goal Missed", text: "W.Lutz 40 yard field goal is No Good, Wide Right.", from: 22, end: ["LV", 70], down: 4 }] }])).toEqual([[75, 78, 1]]);
    // Nothing but a kick after a turnover.
    expect(game([{ team: "DEN", result: "Field Goal", plays: [{ type: "Field Goal Good", text: "W.Lutz 33 yard field goal is GOOD.", from: 15, score: [3, 0] }] }])).toEqual([[85, 85, 0]]);
  });

  it("a turnover returned for a touchdown is no touchdown drive", () => {
    const pick: Row = { type: "Interception Return Touchdown", text: "B.Nix pass short left intended for C.Sutton INTERCEPTED by J.Chinn at DEN 40. J.Chinn for 40 yards, TOUCHDOWN. M.Gay extra point is GOOD.", from: 70, end: ["LV", 0], score: [0, 7] };
    expect(game([{ team: "DEN", result: "Interception Touchdown", plays: [pick] }])).toEqual([[30, 30, 1]]);
    const strip: Row = { type: "Fumble Return Touchdown", text: "B.Nix sacked at DEN 22 for -8 yards (M.Crosby). FUMBLES (M.Crosby), RECOVERED by LV-M.Crosby at DEN 20. M.Crosby for 20 yards, TOUCHDOWN.", from: 70, end: ["LV", 0], score: [0, 6] };
    expect(game([{ team: "DEN", result: "Fumble Touchdown", plays: [strip] }])).toEqual([[30, 22, 1]]);
  });

  it("a touchdown on a drive's first play reaches the end zone, whatever spot ESPN gives its end; a first play after a score does not", () => {
    const td: Row = { type: "Passing Touchdown", text: "B.Nix pass deep left to C.Sutton for 60 yards, TOUCHDOWN. W.Lutz extra point is GOOD.", from: 60, end: ["DEN", 15], score: [7, 0] };
    const short: Row = { type: "Rush", text: "J.Runner left guard to DEN 33 for 3 yards.", from: 70, end: ["DEN", 67], score: [7, 0], scoring: false };
    expect(game([{ team: "DEN", result: "Touchdown", plays: [td] }, { team: "DEN", result: "End of Half", plays: [short] }])).toEqual([[40, 100, 1], [30, 33, 1]]);
  });

  it("agrees with ESPN's yards and plays for the fixture games' drives", () => {
    let n = 0;
    let off = 0;
    for (const id of ["401772718", "401772795", "401772921", "401873063", "401772873"]) {
      const p = parseSummary(JSON.parse(readFileSync(join(root, `app/src/lib/espn/fixtures/summary-${id}.json`), "utf8")));
      if (!p.ok) throw new Error(p.error);
      for (const d of analyze(viewAt(normalizeSummary(p.value, Date.now())!, Infinity), null).drives) {
        const said = /(-?\d+) yards?/.exec(d.drive.description ?? "");
        if (!said || d.from === null || d.to === null) continue;
        n++;
        if (d.to - d.from !== Number(said[1])) off++;
      }
    }
    expect(n).toBeGreaterThan(90);
    // ESPN measures a lost fumble to where it was recovered.
    expect(off).toBeLessThanOrEqual(3);
  });
});

describe("third downs", () => {
  it("a first down by the defense's foul, after a play that fell short, is no conversion", () => {
    const base = viewAt(normalizeSummary(full, Date.now())!, Infinity);
    const i = base.plays.findIndex((p) => p.type === "Rush" && p.start.down === 1 && p.start.team === base.away);
    const with3rd = (text: string) => {
      const p = base.plays[i]!;
      const plays = [{ ...p, text, start: { ...p.start, down: 3, distance: 7 }, end: { ...p.end, team: base.away, down: 1 } }];
      return analyze({ ...base, plays, drives: [], box: { state: "none" } }, null).teams.away.thirdDowns;
    };
    expect(with3rd("B.Corum up the middle to LV 8 for 3 yards (T.Stukes).PENALTY on LV-T.Stukes, Horse Collar Tackle, 4 yards, enforced at LV 8.")).toEqual({ att: 1, conv: 0 });
    expect(with3rd("B.Corum up the middle to LV 8 for 7 yards (T.Stukes).PENALTY on LV-T.Stukes, Horse Collar Tackle, 4 yards, enforced at LV 8.")).toEqual({ att: 1, conv: 1 });
  });
});

describe("signed", () => {
  it("has no minus zero", () => {
    expect([signed(-0.004), signed(0.004), signed(-0.006), signed(0.31, 1)]).toEqual(["0.00", "0.00", "−0.01", "+0.3"]);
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
  it("the short success is a gain, in good grammar, that no flag made good (Z1-20)", () => {
    const row = (gain: number, text: string, penalty = false) => ({ ...a.rows.find((r) => r.counts)!, play: { ...view.plays[5]!, text, penalty }, success: true, gain, epa: 0.2 });
    const example = (...rows: ReturnType<typeof row>[]) => explain("success", view, { ...a, rows }).example;
    const sack = row(-5, "J.Love sacked at GB 16 for -5 yards. PENALTY on DAL-X.Man, Defensive Holding, 5 yards.", true);
    expect(example(sack, row(0, "J.Runner for no gain."))).toBeNull();
    expect(example(sack, row(1, "J.Runner for 1 yard, TOUCHDOWN."))).toContain("gained only 1 yard but");
    expect(example(row(1, "J.Runner for 1 yard."), row(3, "J.Runner for 3 yards."))).toContain("gained only 3 yards but");
  });
  it("gives no example before there is a game", () => {
    for (const s of stats) expect(explain(s, null, null).example).toBeNull();
  });
});
