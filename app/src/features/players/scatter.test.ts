import { describe, expect, test } from "vitest";
import type { LeaderRow, MetricValues, PositionGroup } from "../../../../shared/players.ts";
import { axisMetrics, overlaps, placeNames, plotOf, readAxes, shortNames, tickText, type Mark } from "./scatter.ts";

const row = (name: string, group: PositionGroup, metrics: MetricValues, qualified = true): LeaderRow => ({ id: name, name, positionGroup: group, position: group, team: "KC", headshot: null, qualified, metrics });
const rows = [
  row("Al Ash", "QB", { cpoe: 1, epaPerDropback: 0.1, timeToThrow: 2.5 }),
  row("Bo Birch", "QB", { cpoe: 3, epaPerDropback: 0.3 }),
  row("Cy Cedar", "QB", { cpoe: -7, epaPerDropback: -0.4 }),
  row("No Depth", "QB", { epaPerDropback: 0.4 }),
  row("One Play", "QB", { cpoe: 50, epaPerDropback: 7 }, false),
  row("Di Date", "TE", { targetShare: 0.2, epaPerTarget: 0.1 }),
];

test("names: the last one, with an initial when shared, whole when that is shared too", () => {
  expect(shortNames(["Amon-Ra St. Brown", "A.J. Brown", "Marquise Brown", "Luther Burden III", "Marvin Mims Jr."])).toEqual(["St. Brown", "A. Brown", "M. Brown", "Burden", "Mims"]);
  expect(shortNames(["Josh Allen", "Jo Allen", "Ann Lee"])).toEqual(["Josh Allen", "Jo Allen", "Lee"]);
});

test("the plot has the qualified with both numbers, and says who is missing", () => {
  const p = plotOf(rows, "QB", { x: "cpoe", y: "epaPerDropback" });
  expect(p.dots.map((d) => d.short)).toEqual(["Birch", "Ash", "Cedar"]);
  expect(p.without.map((r) => r.name)).toEqual(["No Depth"]);
  expect(p.average.x).toBeCloseTo(-1);
  // The same average as in the table: over everyone who has the number, not only those drawn.
  expect(p.average.y).toBeCloseTo(0.1);
  expect([...p.dots].sort((a, b) => b.far - a.far)[0]!.short).toBe("Cedar");
});

test("axes: only numbers two of them have, and wrong ones are the usual ones", () => {
  expect(axisMetrics("QB", rows)).toEqual([{ group: "passing", ids: ["epaPerDropback", "cpoe"] }]);
  const read = (q: string, g: PositionGroup = "QB") => readAxes(new URLSearchParams(q), g, rows);
  expect(read("")).toEqual({ x: "cpoe", y: "epaPerDropback" });
  expect(read("x=epaPerDropback&y=timeToThrow")).toEqual({ x: "epaPerDropback", y: "epaPerDropback" });
  expect(read("", "TE")).toBeNull();
});

describe("names on the plot", () => {
  const area = { x0: 0, y0: 0, x1: 300, y1: 200 };
  const o = { area, radius: 5, height: 14, max: 50, width: (t: string) => t.length * 7 };
  test("cover no dot, no other name and nothing taken, and stay inside", () => {
    // A crowd, from a fixed sequence.
    let s = 7;
    const next = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const marks: Mark[] = Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, x: next() * 300, y: next() * 200, text: `Name${i}`, rank: next() }));
    const taken = [{ x0: 100, y0: 80, x1: 180, y1: 100 }];
    const placed = placeNames(marks, { ...o, taken });
    expect(placed.length).toBeGreaterThan(10);
    placed.forEach(({ box }, i) => {
      expect(box.x0 >= 0 && box.y0 >= 0 && box.x1 <= 300 && box.y1 <= 200).toBe(true);
      for (const m of marks) expect(overlaps(box, { x0: m.x - 5, y0: m.y - 5, x1: m.x + 5, y1: m.y + 5 })).toBe(false);
      for (const other of [...placed.slice(i + 1).map((p) => p.box), ...taken]) expect(overlaps(box, other)).toBe(false);
    });
  });
  test("the farthest are named first when there is room for few", () => {
    const marks: Mark[] = [1, 3, 2].map((rank, i) => ({ id: `r${rank}`, x: 50 + i * 90, y: 100, text: "Abc", rank }));
    expect(placeNames(marks, { ...o, max: 2 }).map((p) => p.id)).toEqual(["r3", "r2"]);
  });
});

test("ticks: whole percentages without a decimal", () => {
  expect(tickText("targetShare", [0.1, 0.2])).toEqual(["10%", "20%"]);
  expect(tickText("sackRate", [0.05, 0.075])).toEqual(["5.0%", "7.5%"]);
  expect(tickText("cpoe", [-5, 0])).toEqual(["−5.0", "0.0"]);
});
