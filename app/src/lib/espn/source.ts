// Where live data comes from. The feed only knows this interface, so the real ESPN API
// and the replay harness (replay.ts, plan 9.5) are interchangeable, and a proxy can be
// added later by changing one base URL (plan 3, "Worker later").

/** One week of a season on ESPN's scoreboard: `seasonType` 2 is the regular season, 3 the postseason (weeks 1 to 3, then 5 for the Super Bowl; 4 is the Pro Bowl). */
export interface WeekQuery {
  season: number;
  seasonType: 2 | 3;
  week: number;
}

export interface LiveSource {
  /** The feed's clock, epoch ms. Real time for ESPN; game time, possibly sped up, in a replay. */
  now(): number;
  /** How fast `now()` runs against real time. 1 for ESPN. Polling intervals are divided by it. */
  speed: number;
  /** Raw, unvalidated responses. Reject on any failure. The scoreboard is this week's, or the week asked for. */
  scoreboard(signal?: AbortSignal, week?: WeekQuery | null): Promise<unknown>;
  summary(eventId: string, signal?: AbortSignal): Promise<unknown>;
}

export const ESPN_BASE_URL: string = import.meta.env?.VITE_LIVE_BASE_URL ?? "https://site.api.espn.com/apis/site/v2/sports/football/nfl";

export class LiveFetchError extends Error {
  kind: "network" | "timeout" | "http" | "not-json";
  constructor(kind: LiveFetchError["kind"], message: string) {
    super(message);
    this.kind = kind;
  }
}

/** The one place the app makes a live request. No retries here: the poller decides when to try again. */
export async function fetchJson(baseUrl: string, path: string, opts: { signal?: AbortSignal; timeoutMs?: number; fetch?: typeof fetch } = {}): Promise<unknown> {
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 12_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(`${baseUrl}${path}`, { signal, cache: "no-store" });
  } catch (err) {
    if (timeout.aborted) throw new LiveFetchError("timeout", "No answer in time");
    throw new LiveFetchError("network", err instanceof Error ? err.message : String(err));
  }
  if (!res.ok) throw new LiveFetchError("http", `HTTP ${res.status}`);
  try {
    return (await res.json()) as unknown;
  } catch {
    throw new LiveFetchError("not-json", "The answer was not JSON");
  }
}

export function espnSource(baseUrl: string = ESPN_BASE_URL): LiveSource {
  return {
    now: () => Date.now(),
    speed: 1,
    scoreboard: (signal, week) => fetchJson(baseUrl, week ? `/scoreboard?${scoreboardQuery(week)}` : "/scoreboard", { signal }),
    summary: (eventId, signal) => fetchJson(baseUrl, `/summary?event=${encodeURIComponent(eventId)}`, { signal }),
  };
}

/** ESPN's parameters for one week (checked live 2026-12-14: `?dates=2025&seasontype=2&week=1` answers with that week's 16 games). */
export function scoreboardQuery(w: WeekQuery): string {
  return `dates=${w.season}&seasontype=${w.seasonType}&week=${w.week}`;
}
