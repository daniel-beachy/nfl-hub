import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { seasonForDate } from "../../../../shared/ids.ts";
import { useSearchParams } from "react-router";
import { LiveFeed, type FeedState } from "../../lib/espn/feed.ts";
import { loadReplay } from "../../lib/espn/replay.ts";
import { espnSource, type WeekQuery } from "../../lib/espn/source.ts";
import { cutoffFor, slateAt, viewAt, type GameView, type SlateView } from "../../lib/espn/timeshift.ts";
import { usePrefs } from "../../lib/prefs.ts";
import { Notice } from "../../ui/primitives.tsx";
import { parseWeek, weekKey } from "./slate.ts";

// One LiveFeed for the whole Live area, made when the area opens and stopped when it
// closes. With `?replay={eventId}` in the address (plan 9.5) the feed runs on a replay of
// that finished game instead of ESPN: `&speed=20` (game seconds per second, the default)
// and `&from=1800` (start that many seconds after the first play). Outside a replay,
// `?season=2025&week=3` makes the slate show that week (M2-8; slate.ts).

const LiveContext = createContext<LiveFeed | null>(null);

/** The NFL season today belongs to (January and February close the season before). */
export const currentSeason = () => seasonForDate(new Date().toISOString().slice(0, 10));

/** The week chosen in the address, or null for ESPN's current week (and always in a replay). */
export function useChosenWeek(): WeekQuery | null {
  const [params] = useSearchParams();
  if (params.get("replay")) return null;
  return parseWeek(params.get("season"), params.get("week"), currentSeason());
}

export function useIsReplay(): boolean {
  const [params] = useSearchParams();
  return params.has("replay");
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const [params] = useSearchParams();
  const replay = params.get("replay");
  const speed = Number(params.get("speed")) || 20;
  const from = params.has("from") ? Number(params.get("from")) || 0 : undefined;
  const key = replay ? `${replay}|${speed}|${from}` : "espn";
  const [made, setMade] = useState<{ key: string; feed: LiveFeed | null; error: string | null } | null>(null);
  const week = useChosenWeek();
  const weekRef = useRef(week);
  useEffect(() => {
    weekRef.current = week;
  });

  useEffect(() => {
    let wanted = true;
    let feed: LiveFeed | null = null;
    Promise.resolve(replay ? loadReplay(replay, { speed, from }) : espnSource()).then(
      (source) => {
        if (!wanted) return;
        feed = new LiveFeed(source);
        feed.setWeek(weekRef.current);
        feed.start();
        setMade({ key, feed, error: null });
      },
      (err: unknown) => wanted && setMade({ key, feed: null, error: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      wanted = false;
      feed?.stop();
    };
  }, [key, replay, speed, from]);

  const current = made?.key === key ? made : null;
  const wantedWeek = week ? `${week.season}|${weekKey(week)}` : "";
  useEffect(() => {
    current?.feed?.setWeek(weekRef.current);
  }, [current?.feed, wantedWeek]);
  if (current?.error) return <Notice title="This replay could not be loaded" tone="bad">{current.error}</Notice>;
  if (!current?.feed) return <Notice title="Loading" />;
  return (
    <LiveContext.Provider value={current.feed}>
      {replay && (
        <div style={{ marginBottom: "var(--space-4)" }}>
          <Notice title={`Replay at ${speed}x`}>A finished game played back as if live. Remove “replay” from the address to see today’s games.</Notice>
        </div>
      )}
      {children}
    </LiveContext.Provider>
  );
}

export function useLiveFeed(): LiveFeed {
  const feed = useContext(LiveContext);
  if (!feed) throw new Error("useLiveFeed outside LiveProvider");
  return feed;
}

/** The feed's raw state: the newest data. Only for health notices and for calibration; pages draw `useGameView` and `useSlateView`. */
export function useFeedState(): FeedState {
  const feed = useLiveFeed();
  return useSyncExternalStore(feed.subscribe, feed.getState);
}

/** The feed's clock, re-read about once a (game) second, so delayed plays appear on time between polls. */
export function useNow(): number {
  const feed = useLiveFeed();
  const [now, setNow] = useState(() => feed.source.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(feed.source.now()), Math.max(100, 1000 / feed.source.speed));
    return () => clearInterval(timer);
  }, [feed]);
  return now;
}

/** What the viewer may see right now, given the delay in preferences (plan 9.3). */
export function useDelayed(): { now: number; cutoff: number; game: GameView | null; slate: SlateView | null } {
  const { game, boxHistory, slateHistory } = useFeedState();
  const { liveDelaySeconds, liveDelayOn } = usePrefs();
  const now = useNow();
  const cutoff = cutoffFor(now, liveDelaySeconds, liveDelayOn);
  return { now, cutoff, game: game ? viewAt(game, cutoff, boxHistory) : null, slate: slateAt(slateHistory, cutoff) };
}
