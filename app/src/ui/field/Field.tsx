import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import type { LeftOut, PassPlay, PassResult, PassZones } from "../../../../shared/players.ts";
import { Segmented } from "../primitives.tsx";
import { usePrefs } from "../../lib/prefs.ts";
import css from "./Field.module.css";
import { drawField, readColors, type FieldColors, type Hit } from "./draw.ts";
import { broadcastPitch, heightFor, MAX_YAW, OVERHEAD, passExtent, rise, type Camera, type Extent } from "./geometry.ts";
import { describePass, leftOutText, placed, RESULT_LABELS, RESULT_ORDER, signed, zoneNumbers, type LeagueMode, type PlacedPlay } from "./model.ts";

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
  onCamera?: (c: FieldCamera) => void;
  /** The league's zone table for the same plays (league.json). Leave it out when `show` narrows them: the comparison would not be fair. */
  league?: PassZones | null;
  leftOut?: LeftOut;
  /** "throw" or, on a receiver's field, "target". */
  noun?: "throw" | "target";
  /** Pass the same one to two fields that are compared. Default: far enough for every play. */
  extent?: Extent;
}

const CAMERAS = [{ value: "broadcast", label: "Broadcast" }, { value: "overhead", label: "Overhead" }] as const;
const LEAGUE_MODES = [{ value: "off", label: "Off" }, { value: "share", label: "How often" }, { value: "epa", label: "EPA each" }] as const;
const TURN_STEP = 0.15;
const RISE_MS = 480;

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The mark for one result, the same shapes as on the canvas (drawMark in draw.ts). */
export function Mark({ result }: { result: PassResult }) {
  return (
    <svg className={css.mark} data-result={result} viewBox="0 0 14 14" aria-hidden="true">
      {result === "incomplete" && <circle cx="7" cy="7" r="4.4" fill="none" strokeWidth="1.8" />}
      {result === "complete" && <circle cx="7" cy="7" r="5" stroke="none" />}
      {result === "touchdown" && <path d="M7 0.5L13.5 7L7 13.5L0.5 7Z" stroke="none" />}
      {result === "interception" && <path d="M2 2L12 12M12 2L2 12" fill="none" strokeWidth="2.8" />}
    </svg>
  );
}

