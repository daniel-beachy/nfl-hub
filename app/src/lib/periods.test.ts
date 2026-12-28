import { describe, expect, it } from "vitest";
import { periodLabel, waitText } from "./periods.ts";

describe("periodLabel", () => {
  it("counts overtimes from the fifth period", () => {
    expect([1, 4, 5, 6].map(periodLabel)).toEqual(["Q1", "Q4", "OT", "2OT"]);
  });
});

describe("waitText", () => {
  it("is seconds up to a minute, then minutes and seconds", () => {
    expect([0, 38, 60, 61, 125, 300, 600].map(waitText)).toEqual(["0 s", "38 s", "60 s", "1:01", "2:05", "5:00", "10:00"]);
  });
});
