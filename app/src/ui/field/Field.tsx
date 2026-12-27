import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { LeftOut, PassPlay, PassZones } from "../../../../shared/players.ts";
import { Segmented } from "../primitives.tsx";
import css from "./Field.module.css";
import { drawField, type Hit } from "./draw.ts";
import { broadcastPitch, heightFor, MAX_YAW, OVERHEAD, passExtent, rise, type Camera, type Extent } from "./geometry.ts";
import { describePass, FEW, leftOutText, placed, RESULT_ORDER, zoneNumbers, type LeagueMode, type PlacedPlay } from "./model.ts";
import { nearest, PlayTip, prepare, reachOf, ResultFilter, Stepper, useFieldColors, usePicker, usePlayState, useWidth, type PlayState } from "./parts.tsx";
import { ZoneTable } from "./tables.tsx";

// Every throw of a player or a team, drawn at its real depth on a field (docs/cruise-queue.md,
// "The look"). One drawing with a movable camera: behind the passer, or straight overhead.
// The page decides which plays; the field handles turning, result filters, the league
// comparison and reading one throw at a time. The same facts are always there as text.

export type FieldCamera = "broadcast" | "overhead";

export interface FieldProps {
  /** Whose throws, for the text alternative: "Matthew Stafford, 2025 regular season". */
  label: string;
  /** Every throw that could be shown. A throw keeps its place in the scatter when `show` changes. */
  plays: readonly PassPlay[];
  /** The page's own filter (down, weeks, red zone). */
  show?: (p: PassPlay) => boolean;
  /** When set, only these throws keep their color: one receiver's targets on a team's field. */
  focus?: ((p: PassPlay) => boolean) | null;
  camera: FieldCamera;
  /** The page's own controls, first above the field: the switch between views. */
  controls?: ReactNode;
  /** The league's zone table for the same plays (league.json). Leave it out when `show` narrows them: the comparison would not be fair. */
  league?: PassZones | null;
  leftOut?: LeftOut;
  /** "throw" or, on a receiver's field, "target". */
  noun?: "throw" | "target";
  /** Pass the same one to two fields that are compared. Default: far enough for every play. */
  extent?: Extent;
  /** The page's own choice of play and results, when something beside the field follows it. */
  state?: PlayState;
  /** The league comparison, when the page keeps the choice; left out, the field keeps its own. */
  mode?: LeagueMode;
  onMode?: (m: LeagueMode) => void;
}

const LEAGUE_MODES = [{ value: "off", label: "Off" }, { value: "share", label: "How often" }, { value: "epa", label: "EPA each" }] as const;
const TURN_STEP = 0.15;
const RISE_MS = 480;

