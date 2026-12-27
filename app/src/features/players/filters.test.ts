import { describe, expect, it } from "vitest";
import { filtering, NO_FILTERS, passes, readFilters, writeFilters } from "./filters.ts";

const play = (week: number, down: number | null, toEndZone: number | null) => ({ down, toEndZone, game: { week } });

describe("the field's filters", () => {
  it("go to the address and back, and leave nothing there when off", () => {
    const f = { down: "late", near: "20", from: 3, to: 9 } as const;
    const p = new URLSearchParams("season=2025");
    writeFilters(p, f);
    expect(p.toString()).toBe("season=2025&down=late&near=20&from=3&to=9");
    expect(readFilters(p)).toEqual(f);
    writeFilters(p, NO_FILTERS);
    expect(p.toString()).toBe("season=2025");
    expect(filtering(readFilters(p))).toBe(false);
  });
  it("ignore nonsense in the address, and put weeks the right way round", () => {
    expect(readFilters(new URLSearchParams("down=9&near=x&from=0&to=abc"))).toEqual(NO_FILTERS);
    expect(readFilters(new URLSearchParams("from=9&to=3"))).toMatchObject({ from: 3, to: 9 });
  });
  it("keep the plays they name", () => {
    const only = (o: object) => (p: ReturnType<typeof play>) => passes({ ...NO_FILTERS, ...o }, p);
    expect([1, 2, 3, 4, null].map((d) => only({ down: "late" })(play(1, d, 50)))).toEqual([false, false, true, true, false]);
    expect([1, 2, 3].map((d) => only({ down: "2" })(play(1, d, 50)))).toEqual([false, true, false]);
    expect([20, 21, null].map((y) => only({ near: "20" })(play(1, 1, y)))).toEqual([true, false, false]);
    expect([2, 3, 9, 10].map((w) => only({ from: 3, to: 9 })(play(w, 1, 50)))).toEqual([false, true, true, false]);
  });
});