export function Field({ label, plays, show, focus, camera, onCamera, league = null, leftOut, noun = "throw", extent }: FieldProps) {
  const { theme } = usePrefs();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [hidden, setHidden] = useState<ReadonlySet<PassResult>>(new Set());
  const [mode, setMode] = useState<LeagueMode>("off");
  const [selected, setSelected] = useState<PlacedPlay | null>(null);
  const [turned, setTurned] = useState(false);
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
  const active = selected && steppable.includes(selected) ? selected : null;
  const compare: LeagueMode = league ? mode : "off";
  const tilted = useMemo(() => (width ? broadcastPitch(reach, { width, height: heightFor(width, 0) }) : 0), [reach, width]);

  // The camera lives outside React: it moves every frame of a drag or a rise.
  const cam = useRef<Camera | null>(null);
  const hits = useRef<Hit[]>([]);
  const colors = useRef<FieldColors | null>(null);
  const frame = useRef(0);
  const paint = useCallback(() => {
    const cv = canvas.current;
    const g = cv?.getContext("2d");
    if (!cv || !g || !width || !cam.current || !colors.current) return;
    const height = heightFor(width, rise(cam.current, tilted));
    if (box.current) box.current.style.height = `${height}px`;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (cv.width !== Math.round(width * dpr) || cv.height !== Math.round(height * dpr)) {
      cv.width = Math.round(width * dpr);
      cv.height = Math.round(height * dpr);
    }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    hits.current = drawField(g, {
      size: { width, height }, extent: reach, camera: cam.current, tilted, plays: drawn, order, focus: focus ? (p) => focus(p.play) : null, selected: active, zones, league: compare, colors: colors.current,
    });
    const spot = active && hits.current.find((h) => h.play === active);
    setTip((was) => (!spot ? null : was && was.x === spot.x && was.y === spot.y ? was : { x: spot.x, y: spot.y }));
  }, [width, reach, tilted, drawn, order, focus, active, zones, compare]);
  const latest = useRef(paint);
  const repaint = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => latest.current());
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => entry && setWidth(Math.round(entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    latest.current = paint;
    paint();
  }, [paint]);
  // useApplyTheme sets the theme on <html> in an effect of a parent, so read it a frame later.
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      if (canvas.current) colors.current = readColors(canvas.current);
      latest.current();
    });
    return () => cancelAnimationFrame(id);
  }, [theme]);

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
  const chooseCamera = (c: FieldCamera) => {
    setTurned(false);
    onCamera?.(c);
  };

  // A press that moves sideways turns the field; one that does not picks the nearest throw.
  // One found by hovering is dropped when the mouse leaves; one that was pressed stays.
  const hovering = useRef(false);
  const press = useRef<{ x: number; yaw: number; moved: boolean } | null>(null);
  const nearest = (e: PointerEvent, reachPx: number) => {
    const b = e.currentTarget.getBoundingClientRect();
    const [x, y] = [e.clientX - b.left, e.clientY - b.top];
    let best: PlacedPlay | null = null;
    let bestD = reachPx ** 2;
    // Later marks lie on top, so they win a tie.
    for (const h of hits.current) {
      const d = (h.x - x) ** 2 + (h.y - y) ** 2;
      if (d <= bestD) [best, bestD] = [h.play, d];
    }
    return best;
  };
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
    } else if (e.pointerType === "mouse") {
      const near = nearest(e, 9);
      if (near && near !== active) {
        hovering.current = true;
        setSelected(near);
      }
    }
  };
  const onUp = (e: PointerEvent<HTMLCanvasElement>) => {
    if (press.current && !press.current.moved) {
      hovering.current = false;
      setSelected(nearest(e, e.pointerType === "mouse" ? 14 : 24));
    }
    press.current = null;
  };
  const onLeave = () => {
    if (hovering.current) setSelected(null);
    hovering.current = false;
  };

  const index = active ? steppable.indexOf(active) : -1;
  const stepTo = (by: number) => {
    hovering.current = false;
    setSelected(steppable[index < 0 ? (by > 0 ? 0 : steppable.length - 1) : (index + by + steppable.length) % steppable.length] ?? null);
  };
  const toggle = (r: PassResult) => setHidden((was) => {
    const next = new Set(was);
    if (!next.delete(r)) next.add(r);
    return next;
  });
  const n = (r: PassResult) => inFocus.filter((p) => p.play.result === r).length;
  const text = active && describePass(active.play);
  const left = leftOut && leftOutText(leftOut);
  const plural = (k: number) => `${k} ${noun}${k === 1 ? "" : "s"}`;

  return (
    <figure className={css.field} aria-labelledby={captionId} data-camera={camera}>
      <div className={css.controls}>
        {onCamera && <Segmented label="View" options={CAMERAS} value={camera} onChange={chooseCamera} />}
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
          data-turns={camera === "broadcast"} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => (press.current = null)} onPointerLeave={onLeave}
        />
        {tip && text && (
          <div className={css.tip} data-below={tip.y < 110} style={{ left: Math.max(8, Math.min(width - 272, tip.x - 132)), top: tip.y }}>
            <strong>
              {text.title} <span>{text.epa}</span>
            </strong>
            <span>{text.who}</span>
            <span>{text.where}</span>
            <small>{text.when}</small>
          </div>
        )}
      </div>
      <div className={css.controls}>
        <div className={css.stepper} role="group" aria-label={`Read one ${noun} at a time`}>
          <button type="button" aria-label={`Previous ${noun}`} disabled={!steppable.length} onClick={() => stepTo(-1)}>‹</button>
          <span>{active ? `${index + 1} of ${steppable.length}` : steppable.length ? `Tap a ${noun}` : `No ${noun}s to show`}</span>
          <button type="button" aria-label={`Next ${noun}`} disabled={!steppable.length} onClick={() => stepTo(1)}>›</button>
        </div>
        {camera === "broadcast" && (
          <div className={css.stepper} role="group" aria-label="Turn the field">
            <button type="button" aria-label="Turn left" onClick={() => turnTo((cam.current?.yaw ?? 0) - TURN_STEP)}>↺</button>
            <button type="button" className={css.reset} disabled={!turned} onClick={() => turnTo(0)}>Reset</button>
            <button type="button" aria-label="Turn right" onClick={() => turnTo((cam.current?.yaw ?? 0) + TURN_STEP)}>↻</button>
          </div>
        )}
      </div>
      <p className="visually-hidden" role="status">{text && `${text.title}. ${text.who}. ${text.where}. ${text.when}. ${text.epa}.`}</p>
      <div className={css.results} role="group" aria-label="Show results">
        {RESULT_ORDER.map((r) => (
          <button key={r} type="button" aria-pressed={!hidden.has(r)} onClick={() => toggle(r)}>
            <Mark result={r} /> {RESULT_LABELS[r]} <b>{n(r)}</b>
          </button>
        ))}
      </div>
      <figcaption id={captionId} className={css.caption}>
        <span className="visually-hidden">{label}. </span>
        Depth is exact. For side the data says only left, middle or right, so {noun}s are spread out inside their third. Thin tails are yards after the catch.
        {camera === "broadcast" && " Drag sideways to turn the field."}
        {unplaced > 0 && ` ${plural(unplaced)} with no depth or side recorded, mostly thrown away, ${unplaced === 1 ? "is" : "are"} not drawn.`}
        {left && ` Not counted: ${left}.`}
      </figcaption>
      <details className={css.table}>
        <summary>The numbers by zone</summary>
        <div>
          <table>
            <thead>
              <tr>
                <th scope="col">Zone</th><th scope="col">{noun === "throw" ? "Throws" : "Targets"}</th><th scope="col">Complete</th><th scope="col">Yards</th><th scope="col">TD</th><th scope="col">INT</th><th scope="col">EPA each</th>
              </tr>
            </thead>
            <tbody>
              {zones.map((z) => (
                <tr key={z.label}>
                  <th scope="row">{z.label}</th>
                  <td>{z.throws}{z.league && <small>{pct(z.share)}, league {pct(z.league.share)}</small>}</td>
                  <td>{z.compPct === null ? "–" : pct(z.compPct)}{z.league?.compPct != null && <small>league {pct(z.league.compPct)}</small>}</td>
                  <td>{z.yards}</td>
                  <td>{z.touchdowns}</td>
                  <td>{z.interceptions}</td>
                  <td>{z.epaEach === null ? "–" : signed(z.epaEach)}{z.league?.epaEach != null && <small>league {signed(z.league.epaEach)}</small>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}

const pct = (v: number) => `${Math.round(v * 100)}%`;
