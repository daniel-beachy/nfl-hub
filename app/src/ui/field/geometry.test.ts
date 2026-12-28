import { describe, expect, it } from "vitest";
import { along, broadcastPitch, END_ZONE, flight, fromLeft, GOAL_TO_GOAL, HALF, MAX_YAW, OVERHEAD, paintedNumber, passExtent, projection, rowX, scatterX, THIRD, thirdStart, type Camera } from "./geometry.ts";

const E = { lo: -10, hi: 55 };
const SIZES = [{ width: 296, height: 355 }, { width: 640, height: 620 }, { width: 1180, height: 620 }];
const cameras = (pitch: number): Camera[] => [-MAX_YAW, -0.2, 0, 0.2, MAX_YAW].flatMap((yaw) => [pitch, (pitch + OVERHEAD) / 2, OVERHEAD].map((p) => ({ pitch: p, yaw })));

describe("the camera", () => {
  it("never mirrors: left of the field is left on the screen, downfield is up, at every angle it can reach", () => {
    for (const size of SIZES) {
      for (const cam of cameras(broadcastPitch(E, size))) {
        const { at } = projection(E, cam, size);
        for (const y of [-10, 0, 20, 55]) expect(at(-HALF, y)[0]).toBeLessThan(at(HALF, y)[0]);
        for (const x of [-HALF, 0, HALF]) expect(at(x, 40)[1]).toBeLessThan(at(x, 10)[1]);
      }
    }
  });
  it("draws depth to scale from above: every yard is the same length, downfield and across", () => {
    for (const size of SIZES) {
      const { at, scaleAt } = projection(E, { pitch: OVERHEAD, yaw: 0 }, size);
      const yard = scaleAt(0);
      for (let d = E.lo; d < E.hi; d++) {
        expect(at(0, d)[1] - at(0, d + 1)[1]).toBeCloseTo(yard, 6);
        expect(at(7, d)[0]).toBeCloseTo(at(7, 0)[0], 6);
      }
      expect(at(HALF, 0)[0] - at(-HALF, 0)[0]).toBeCloseTo(yard * HALF * 2, 6);
    }
  });
  it("puts a throw on the yard line of its depth in the tilted view, left, middle and right", () => {
    const size = SIZES[1]!;
    const { at } = projection(E, { pitch: broadcastPitch(E, size), yaw: 0 }, size);
    for (const d of [-3, 0, 12, 47]) for (const x of [-20, 0, 20]) expect(at(x, d)[1]).toBeCloseTo(at(0, d)[1], 6);
    // Turned, it is still on the straight line between the two ends of that yard line.
    const turned = projection(E, { pitch: 0.8, yaw: 0.5 }, size).at;
    const [a, b, p] = [turned(-HALF, 12), turned(HALF, 12), turned(9, 12)];
    expect((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])).toBeCloseTo(0, 5);
  });
  it("keeps the whole field inside the space at every angle", () => {
    for (const size of SIZES) {
      for (const cam of cameras(broadcastPitch(E, size))) {
        const { at } = projection(E, cam, size);
        for (const [x, y] of [[-HALF, -10], [HALF, -10], [-HALF, 55], [HALF, 55]] as const) {
          const [px, py] = at(x, y);
          expect(px).toBeGreaterThanOrEqual(0);
          expect(px).toBeLessThanOrEqual(size.width);
          expect(py).toBeGreaterThanOrEqual(0);
          expect(py).toBeLessThanOrEqual(size.height);
        }
      }
    }
  });
});

describe("the extent", () => {
  it("is the same for ordinary seasons and grows for a longer throw, never moving one", () => {
    expect(passExtent([-8, 0, 52])).toEqual({ lo: -10, hi: 55 });
    expect(passExtent([61, -12])).toEqual({ lo: -15, hi: 65 });
    expect(passExtent([])).toEqual({ lo: -10, hi: 55 });
  });
});

describe("a throw's place inside its third", () => {
  it("stays inside the third it was thrown to, scattered or in rows", () => {
    for (const side of [0, 1, 2]) {
      const inside = (x: number) => x > thirdStart(side) && x < thirdStart(side) + THIRD;
      for (let n = 0; n < 400; n++) expect(inside(scatterX(side, n))).toBe(true);
      for (const count of [1, 2, 60]) for (let i = 0; i < count; i++) expect(inside(rowX(side, i, count, 0.8))).toBe(true);
    }
  });
  it("ends every flight on the ground at the exact depth", () => {
    for (const d of [-4, 0, 33]) expect(flight(5, d, 1)).toEqual([5, d, 0]);
  });
});

describe("a field on its side", () => {
  it("is to scale from the back of one end zone to the back of the other", () => {
    expect([along(-END_ZONE), along(50), along(GOAL_TO_GOAL + END_ZONE)]).toEqual([0, 0.5, 1]);
    for (let y = 0; y < 100; y++) expect(along(y + 1) - along(y)).toBeCloseTo(1 / 120, 12);
  });
  it("puts both teams on one field: where one punts to, the other starts", () => {
    // From its own 25 a team going right is at the left 25, one going left at the right 25.
    expect([fromLeft(25, true), fromLeft(25, false)]).toEqual([25, 75]);
    // The same spot is 40 yards from one goal line and 60 from the other.
    expect(fromLeft(40, true)).toBe(fromLeft(60, false));
    expect([0, 20, 50, 80, 100].map(paintedNumber)).toEqual([0, 20, 50, 20, 0]);
  });
});
