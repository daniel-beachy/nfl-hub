import { expect, it } from "vitest";
import { formatMetric } from "./metrics.ts";

it("writes every kind of metric the way a reader expects", () => {
  expect(formatMetric("passYards", 4707)).toBe("4,707");
  expect(formatMetric("rushYards", -3)).toBe("−3");
  expect(formatMetric("targetShare", 0.303)).toBe("30.3%");
  expect(formatMetric("cpoe", -1.4)).toBe("−1.4");
  expect(formatMetric("epaPerDropback", 0.2349)).toBe("+0.23");
  expect(formatMetric("epaPerDropback", -0.001)).toBe("0.00");
  expect(formatMetric("epaTotal", 103.04)).toBe("+103.0");
  expect(formatMetric("ryoe", 212)).toBe("+212");
  expect(formatMetric("timeToThrow", 2.71)).toBe("2.71 s");
  expect(formatMetric("passerRating", 109.2)).toBe("109.2");
});
