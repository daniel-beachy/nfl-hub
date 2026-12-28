import { useState } from "react";
import { delayToShow, MAX_DELAY_SECONDS } from "../../lib/espn/timeshift.ts";
import { periodLabel, waitText } from "../../lib/periods.ts";
import { setPrefs, usePrefs } from "../../lib/prefs.ts";
import { Badge, Card, Segmented } from "../../ui/primitives.tsx";
import css from "./Live.module.css";
import { useFeedState, useLiveFeed } from "./useLive.tsx";

// The spoiler delay's controls (plan 9.3). The page header always says how far behind
// the page is ("Delayed 38 s") with a one-tap live switch; "Adjust" opens the 5 s nudges
// and, on a game page, "Sync to my TV".

export function useDelayPanel() {
  const [open, setOpen] = useState(false);
  return { open, toggle: () => setOpen((o) => !o), close: () => setOpen(false) };
}

export function DelayControls({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { liveDelaySeconds: seconds, liveDelayOn: on } = usePrefs();
  const delayed = on && seconds > 0;
  return (
    <div className={css.delay} data-testid="delay" data-delay={delayed ? seconds : 0}>
      <Badge tone={delayed ? "warn" : "ok"}>{delayed ? `Delayed ${waitText(seconds)}` : "Live, no delay"}</Badge>
      <Segmented
        label="Delay"
        value={delayed || (on && open) ? "delayed" : "live"}
        onChange={(v) => {
          setPrefs({ liveDelayOn: v === "delayed" });
          // With no delay set yet, "Delayed" means "let me set one".
          if (v === "delayed" && seconds === 0 && !open) onToggle();
        }}
        options={[
          { value: "delayed", label: "Delayed" },
          { value: "live", label: "Live" },
        ]}
      />
      <button type="button" className={css.pill} aria-expanded={open} onClick={onToggle}>
        Adjust
      </button>
    </div>
  );
}

export function DelayPanel({ onDone }: { onDone: () => void }) {
  const { liveDelaySeconds: seconds } = usePrefs();
  const { game } = useFeedState();
  const feed = useLiveFeed();
  const nudge = (by: number) => setPrefs({ liveDelaySeconds: Math.min(MAX_DELAY_SECONDS, Math.max(0, seconds + by)), liveDelayOn: true });
  // Calibration is the one place that reads the newest plays: it has to, to offer the play that is on TV now.
  // Not on a game that ended long ago: a tap there would set the longest delay there is.
  const newest = game?.plays.at(-1);
  const onAir = newest !== undefined && (game!.state !== "post" || newest.at > feed.source.now() - MAX_DELAY_SECONDS * 1000);
  const recent = onAir ? game!.plays.slice(-8).reverse() : [];

  return (
    <Card flush>
      <div className={css.panelHead}>
        <span className={css.nudge}>
          <button type="button" className={css.pill} onClick={() => nudge(-5)} disabled={seconds === 0} aria-label="5 seconds less delay">
            −5 s
          </button>
          <span className={css.num}>{waitText(seconds)}</span>
          <button type="button" className={css.pill} onClick={() => nudge(5)} disabled={seconds >= MAX_DELAY_SECONDS} aria-label="5 seconds more delay">
            +5 s
          </button>
        </span>
        <button type="button" className={css.pill} onClick={onDone}>
          Done
        </button>
      </div>
      {recent.length > 0 ? (
        <div className={css.syncPanel}>
          <h3 className={css.syncTitle}>Sync to my TV</h3>
          <p className={css.meta}>
            Tap the play that just happened on your TV. These are the newest plays ESPN has, so this list can be ahead of your broadcast. If ESPN itself is behind your TV, the page cannot catch up; the delay can only hold things back.
          </p>
          <ol className={css.list}>
            {recent.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  className={css.syncPlay}
                  data-sync-play={p.id}
                  onClick={() => {
                    setPrefs({ liveDelaySeconds: delayToShow(p, feed.source.now()), liveDelayOn: true });
                    onDone();
                  }}
                >
                  <span className={css.meta}>
                    {periodLabel(p.period)} {p.clock}
                  </span>
                  <span>{p.text || p.type}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <p className={`${css.meta} ${css.panelNote}`}>Set the delay to how far your TV is behind. To sync to a play on screen, open a game that is under way.</p>
      )}
    </Card>
  );
}