const playOf = (p: PlacedPlay) => p.play;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Field({ label, plays, show, focus, camera, controls, league = null, leftOut, noun = "throw", extent, state, mode: asked, onMode }: FieldProps) {
  const colors = useFieldColors();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const width = useWidth(box);
  const own = usePlayState();
  const { hidden, toggle } = state ?? own;
  const [ownMode, setOwnMode] = useState<LeagueMode>("off");
  const mode = asked ?? ownMode;
  const setMode = onMode ?? setOwnMode;
  const [turned, setTurned] = useState(false);
  // The camera straightens on its way up, so nothing is left to reset.
  if (turned && camera === "overhead") setTurned(false);
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null);
  const captionId = useId();

  // Placement is worked out from every play, so a filter never makes a throw jump.
  const all = useMemo(() => plays.map(placed).filter((p) => p !== null), [plays]);
  const order = useMemo(() => {
    const next = [0, 0, 0];
    return new Map(all.map((p) => [p, next[p.side]!++]));
  }, [all]);
  const reach = useMemo(() => extent ?? passExtent(all.map((p) => p.depth)), [extent, all]);
  const counted = useMemo(() => all.filter((p) => !show || show(p.play)), [all, show]);
  const unplaced = useMemo(() => plays.filter((p) => (!show || show(p)) && placed(p) === null).length, [plays, show]);
  const inFocus = useMemo(() => (focus ? counted.filter((p) => focus(p.play)) : counted), [counted, focus]);
  const drawn = useMemo(() => counted.filter((p) => !hidden.has(p.play.result)), [counted, hidden]);
  const steppable = useMemo(() => (focus ? drawn.filter((p) => focus(p.play)) : drawn), [drawn, focus]);
  const zones = useMemo(() => zoneNumbers(inFocus, league), [inFocus, league]);
  const picker = usePicker(steppable, playOf, state ?? own);
  const { active } = picker;
  const compare: LeagueMode = league ? mode : "off";
  const tilted = useMemo(() => (width ? broadcastPitch(reach, { width, height: heightFor(width, 0) }) : 0), [reach, width]);

  // The camera lives outside React: it moves every frame of a drag or a rise.
  const cam = useRef<Camera | null>(null);
  const hits = useRef<Hit<PlacedPlay>[]>([]);
  const frame = useRef(0);
  const paint = useCallback(() => {
    if (!cam.current || !colors) return;
    const height = heightFor(width, rise(cam.current, tilted));
    const g = prepare(canvas.current, width, height);
    if (!g) return;
    if (box.current) box.current.style.height = `${height}px`;
    hits.current = drawField(g, {
      size: { width, height }, extent: reach, camera: cam.current, tilted, plays: drawn, order, focus: focus ? (p) => focus(p.play) : null, selected: active, zones, league: compare, colors,
    });
    const spot = active && hits.current.find((h) => h.play === active);
    setTip((was) => (!spot ? null : was && was.x === spot.x && was.y === spot.y ? was : { x: spot.x, y: spot.y }));
  }, [width, reach, tilted, drawn, order, focus, active, zones, compare, colors]);
  const latest = useRef(paint);
  const repaint = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => latest.current());
  }, []);

  useLayoutEffect(() => {
    latest.current = paint;
    paint();
  }, [paint]);
  // Rise to overhead or come back down.
  const goal = camera === "overhead" ? OVERHEAD : tilted;
  const from = useRef(camera);
  useEffect(() => {
    if (!width) return;
    const start = cam.current;
    const changed = from.current !== camera;
    from.current = camera;
    if (!start || !changed || reducedMotion()) {
      cam.current = { pitch: goal, yaw: camera === "overhead" ? 0 : (start?.yaw ?? 0) };
      latest.current();
      return;
    }
    let id = 0;
    let t0 = 0;
    const step = (now: number) => {
      t0 ||= now;
      const t = Math.min(1, (now - t0) / RISE_MS);
      const e = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
      cam.current = { pitch: start.pitch + (goal - start.pitch) * e, yaw: start.yaw * (1 - e) };
      latest.current();
      if (t < 1) id = requestAnimationFrame(step);
    };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [camera, goal, width]);

  const turnTo = (yaw: number) => {
    if (!cam.current || camera !== "broadcast") return;
    const next = Math.max(-MAX_YAW, Math.min(MAX_YAW, yaw));
    cam.current = { ...cam.current, yaw: next };
    setTurned(Math.abs(next) > 0.01);
    repaint();
  };

  // A press that moves sideways turns the field; one that does not picks the nearest throw.
  const press = useRef<{ x: number; yaw: number; moved: boolean } | null>(null);
  const onDown = (e: PointerEvent<HTMLCanvasElement>) => {
    press.current = { x: e.clientX, yaw: cam.current?.yaw ?? 0, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: PointerEvent<HTMLCanvasElement>) => {
    const p = press.current;
    if (p) {
      const dx = e.clientX - p.x;
      if (Math.abs(dx) > 5) p.moved = true;
      if (p.moved) turnTo(p.yaw + (dx / Math.max(320, width)) * 1.6);
    } else if (e.pointerType === "mouse") picker.hover(nearest(hits.current, e, 9));
  };
  const onUp = (e: PointerEvent<HTMLCanvasElement>) => {
    if (press.current && !press.current.moved) picker.press(nearest(hits.current, e, reachOf(e)));
    press.current = null;
  };

  const text = active && describePass(active.play);
  const left = leftOut && leftOutText(leftOut);
  const plural = (k: number) => `${k} ${noun}${k === 1 ? "" : "s"}`;

  return (
    <figure className={css.field} aria-labelledby={captionId} data-camera={camera}>
      <div className={css.controls}>
        {controls}
        {league && (
          <div className={css.league}>
            <span>Against the league</span>
            <Segmented label="Against the league" options={LEAGUE_MODES} value={mode} onChange={setMode} />
          </div>
        )}
      </div>
      <div ref={box} className={css.stage}>
        <canvas
          ref={canvas} role="img" aria-label={`${label}: ${plural(inFocus.length)} drawn by depth and side. The numbers are in the table below.`}
          data-turns={camera === "broadcast"} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => (press.current = null)} onPointerLeave={picker.leave}
        />
        <PlayTip text={text} at={tip} width={width} />
      </div>
      {compare !== "off" && (
        <p className={css.key}>
          <span data-side="more">{compare === "share" ? `${noun === "throw" ? "Thrown" : "Targeted"} there more often than the league` : "Better than the league"}</span>
          <span data-side="less">{compare === "share" ? "Less often" : "Worse"}</span>
          {`Stronger color, bigger difference. In each zone the large number is ${compare === "share" ? "the share of these throws" : "the EPA each"}, the small one the league's.`.replace("throws", `${noun}s`)}
          {compare === "epa" && ` “few” means fewer than ${FEW} ${noun}s, too few to compare.`}
        </p>
      )}
      <div className={css.controls}>
        <Stepper noun={noun} index={picker.index} count={steppable.length} onStep={picker.step} />
        {camera === "broadcast" && (
          <div className={css.stepper} role="group" aria-label="Turn the field">
            <button type="button" aria-label="Turn left" onClick={() => turnTo((cam.current?.yaw ?? 0) - TURN_STEP)}>↺</button>
            <button type="button" className={css.reset} disabled={!turned} onClick={() => turnTo(0)}>Reset</button>
            <button type="button" aria-label="Turn right" onClick={() => turnTo((cam.current?.yaw ?? 0) + TURN_STEP)}>↻</button>
          </div>
        )}
      </div>
      <ResultFilter results={RESULT_ORDER} count={(r) => inFocus.filter((p) => p.play.result === r).length} hidden={hidden} onToggle={toggle} />
      <figcaption id={captionId} className={css.caption}>
        <span className="visually-hidden">{label}. </span>
        Depth is exact. For side the data says only left, middle or right, so {noun}s are spread out inside their third. Thin tails are yards after the catch.
        {camera === "broadcast" && " Drag sideways to turn the field."}
        {unplaced > 0 && ` ${plural(unplaced)} with no depth or side recorded, mostly thrown away, ${unplaced === 1 ? "is" : "are"} not drawn.`}
        {left && ` Not counted: ${left}.`}
      </figcaption>
      <ZoneTable zones={zones} noun={noun} />
    </figure>
  );
}
