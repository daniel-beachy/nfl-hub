import { describe, expect, it } from "vitest";
import { formatPercent } from "./TeamMetricChart.tsx";

describe("formatPercent", () => {
  it("never rounds a chance that is neither to none or to certain (QA-M1-13)", () => {
    expect([0, 0.0001, 0.004, 0.068, 0.18, 0.9949, 0.996, 0.9991, 0.9996, 1].map(formatPercent)).toEqual(["0%", "<0.1%", "0.4%", "6.8%", "18%", "99%", "99.6%", "99.9%", ">99.9%", "100%"]);
  });
});
