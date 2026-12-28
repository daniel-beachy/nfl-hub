// Where things are on a football field and where a camera puts them on the screen. Pure and
// free of React, so the two promises the field makes can be tested: left is never mirrored,
// and depth is to scale (geometry.test.ts).
//
// Field coordinates are yards: x across from the middle of the field (left is negative, as
// the offense sees it), y downfield from the line of scrimmage, z up.

/** Half the width of a field: 53 and a third yards across. */
export const HALF = 160 / 6;
export const THIRD = (HALF * 2) / 3;

/** First and last yard drawn, from the line of scrimmage. */
export interface Extent { lo: number; hi: number }
export interface Size { width: number; height: number }
export interface Camera {
  /** How far the camera looks down, in radians. `OVERHEAD` is straight down. */
  pitch: number;
  /** Turned around the middle of the field, in radians; 0 is square behind the passer. */
  yaw: number;
}
export type Point = readonly [x: number, y: number];

export const OVERHEAD = Math.PI / 2;
export const MAX_YAW = 0.5;
const DISTANCE = 56;
/** Steeper than this the arcs flatten into lines and it no longer looks like a broadcast. */
const PITCH_RANGE = [0.55, 1] as const;

/** Far enough for every depth given, in steps of five yards, so no throw is moved to fit. */
export function passExtent(depths: Iterable<number>): Extent {
  let lo = -10;
  let hi = 55;
  for (const d of depths) {
    lo = Math.min(lo, Math.floor((d - 1) / 5) * 5);
    hi = Math.max(hi, Math.ceil((d + 2) / 5) * 5);
  }
  return { lo, hi };
}

/** A point before it is scaled to the screen: x right, y up. */
function raw(x: number, y: number, z: number, cam: Camera, mid: number): Point {
  const [cp, sp, cy, sy] = [Math.cos(cam.pitch), Math.sin(cam.pitch), Math.cos(cam.yaw), Math.sin(cam.yaw)];
  const across = cy * x - sy * (y - mid);
  const ahead = sy * x + cy * (y - mid) + DISTANCE * cp;
  const depth = ahead * cp + (DISTANCE * sp - z) * sp;
  return [across / depth, ((z - DISTANCE * sp) * cp + ahead * sp) / depth];
}

const corners = (e: Extent): [number, number][] => [[-HALF, e.lo], [HALF, e.lo], [-HALF, e.hi], [HALF, e.hi]];
function bounds(e: Extent, cam: Camera) {
  const pts = corners(e).map(([x, y]) => raw(x, y, 0, cam, (e.lo + e.hi) / 2));
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

export interface Projection {
  /** Field yards to screen pixels. */
  at: (x: number, y: number, z?: number) => Point;
  /** Pixels per yard at a depth, straight across the middle. */
  scaleAt: (y: number) => number;
}

/** Room above a tilted field for the arcs of deep throws, as a share of the height. */
const HEADROOM = 0.1;

/** The whole field, as large as the space allows, seen by this camera. */
export function projection(e: Extent, cam: Camera, size: Size, pad = 4): Projection {
  const b = bounds(e, cam);
  const tilt = Math.min(1, (OVERHEAD - cam.pitch) / 0.4);
  const top = pad + size.height * HEADROOM * tilt;
  const k = Math.min((size.width - 2 * pad) / (b.x1 - b.x0), (size.height - top - pad) / (b.y1 - b.y0));
  const cx = size.width / 2 - ((b.x0 + b.x1) / 2) * k;
  // Any spare height goes half above, half below.
  const spare = size.height - top - pad - (b.y1 - b.y0) * k;
  const cy = size.height - pad - spare / 2 + b.y0 * k;
  const mid = (e.lo + e.hi) / 2;
  const at = (x: number, y: number, z = 0): Point => {
    const p = raw(x, y, z, cam, mid);
    return [cx + p[0] * k, cy - p[1] * k];
  };
  return { at, scaleAt: (y) => Math.hypot(at(0.5, y)[0] - at(-0.5, y)[0], at(0.5, y)[1] - at(-0.5, y)[1]) };
}

/** The broadcast camera's pitch for a space: lower for a wide one, higher for a tall one, so the field fills it. */
export function broadcastPitch(e: Extent, size: Size): number {
  const want = (size.height * (1 - HEADROOM)) / size.width;
  let [lo, hi] = PITCH_RANGE as readonly [number, number];
  for (let i = 0; i < 24; i++) {
    const p = (lo + hi) / 2;
    const b = bounds(e, { pitch: p, yaw: 0 });
    if ((b.y1 - b.y0) / (b.x1 - b.x0) < want) lo = p;
    else hi = p;
  }
  return (lo + hi) / 2;
}

/** How far the camera has risen: 0 in the tilted view, 1 straight overhead. */
export const rise = (cam: Camera, tilted: number) => Math.max(0, Math.min(1, (cam.pitch - tilted) / (OVERHEAD - tilted)));

/** The height a field takes. Seen from above it is as tall as the scale makes it; tilted, a phone needs less. */
export const heightFor = (width: number, risen: number) => Math.round(Math.max(256, Math.min(620, width * (0.9 + 0.32 * risen))));

// ---------------------------------------------------------------- where a throw sits inside its third

/** The left edge of a third (0 left, 1 middle, 2 right). */
export const thirdStart = (side: number) => -HALF + side * THIRD;

/**
 * The data says only left, middle or right, so a throw's place inside its third means
 * nothing. In the tilted view throws are scattered evenly; `n` counts throws to that side,
 * and the same throw keeps its place whatever else is filtered.
 */
export const scatterX = (side: number, n: number) => thirdStart(side) + THIRD * (0.07 + 0.86 * ((n * 0.6180339887498949) % 1));

/** From above, throws of the same depth and side stand in a row, centered in their third. `gap` is the space one mark needs, in yards. */
export function rowX(side: number, index: number, count: number, gap: number): number {
  const step = Math.min(gap, (THIRD * 0.92) / count);
  return thirdStart(side) + THIRD / 2 + (index - (count - 1) / 2) * step;
}

/** Where a thrown ball is, `t` of the way from the passer to (x, depth): higher the longer the throw. */
export function flight(x: number, depth: number, t: number): [x: number, y: number, z: number] {
  const from = -1;
  const peak = 1 + Math.abs(depth) * 0.21;
  return [x * t, from + (depth - from) * t, 1 - t + 4 * peak * t * (1 - t)];
}

// ---------------------------------------------------------------- a whole field lying on its side

/** Goal line to goal line, and an end zone at each end. */
export const GOAL_TO_GOAL = 100;
export const END_ZONE = 10;

/** Where a yard line is along a field on its side, 0 to 1. `yard` counts from the left goal line. */
export const along = (yard: number): number => (yard + END_ZONE) / (GOAL_TO_GOAL + 2 * END_ZONE);

/** The number painted at a yard line: up to 50 and down again. */
export const paintedNumber = (yard: number): number => (yard <= 50 ? yard : GOAL_TO_GOAL - yard);

/** `gained` yards from the offense's own goal line, counted from the left one: an offense going left starts at the right. */
export const fromLeft = (gained: number, goesRight: boolean): number => (goesRight ? gained : GOAL_TO_GOAL - gained);
