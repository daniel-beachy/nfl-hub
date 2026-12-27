import { describe, expect, it } from "vitest";
import type { PassStrip, RunStrip } from "../../../../shared/players.ts";
import { held, PASS_EXTENT, peakOf, RUN_EXTENT, runResult, smallCells, smallPeak, smallRows, stackStep, xAt } from "./strips.ts";

describe("one scale for every strip", () => {
  it("gives every yard the same width, left to right, at any size", () => {
    for (const width of [150, 296, 1100]) {
      for (const e of [PASS_EXTENT, RUN_EXTENT]) {
        const yard = xAt(1, e, width) - xAt(0, e, width);
        for (let d = e.lo; d < e.hi; d++) expect(xAt(d + 1, e, width) - xAt(d, e, width)).toBeCloseTo(yard, 8);
        expect(xAt(e.lo, e, width)).toBe(0);
        expect(xAt(e.hi, e, width)).toBeCloseTo(width, 8);
      }
    }
  });
  it("moves only a play beyond the edge, and never past it", () => {
    expect([-8, 0, 39].map((y) => held(y, { lo: -10, hi: 40 }))).toEqual([-8, 0, 39]);
    expect(held(83, RUN_EXTENT)).toBe(39.5);
    expect(held(-20, RUN_EXTENT)).toBe(-7.5);
  });
  it("scales by the busiest yard of any row, so the tallest pile fits and others are lower in proportion", () => {
    expect(peakOf([[3, 3, 3, 5], [3, 3]], RUN_EXTENT)).toBe(3);
    expect(peakOf([[50, 83, 60]], RUN_EXTENT)).toBe(3); // long runs share the edge
    expect(peakOf([], RUN_EXTENT)).toBe(1);
    for (const peak of [1, 9, 40]) expect(2 * 3 + (peak - 1) * stackStep(60, peak, 3)).toBeLessThanOrEqual(60 + 1e-9);
  });
});

describe("the small size", () => {
  const passes: PassStrip = { cells: [[[4, 1], [4, 2, 0, 1], [30], []], [[], [], [], [12, 12]], [[], [], [], []]] };
  const runs: RunStrip = { cells: [[[-1, 1, 2, 3], [40]], [[], []], [[], []], [[], []], [[], []], [[], []], [[], []]] };

  it("counts every play once, in its row, at its yard, by result", () => {
    expect(smallCells(passes)).toEqual([[[30, 1, "touchdown"], [4, 2, "complete"], [6, 1, "complete"], [4, 1, "incomplete"]], [[12, 1, "interception"], [12, 1, "interception"]], []]);
    expect(smallCells(runs)[0]).toEqual([[40, 1, "touchdown"], [-1, 1, "incomplete"], [0, 2, "incomplete"], [1, 3, "complete"]]);
    expect(smallPeak(passes, PASS_EXTENT)).toBe(3);
  });
  it("says each row's number and average", () => {
    expect(smallRows(passes)).toEqual([{ n: 5, average: (30 + 8 + 6 + 4) / 5 }, { n: 2, average: 12 }, { n: 0, average: null }]);
  });
});

it("marks a run by what it gained", () => {
  expect(runResult({ yards: 4, touchdown: false })).toBe("complete");
  expect(runResult({ yards: 0, touchdown: false })).toBe("incomplete");
  expect(runResult({ yards: 1, touchdown: true })).toBe("touchdown");
});
