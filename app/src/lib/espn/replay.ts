import { believableTimes, settledScores } from "./game.ts";
import { parseSummary, type EspnDrive, type EspnSummary } from "./schemas.ts";
import { ESPN_BASE_URL, fetchJson, type LiveSource } from "./source.ts";

// The replay harness (plan 9.5): a finished game served through the same LiveSource
// interface as ESPN, as if it were being played now. Its clock starts a minute before
// the first play and runs `speed` times faster than real time; each request answers with
// the game as ESPN would have shown it at that moment: plays up to the clock, the score
// and state they imply, win probability for those plays only.
//
// What a final summary cannot give back: the box score as it stood mid-game (ESPN only
// sends the final one). The replay has no box score until the game is over. A recorded
// live sequence (scripts/record-live.ts) would not have that limit.

export interface ReplayOptions {
  /** Game seconds per real second. */
  speed: number;
  /** Start this many seconds after the first play instead of a minute before it. */
  from?: number;
  /** Real time, for tests. */
  realNow?: () => number;
}

const timeOf = (p: { wallclock?: string }): number | null => {
  const t = Date.parse(p.wallclock ?? "");
  return Number.isFinite(t) ? t : null;
};

/**
 * When each play happened, by id. A play ESPN gave no time (an official timeout, a
 * defensive conversion) takes that of the play before it; without one it would never be
 * shown and the replay would never end. The same goes for a time that cannot be right.
 */
function playTimes(drives: readonly EspnDrive[]): Map<string, number> {
  const times = new Map<string, number>();
  let last = -Infinity;
  const plays = drives.flatMap((d) => d.plays);
  const own = believableTimes(plays.map((p) => timeOf(p)));
  plays.forEach((p, i) => times.set(p.id, (last = own[i] ?? last)));
  // Untimed plays before the first timed one: not before the game has begun.
  const first = Math.min(...[...times.values()].filter(Number.isFinite));
  for (const [id, t] of times) if (t === -Infinity) times.set(id, first);
  return times;
}

/** The game as it stood at `at` (epoch ms), in ESPN's summary shape. */
export function summaryAt(full: EspnSummary, at: number): EspnSummary {
  const all = full.drives?.previous ?? [];
  const times = playTimes(all);
  const released = (d: EspnDrive) => d.plays.filter((p) => times.get(p.id)! <= at);
  const total = all.reduce((n, d) => n + d.plays.length, 0);
  const drives: EspnDrive[] = [];
  for (const d of all) {
    const plays = released(d);
    if (plays.length) drives.push({ ...d, plays });
  }
  const shown = drives.reduce((n, d) => n + d.plays.length, 0);
  const over = shown === total;
  const comp = full.header.competitions[0]!;
  if (over) return full;

  // The drive in progress has no result yet.
  const last = drives.at(-1);
  if (last) drives[drives.length - 1] = { id: last.id, team: last.team, plays: last.plays };
  const lastPlay = last?.plays.at(-1);
  // The header has the right score when a row between plays does not (`settledScores`).
  const flat = all.flatMap((d) => d.plays);
  const final = (side: "home" | "away") => Number(comp.competitors.find((c) => c.homeAway === side)?.score ?? NaN);
  const header = { home: final("home"), away: final("away") };
  const score = lastPlay ? settledScores(flat, Number.isFinite(header.home + header.away) ? header : null)[flat.findIndex((p) => p.id === lastPlay.id)] : undefined;
  const ids = new Set(drives.flatMap((d) => d.plays.map((p) => p.id)));
  return {
    header: {
      ...full.header,
      competitions: [
        {
          date: comp.date,
          ...(comp.neutralSite === undefined ? {} : { neutralSite: comp.neutralSite }),
          competitors: comp.competitors.map((c) => ({ homeAway: c.homeAway, team: c.team, ...(score ? { score: String(score[c.homeAway]) } : {}) })),
          status: { type: { state: lastPlay ? "in" : "pre" } },
        },
      ],
    },
    ...(drives.length ? { drives: { previous: drives.slice(0, -1), current: drives.at(-1)! } } : {}),
    winprobability: full.winprobability.filter((p) => ids.has(p.playId)),
  };
}

/** A one-game scoreboard for the same moment, in ESPN's scoreboard shape. */
function scoreboardAt(full: EspnSummary, at: number) {
  const now = summaryAt(full, at);
  const comp = now.header.competitions[0]!;
  const lastPlay = (now.drives?.current ?? now.drives?.previous.at(-1))?.plays.at(-1);
  const gameState = comp.status.type.state;
  // The situation line as ESPN's scoreboard has it during a game (checked 2026-11-16,
  // docs/SOURCES.md): where the next play starts, and the win probability after the last one.
  const end = lastPlay?.end;
  const wp = lastPlay && now.winprobability.find((p) => p.playId === lastPlay.id);
  const situation =
    gameState === "in" && end
      ? {
          ...(end.team ? { possession: end.team.id } : {}),
          ...(end.shortDownDistanceText ? { shortDownDistanceText: end.shortDownDistanceText } : {}),
          ...(end.possessionText ? { possessionText: end.possessionText } : {}),
          isRedZone: end.yardsToEndzone !== undefined && end.yardsToEndzone > 0 && end.yardsToEndzone <= 20,
          lastPlay: { text: lastPlay.text, ...(wp ? { probability: { homeWinPercentage: wp.homeWinPercentage } } : {}) },
        }
      : undefined;
  return {
    season: full.header.season,
    week: full.header.week === undefined ? undefined : { number: full.header.week },
    events: [
      {
        id: full.header.id,
        date: comp.date,
        competitions: [
          {
            ...(full.header.competitions[0]!.neutralSite === undefined ? {} : { neutralSite: full.header.competitions[0]!.neutralSite }),
            competitors: comp.competitors,
            status: { displayClock: lastPlay?.clock.displayValue, period: lastPlay?.period.number, type: { state: gameState, shortDetail: gameState === "post" ? "Final" : undefined } },
            ...(situation ? { situation } : {}),
          },
        ],
      },
    ],
  };
}

export function replaySource(raw: unknown, opts: ReplayOptions): LiveSource {
  const parsed = parseSummary(raw);
  if (!parsed.ok) throw new Error(`This game cannot be replayed (${parsed.error})`);
  const full = parsed.value;
  const times = [...playTimes(full.drives?.previous ?? []).values()].filter(Number.isFinite);
  if (!times.length) throw new Error("This game cannot be replayed (no plays with a time)");
  const realNow = opts.realNow ?? (() => Date.now());
  const speed = Math.min(Math.max(opts.speed, 1), 100_000);
  const start = Math.min(...times) + (opts.from === undefined ? -60_000 : opts.from * 1000);
  const t0 = realNow();
  const now = () => start + (realNow() - t0) * speed;
  return {
    now,
    speed,
    scoreboard: async () => scoreboardAt(full, now()),
    summary: async (eventId) => {
      if (eventId !== full.header.id) throw new Error("Only the replayed game is available in a replay");
      return summaryAt(full, now());
    },
  };
}

/** Fetches a finished game once and returns its replay. */
export async function loadReplay(eventId: string, opts: ReplayOptions, baseUrl: string = ESPN_BASE_URL): Promise<LiveSource> {
  return replaySource(await fetchJson(baseUrl, `/summary?event=${encodeURIComponent(eventId)}`), opts);
}
