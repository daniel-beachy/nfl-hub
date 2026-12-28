# NFL Hub: build plan

Written 2026-11-12 by Claude Fable 5.2 with Dan, for later build sessions (mostly Opus).
Status: **plan approved by Dan on 2026-11-12. Building started 2026-11-13; `CLAUDE.md` says what is done.**

Read this whole file before building anything. Tasks are tagged:

- **[F]** core or hard: Fable builds it, only when Dan says go.
- **[O]** well defined and bounded: Opus builds it from this plan.

If something here turns out to be wrong (an endpoint changed, a library does not do what the plan assumes), fix the plan in the same commit as the code and say so in the commit message. Do not silently work around it.

## 1. What this is

One NFL web app with one entry point, replacing five fragmented one-shot projects. Dan is the user. It is a hobby tool: free to run, pleasant to use on a phone, laptop and iPad, and above all **still working a year from now without anyone touching it**.

Three areas, built in this order:

1. **Season**: championship, conference, division and playoff probabilities, projected wins, award odds and stat leaders, over time, from several sources.
2. **Live**: pick a game you are watching and follow it with richer stats (win probability, EPA, success rate), delayed to match your TV so nothing is spoiled. Also good for post-game review.
3. **Players**: advanced QB, RB and WR analytics with field-zone charts, at leaders, team and individual scope, seasons 2020 onward.

Out of scope: fantasy football (Sunday HQ and the Command Center stay separate; Sunday HQ may be rebuilt later as its own project and linked from the hub), logins, anything paid.

Nothing is reused from the old repos except the real 2026 snapshot data in `nfl-season-tracker-v3`. Do not read the old code for inspiration.

## 2. Principles (these decide every tradeoff)

1. **Last known good, always.** A failed fetch never blanks the site and never overwrites good data. Every stage writes only after validating, and the app always has the previous good file.
2. **Sources are optional, the app is not.** Any single provider can vanish and every page still renders. Only ESPN (live games) and nflverse (history, players) are structural; both get explicit degraded modes.
3. **Failures are loud to Claude, quiet to Dan.** The UI shows a small stale badge. The detail goes to `status.json`, a status page, and a GitHub issue that a Claude session can read and act on.
4. **Never invent data.** Missing is missing. Estimates and retrospective computations are labeled as such.
5. **Few moving parts.** One language (TypeScript), one daily workflow, static hosting, a short dependency list with a lockfile. Every dependency is a future breakage.
6. **Provider parsing is isolated and fixture-tested.** Each provider is one adapter file with recorded real payloads as test fixtures, so a fix is a one-file change that a test proves.

## 3. Decisions already made with Dan

| Topic | Decision |
|---|---|
| Name, repo | `nfl-hub`, `daniel-beachy/nfl-hub`, public |
| Hosting | GitHub Pages + one scheduled GitHub Actions workflow (playbook tier 2). No server. Browser calls ESPN directly for live games. |
| Worker later | The live data client goes through one `fetchJson` wrapper with a configurable base URL, so a Cloudflare Worker proxy can be added without touching features. Not built now. |
| Login | None. Favorite team and view preferences live in `localStorage`. |
| Source switching | No global source selector. Each chart has its own source tabs showing only sources that have data for that chart. Switching never resets the view. |
| Capture cadence | Daily. |
| Own model | Yes: a hub forecast model is a first-class source and backfills 2020 to 2025. |
| Live EPA | Yes: estimated in the browser during the game, replaced by official nflverse EPA the next day. |
| Field charts | Zone based (depth by left/middle/right, run gaps). Free data has no per-play x/y coordinates. |
| Seasons | 2020 onward for players and model backfill. |
| Monitoring | Status page in the app, `status.json`, auto-opened GitHub issues, a runbook for Claude. |
| Default source | Consensus (median of the betting markets) where present. |
| Look and feel | Section 11 accepted as the starting point; reviewed with Dan when the first real UI exists (M1). |
| QA | Independent agent QA passes before every checkpoint, per `docs/QA.md`. |
| Old projects | Deprecated per section 12. |

## 4. Data sources (verified live on 2026-11-12)

| Source | Used for | Access | Reliability notes |
|---|---|---|---|
| **ESPN site/core APIs** | Live scoreboard, game summary (plays, win probability, box score), FPI forecasts, schedule, teams, DraftKings futures | Keyless, undocumented, `access-control-allow-origin: *` | Worked every week of 2026. Undocumented, so validate shape and season on every response. |
| **nflverse-data releases** | Play-by-play with EPA/CPOE, weekly player stats, schedules and results, Next Gen Stats, FTN charting, PFR advanced, snap counts, rosters, players | GitHub release assets, keyless | Updated daily in season. Post-game only. The old `player_stats` release is dead (last update 2025-05); use `stats_player`. |
| **Hub model** | Team forecasts for every metric, every week since 2020 | Computed in our pipeline from nflverse `games` | Cannot go offline. |
| **Polymarket Gamma** | Super Bowl, conference, division, make-playoffs, awards | Keyless. **Must send `Accept-Encoding: gzip`**; requests with `limit` above 50 are rejected otherwise. | Worked every week. Event slugs change yearly, so discover by tag and title pattern, never by hard-coded slug. |
| **Kalshi** | Super Bowl (`KXSB`), conference (`KXNFLAFCCHAMP`, `KXNFLNFCCHAMP`), divisions (`KXNFLAFCNORTH` etc.), playoffs (`KXNFLPLAYOFF`), 1 seed (`KXNFL1SEED`), awards (`KXNFLMVP`, `KXNFLOPOTY` etc.; see `docs/SOURCES.md`). No 2026 win totals. | `https://api.elections.kalshi.com/trade-api/v2`, keyless for market data, no CORS header (fine: pipeline only) | New to us. Prices are strings in `yes_bid_dollars`, `yes_ask_dollars`, `last_price_dollars`. Use bid/ask midpoint, falling back to last price when the spread is over 10 cents. |
| **DraftKings via ESPN futures** | Super Bowl, conference, division, make-playoffs, awards | `sports.core.api.espn.com/v2/.../seasons/{y}/futures` | Worked every week. No odds timestamp. |
| **Bovada** | Super Bowl, conference, division, 1 seed, playoffs, win totals, awards (four coupon paths) | Keyless JSON | **Flaky.** Missing entirely in 2 of 10 weeks and partial in most. The bare URL returns `{}`; `?lang=en` returned full data on the day tested. Retry with backoff; treat as a bonus source. |

Not included: **Novig** (only an undocumented GraphQL endpoint that rejected plain requests; revisit if they publish an API). Anything that needs a key or an account.

Exact endpoints live in `docs/SOURCES.md` (task M0-9), one section per source with a sample request, the fields we read, and what "healthy" looks like.

## 5. Architecture

```text
            GitHub Actions: daily.yml (08:00 and 15:00 UTC)
  ┌──────────────────────────────────────────────────────────────┐
  │ capture ─► snapshots (append-only, committed to main)        │
  │ nflverse ─► leaders, EP table, official EPA,┐                │
  │             player analytics                │                │
  │ model ───► hub forecasts                    ├─► derived data │
  │ compile ─► chart-ready series               ┘  (branch)      │
  │ health ──► status.json, GitHub issues                        │
  │ deploy ──► GitHub Pages (app + data)                         │
  └──────────────────────────────────────────────────────────────┘
  Browser ─► static JSON on Pages (season, players)
          ─► ESPN directly, polled (live games only)
```

### 5.1 Stack

- **App:** Vite, React, TypeScript, React Router with hash routing (no Pages 404 tricks). No CSS framework; CSS variables and CSS modules. Charts are our own SVG components on `d3-scale` and `d3-shape` (full control of the 32-line charts and field diagrams, and no chart-library upgrades to break).
- **Pipeline:** TypeScript run with `tsx` on Node 24, in the same repo, sharing types and `zod` schemas with the app. Parquet read with `hyparquet` (proved in M0-8: nflverse files are Snappy-compressed and read natively, so the `.csv.gz` fallback was not needed).
- **Tests:** Vitest for units and adapter contract tests, Playwright for a small smoke suite at phone and desktop widths (`e2e/`, Chromium only, against `vite preview` with real data files from `e2e/fixtures/` served under `/data/`; `npm run e2e`).
- Keep runtime dependencies to roughly: `react`, `react-dom`, `react-router`, `d3-scale`, `d3-shape`, `zod`. Justify anything else in the PR.

### 5.2 Repo layout

```text
app/                 React app (src/, index.html, vite.config.ts)
  src/features/season|live|players|status/
  src/ui/            design system: tokens, SourceTabs, charts, Field
  src/lib/           data loading, prefs, espn live client
pipeline/
  sources/           one adapter per provider + fixtures/
  capture.ts         runs adapters, writes snapshots
  nflverse/          download + aggregate
  model/             hub forecast model
  live-model/        EP table builder
  compile.ts         snapshots + model -> chart series
  health.ts          status.json + issue sync
shared/              zod schemas, team table, metric ids (imported by both)
data/snapshots/      committed, append-only: {season}/{YYYY-MM-DD}.json
docs/                PLAN.md, SOURCES.md, RUNBOOK.md, DATA-CONTRACT.md
.github/workflows/   daily.yml, ci.yml
```

### 5.3 Two kinds of data, stored differently

1. **Observations** (odds and forecasts captured from providers) cannot be re-fetched later. They are committed to `main` under `data/snapshots/{season}/{date}.json`, one immutable file per day. Per-day files keep git growth small (target under 100 KB per day; cap award lists at the top 25 candidates per market).
2. **Derived data** (player analytics, stat leaders, model output, compiled chart series, EP table, `status.json`) is reproducible from observations plus nflverse. It is not committed to `main`. Each run publishes it to an orphan branch `derived` with a single force-pushed commit. A stage that fails leaves that stage's previous files in place. The deploy job combines the app build with the `derived` branch contents under `/data/`.

### 5.4 The daily workflow

One workflow, `daily.yml`, on `schedule` (08:00 UTC and 15:00 UTC), `workflow_dispatch`, and push to `main`. GitHub often starts scheduled runs hours late; nothing may depend on the exact time.

Jobs, each independent so one failure does not stop the others:

1. `capture`: run every adapter, validate, write today's snapshot, commit. The 15:00 run only retries sources whose status today is not `ok` and merges results into the same file; an `ok` block is never overwritten.
2. `nflverse`: download needed release assets (cached by asset `updated_at`), build analytics, leaders and the EP table.
3. `model`: update ratings from finished games, simulate, write forecasts.
4. `compile`: turn snapshots and model output into chart-ready series files.
5. `health`: compute `status.json`, open, update or close GitHub issues.
6. `deploy`: build the app, assemble data, deploy to Pages. Runs even if earlier jobs failed, using last known good data.

08:00 UTC is after every night game has ended and after ESPN's FPI refresh (observed around 06:00 to 07:00 UTC). If a game is in progress when a capture actually runs, the snapshot is still written with `gamesInProgress: true` and the weekly view skips it.

The daily commit also keeps the schedule alive (GitHub disables schedules after 60 days without repo activity).

## 6. Data contract

Full schemas go in `shared/` as zod and are documented in `docs/DATA-CONTRACT.md` (M0-2). The shape below is the agreed design.

### 6.1 Identifiers

- Teams: nflverse abbreviations (`KC`, `SF`, `LA`, `WAS`...) as the canonical id. `shared/teams.ts` maps ESPN ids, ESPN abbreviations, Kalshi and Polymarket naming, and Bovada names to it, and holds conference, division and colors (primary, alternate, and a computed readable-on-dark and readable-on-light color).
- Players: nflverse `gsis_id` canonical, with `espn_id` from the nflverse `players` file for joining ESPN and market data. Market candidates that cannot be matched keep their display name and a null id. Not built yet (QA-M0-12): every snapshot candidate has `playerId: null` until matching is added, at the latest before the M1 award charts need it.
- Team metrics: `superBowl`, `conference` (win conference), `division`, `playoffs`, `wins` (projected or market win total), `seed1`.
- Award markets: `mvp`, `opoy`, `dpoy`, `oroy`, `droy`, `coy`, `cpoy`.
- Source ids: `hub`, `espn-fpi`, `draftkings`, `polymarket`, `kalshi`, `bovada`. Plus a computed `consensus`.

### 6.2 Daily snapshot file

```jsonc
{
  "schemaVersion": 1,
  "season": 2026,
  "date": "2026-11-12",
  "capturedAt": "2026-11-12T08:41:10Z",
  "context": { "phase": "regular", "lastCompletedWeek": 9, "gamesInProgress": false },
  "sources": {
    "polymarket": {
      "status": "ok",                    // ok | partial | error
      "fetchedAt": "...", "observedAt": null, "durationMs": 812,
      "error": null,                     // { kind, message, httpStatus } when not ok
      "teams": { "KC": { "superBowl": 0.081, "conference": 0.17, "division": 0.52, "playoffs": 0.83 } },
      "awards": { "mvp": [ { "playerId": "00-0034857", "name": "Josh Allen", "team": "BUF", "prob": 0.24 } ] },
      "coverage": { "superBowl": 32, "conference": 32, "division": 32, "playoffs": 32, "wins": 0 },
      "raw": { "superBowlSum": 1.03 }    // pre-normalization sums, for honesty and debugging
    }
  }
}
```

Rules:

- Probabilities are fractions 0 to 1. `wins` is a number of wins.
- Market probabilities are de-vigged by proportional normalization only when the group is complete (32 for Super Bowl, 16 per conference, 4 per division). Two-way markets (make playoffs yes/no) are de-vigged pairwise. Award probabilities stay raw. Incomplete groups stay raw and the coverage count says so.
- A metric a source does not offer is absent, never zero or null-filled.
- An adapter that throws produces `status: "error"` with the error recorded. The snapshot is still written.

### 6.3 Compiled series (what the app loads)

`data/season/{season}/series.json`: for each metric, each source, each team, an array aligned to a shared date axis, with `null` for missing days, plus per-source availability (`firstDate`, `lastDate`, `daysMissingInLast7`). `consensus` is the median across market sources (`draftkings`, `polymarket`, `kalshi`, `bovada`) with at least two present that day. A second, smaller `weekly.json` holds one point per completed week (the first snapshot after the week's last game) and is the default resolution; the daily view is a toggle.

### 6.4 status.json

```jsonc
{
  "generatedAt": "...",
  "overall": "degraded",                 // ok | degraded | down
  "sources": [ {
    "id": "bovada", "tier": "bonus",     // core | standard | bonus
    "status": "error", "lastOk": "2026-11-09", "consecutiveFailures": 3,
    "error": { "kind": "empty-response", "message": "...", "httpStatus": 200 },
    "coverage": { "superBowl": 0 }, "issue": 14
  } ],
  "stages": [ { "id": "nflverse", "status": "ok", "lastOk": "...", "detail": "pbp 2026 updated 2026-11-12T17:34Z" } ],
  "dataFreshness": { "snapshots": "2026-11-12", "pbp": "2026-11-12", "model": "2026-11-12" }
}
```

## 7. Reliability system

### 7.1 Adapter contract [F]

```ts
interface SourceAdapter<P> {
  id: SourceId; name: string; kind: 'model' | 'forecast' | 'market';
  tier: 'core' | 'standard' | 'bonus';
  expects: { teams: TeamMetric[]; awards: AwardMarket[] }; // what it normally offers
  payload: z.ZodType<P>;                              // the provider shape we rely on
  fetch(ctx: FetchCtx): Promise<unknown>;             // network only, no parsing
  parse(payload: P, ctx: AdapterCtx): ParsedSource;   // pure, no network
}
```

Built in M0-3 (`pipeline/sources/types.ts`); the checks are specified in `docs/DATA-CONTRACT.md` section 2.2.

- `fetch` goes through one shared HTTP helper (`pipeline/lib/http.ts`): host allowlist, 20 s timeout, size cap, explicit `Accept-Encoding: gzip` and a browser-like `User-Agent`, three attempts with backoff on network errors, 5xx, 429, and responses a source declares empty (Bovada's `{}`).
- The framework validates the raw response against `payload` before `parse` sees it. A shape failure is `error.kind: "schema-drift"` and includes the zod path, which tells Claude exactly what changed.
- `parse` only maps provider values to our ids. Sanity checks and de-vigging then run in one shared place (`finalize.ts`), the same for every source: season matches, team count expected, probabilities in range, complete groups sum close to 1 before normalization (0.95 to 1.6), not all zero. Violations downgrade to `partial` or `error` with a specific `kind`.
- Each adapter has `fixtures/<source>/<date>.json`, a real recorded payload trimmed to the fields `payload` reads (Polymarket's raw responses are megabytes), and `<date>.expected.json`, the result it must parse to. One contract test (`contract.test.ts`) runs every adapter against its fixtures. `npm run fixture -- <source>` records a fresh pair.
- On failure, the raw response is written to `tmp/failed-payloads/` and uploaded as a workflow artifact (`failed-payloads`), and its first 2 KB goes into the snapshot's error block.

### 7.2 Health and issues [F]

- Failure thresholds for opening an issue: `core` after 1 failed day, `standard` after 2, `bonus` after 3. When no market source is ok or fewer than two sources are ok, `overall` is `down` and one `All sources down` issue opens on day 1 (QA-M0-2).
- One issue per source, labeled `source-down`, titled `Source down: <id>`. The body is regenerated each run: error kind and message, last ok date, link to the failing run and artifact, the adapter file path, and the exact repro command. The issue closes itself with a comment when the source recovers.
- Stage failures (nflverse, model, compile, deploy) open `pipeline-broken` issues the same way.
- If `health.ts` itself crashes it writes a minimal `status.json` (overall `down`, a `health` stage error), publishes it, and fails its job so the run shows red (QA-M0-8). The deploy still runs (`if: always()`).

### 7.3 Tools for the fixing session [O, after F defines the contract]

- `npm run doctor`: probes every source live, prints a table (status, coverage, latency, error kind). Read-only.
- `npm run capture -- --source <id> --dry-run`: runs one adapter and prints the normalized result.
- `docs/RUNBOOK.md`: how to read `status.json`, how to reproduce, the usual failure kinds and their usual fixes, how to re-record a fixture, and the rule that a fix ships with an updated fixture.
- `CLAUDE.md` points to the runbook first.

### 7.4 In the app

- Charts never show an error state for a missing source; that source's tab is simply not there, or is marked stale.
- A source whose latest value is older than 3 days gets a small "stale since Nov 9" marker on its tab.
- A footer link "Data status" opens the status page: one row per source and stage, last ok, coverage, link to the open issue.
- If the static data itself fails to load, the app shows the cached copy from the last visit (service worker or `localStorage` for the small season files) with an "offline copy" badge.
- Live mode has its own inline states: "ESPN not responding, retrying", with the last received data left on screen.

## 8. Season area (replaces Sunday Signal)

### 8.1 Pages

- **Outlook:** Super Bowl (32 teams), Make Super Bowl (AFC, NFC), Win Division (8 small multiples), Make Playoffs (AFC, NFC), Projected Wins, 1 seed. Time on the x axis with week bands, team-colored lines, favorite team emphasized, hover and tap tooltips, tap a legend entry to isolate teams.
- **Standings and playoff picture:** current seeds with each team's hub-model playoff, division and seed odds.
- **Leaders:** top 10 per category (passing, rushing, receiving yards and TDs, receptions, sacks, interceptions, plus EPA-based ones from section 10), as current cards and as cumulative week-by-week lines. Built from nflverse `stats_player`, so 2020 to 2025 are real.
- **Awards:** per award, candidates over time, with source tabs.
- Season selector: 2020 to current. Seasons before 2026 have the hub model and leaders only, and say so once at the top.

### 8.2 Source tabs (the fix for Dan's main complaint) [F: component and state model]

- Every chart or chart group has a compact tab row listing only the sources with data for that metric in the visible range. No disabled entries and no "not available in this source" message anywhere.
- Order: Consensus, ESPN FPI, Hub Model, DraftKings, Polymarket, Kalshi, Bovada. The default is the first one present.
- Choosing a tab changes only the data series. Zoom, isolated teams, hovered week, scroll position and resolution are kept. If the chosen source lacks a point, the line has a gap bridged by a dashed segment.
- The choice is remembered per metric in `localStorage`. If the remembered source has no data, fall back to the default without a message.
- A "compare sources" toggle on any chart, with one team selected, draws one line per source for that team.
- Each tab has an info popover: what the source is, whether it is a model, a forecast or a market, when it was last captured, and how values were normalized.

Built in M1-6 (`app/src/ui/chart/`). How the pieces fit, for M1-7 and later charts:

- `model.ts` is the pure logic and is unit tested: `sourcesWithData` (which tabs exist), `chooseSource` (remembered source or silent fallback), `segments` (solid runs and dashed bridges over gaps), plus source names and explanations in `SOURCE_INFO`.
- `useChartView` holds everything that must survive a source switch (isolated lines, span, weekly or daily, hovered day as a date, compare mode). It never holds the source. The source lives in preferences, per metric.
- `TimeSeriesChart` only draws lines and reports the hovered day. `SourceTabs` only draws tabs. `TeamMetricChart` wires them to a team metric and is the pattern to copy; the Season page currently shows two of them as the exemplar.
- "Zoom" is a span choice (Season, 8 wk, 4 wk), not a drag gesture: simpler, and it works by touch.
- Daily points are placed at their real dates; weekly points are evenly spaced.
- A weekly chart shows a source only if it has a value at a week point, so a source captured for a few days (Kalshi at the time of writing) appears under Daily first. That follows from the rule, and is worth a second look if Dan finds it confusing.
- Award charts need the same pattern over `awards[market][source].candidates`; that component is not built (M1-7).

**What the buttons under a chart say (2026-12-28, S4):** always the chosen source's newest numbers, from the daily file, with their day above them, also when the chart ends at the last finished week. A number the source no longer quotes comes last, dashed, with its own date. Equal numbers are ordered by the last day they differed. With no choice remembered, a chart opens on the first source that is not stale. The five lines in color are the first five buttons. Comparing sources colors and names all of them.

**Readable with many lines (2026-12-28, L5):** a chart with more than six lines draws only the five leaders and the favorite in color, with their names at the line ends; the rest are grey (`followed` in `chart/model.ts`, which the chips use too). Isolating works as before. Players on one chart never share a color, also teammates (`playerColors`). On a phone the span and resolution are one button that opens over the chart (`ChartControls.tsx`), and the chips are one row that scrolls; the source tabs stay in view.

### 8.3 Hub forecast model [F]

Purpose: a source that is always available, covers every metric, and gives real week-by-week history for 2020 to 2025.

- **Input:** nflverse `games` (schedule, results, neutral site flag). Nothing else, so it cannot break on a provider.
- **Ratings:** Elo with a margin-of-victory multiplier and home-field term, ratings carried between seasons with regression to the mean. Tune K, home advantage and regression on 2010 to 2019, evaluate on 2020 to 2025 by Brier score and log loss on game outcomes, and record the numbers in `docs/MODEL.md`. Target: Brier no worse than 0.01 above the closing-spread implied probabilities in nflverse `games` (state the actual result either way).
- **Simulation:** Monte Carlo over all remaining games (20,000 seasons, seeded and reproducible), ratings updated within each simulated season, then the playoff bracket simulated with reseeding and home field.
- **Tiebreakers:** implement the NFL division and wild-card procedures in order through head-to-head, division record, common games, conference record, strength of victory and strength of schedule; break anything deeper randomly. This is the hard part. Test against the real final seeds of 2020 to 2025 (all six seasons must reproduce exactly when fed final results).
- **Output per team:** `playoffs`, `division`, `seed1`, `conference`, `superBowl`, `wins` (mean) and the win distribution; per upcoming game: home win probability (used on the Live slate before kickoff).
- **Backfill:** walk forward through 2020 to 2025 producing one forecast per week using only games played before that point. Label it in the UI as "computed afterwards from results known at the time". Also backfill 2026 weeks 1 to present, then run daily. Built in M1-2 as one point after every game day (the forecast only changes when a game is played, so the latest point is exactly the forecast for any later date); the weekly view uses the points flagged `weekComplete`. `docs/DATA-CONTRACT.md` section 6.
- Runs in the pipeline in well under a minute. Pure functions, no I/O inside the model.

### 8.4 Carrying over 2026 history [O]

One-off script `pipeline/import-v3.ts` converts the ten real weekly snapshots in `nfl-season-tracker-v3/public/data/seasons/2026.json` (2026-09-08 to 2026-11-10; ESPN FPI, DraftKings, Bovada, Polymarket, awards) into daily snapshot files on their capture dates. ESPN team ids map to canonical abbreviations; percentages become fractions; the unavailable Bovada weeks stay `error`. The September baseline's retrospectively attached award odds keep a `provenance` note. The mocked 2025 season is not imported. Commit the output, then delete the script's dependency on v3. Done in M1-3 with one change: v3's September 8 baseline also holds Bovada and Polymarket quotes that v3's own notes date to September 11, after the first week-1 games, so they went into a 2026-09-11 file instead of being presented as preseason (eleven files in all). The script now needs `--file` and has no other tie to v3. Details in `docs/DATA-CONTRACT.md` 2.1.

## 9. Live area

### 9.1 Pages

- **Slate:** every game this week grouped by status (live, upcoming, final), with score, clock, possession, situation, win probability bar and hub-model pregame odds. Favorite team pinned first. Tap to open a game.
- **Game:** header (score, clock, down and distance, field position strip), win probability chart with the biggest swings marked, play feed where each play shows EPA and win probability change, drive chart, team comparison (EPA per play, success rate, pass and rush splits, third down, explosive plays), player box score with EPA per dropback or carry or target, and a "what mattered" list of the highest-leverage plays.
- **Teach without dumbing down:** every advanced stat has a tap-through explainer: what it is, how it is calculated, what a good number looks like, with this game's own plays as the example.
- **Post-game:** the same page for any finished game since 2020, found by season and week on the slate. For games with nflverse play-by-play, official EPA and WP replace the live estimates and a small label says which is shown (M2-8, below).

Built in M2-5 to M2-7 (2026-12-14, Opus), in `app/src/features/live/`:

- **Everything comes from the delayed view.** `analysis.ts` derives every number the game page shows (per-play estimated EPA and win probability change, team comparison, drives, biggest swings, player EPA) from `useDelayed().game` alone, so nothing can be ahead of the viewer. The tab title is built from the same view (`useDocumentTitle`). `e2e/live-pages.spec.ts` checks at 360 and 1280 px that no play newer than the delay appears anywhere on either page, nor in the title.
- **Slate** (`Slate.tsx`, `slate.ts`): favorite's game first under "Your team", then Live, Upcoming, Final (latest first). A tile has score, clock, possession dot, ESPN's situation line, red zone, ESPN's win probability bar while live and the hub model's pregame odds (`current.games` in `data/model/{season}.json`, matched on the two teams and a date within two days; absent once the model has counted the game, so a game final before the model's last run has none).
- **Game page** (`Game.tsx`, `WpChart.tsx`, `GameTables.tsx`): header with the delay control ("Delayed 38 s", Delayed/Live, "Adjust" for the nudges and Sync to my TV), score, field strip from the offense's side, last play; win probability over game time with the five biggest swings numbered and listed as "What mattered"; play feed (All, Big, Scoring) with estimated EPA and win probability change; team comparison; drives; box score with EPA per dropback, carry and target. Definitions: success is EPA above zero; explosive is a pass of 20 or more yards or a run of 10 or more; a third down converts when the offense gains the first down or a touchdown on it; a first down by a foul after a play that fell short does not count, as in a box score (whose own number is used when the viewer has it).
- **Player EPA** is credited from ESPN's play text ("B.Purdy pass short right to G.Kittle"), matching the box score's names shortened the same way; on the fixture game every SF dropback goes to Purdy and Kittle's credited targets equal ESPN's own count. A name ESPN abbreviates differently is simply not credited.
- **Explainers (M2-7):** `explainers.ts` has every advanced stat on the pages (EPA, EPA per play, success rate, win probability, WPA, explosive plays, EPA per dropback and per carry, player EPA, why "estimated"), each with what it is, how it is worked out, what is good, and an example from this game's visible plays. `Explain.tsx` draws the stat's name as a button that opens it.
- A drive is over for the viewer once he has seen it score, and nobody has the ball until the kickoff. When a game ends while it is open, the page keeps the estimate on screen until the official file has answered, so nobody loses his place (`watched` in `Game.tsx`).
- The view's `situation` skips timeouts and period markers (`timeshift.ts`), whose states are junk; the replay's scoreboard now carries ESPN's situation line so the slate's live tile can be tested.
- **Quality pass (2026-12-14):** three `ui-qa` agents at 1440, 1024 and 375 px in both themes. Fixed: team colors are no longer used for small text (they failed 4.5:1 in light; chips, bars and chart fills keep them), light `--ok` and `--warn` darkened for badge contrast, touch-size Segmented controls, pills and explainer hit areas on touch screens, swing markers moved apart, halftime and end-of-quarter wording with no field strip, no pregame bar on a final tile, a giveaway ESPN does not flag (a fumble lost on a lateral) counted as a turnover, explainer wording, a scroll cue on the box score. Left for Dan's look review: one 3:1 team chip color in light (decorative), the delay shown in seconds rather than minutes, the amount of text above the first game on a phone.
- **Agreeing with the box score (2026-12-28, B1 to B5 of `docs/cruise-queue.md`):** ESPN's `isTurnover` is also set on blocked kicks and `statYardage` holds penalty yards, so turnovers and gains are read from the play's own description (`app/src/features/live/ruling.ts`). Total plays and yards come from the box score when the viewer has one, else from the plays. On 184 real games the turnovers equal the box score for every team; yards from the plays alone are exact for two teams in three and on average 1.5 yards off. A game ESPN calls "Canceled" or "Postponed" keeps that word, has no score, and stands under "Not played" on the slate.
- **A finished game reads as finished (2026-12-28, L1 and L2):** when a game is final for the viewer, the header has no win probability bar, and the chart's card becomes "How it was won": the result and how it came about in a few counted sentences (`story.ts`), the three plays that moved it most, and the line running on to 100%, 0% or, for a tie, level. The last snap's own number is set to the result, because nflverse gives a touchdown the value from before its try. The hub's pregame number stays as history; for a game already played it is worked out from that morning's ratings (`hubHomeWin`). Drives are read from passes, runs, kneels and penalties only: ESPN often gives a punt's spot from the wrong goal line. Since 2024 their yards equal ESPN's own line for 97% of drives; the rest are nearly all lost fumbles, which ESPN measures to where the ball was recovered.
- **Drives on one field, and two colors a game (2026-12-28, L3 and L4):** the drive list is one real field (`DriveField.tsx`), away going right and home left, so a punt and the next drive line up; the scale is `along` in `ui/field/geometry.ts`, shared with the Players field. Everything about a game is drawn inside `Matchup`, which gives its two teams one pair of colors (`matchupColors` in `ui/theme.ts`): the home team keeps its own, the away team takes its second color or a shade when the two are closer than `MIN_APART` in `shared/colors.ts`, for normal sight or simulated color blindness.

**Built in M2-8 (2026-12-14, Opus), following the hand-off the M2-5 session left:**

- **Pipeline:** `pipeline/live-model/official.ts` (`npm run official-epa`) runs in the daily `nflverse` job after the EP table and writes `data/live/official/{season}/{espnEventId}.json` for every finished game since 2020 (about 8 KB a game, `docs/DATA-CONTRACT.md` 9), keyed by the `espn` column of nflverse `games`. A season is rebuilt only when nflverse rebuilt its play-by-play (a per-season `index.json` records which copy), so after the first run only the current season is read. Both steps are the `live-model` stage. Two changes from the hand-off: `ydstogo` and `success` are left out (matching does not need the first; success is EPA above zero, as live), and kickoffs are kept, listed under the kicking team as ESPN lists them, for their win probability only, so a kickoff return's swing lands on the kickoff and not on the next snap.
- **Matching:** `matchOfficial` in `shared/official.ts`: the best-scoring in-order pairing on quarter, clock and offense, with down and spot as tie-breakers. Clocks may differ by up to 30 s, because ESPN stamps some plays with the clock after them (a field goal 4 s, a 74-yard touchdown 17 s later than nflverse's snap). On the four real ESPN games in the fixtures every nflverse row is paired.
- **App:** for a game that is final for the viewer, `useOfficial` loads the file (it is not even requested before, so it cannot spoil anything), and `analyze(view, table, official)` takes nflverse's EPA on every matched play and, when at least 90% of the plays that can be paired were, nflverse's win probability for every play (plays without a row then have none, rather than a mix of two models). The badge reads "EPA official (nflverse)", the win probability label "Win probability (nflverse)", and the explainer says how many passes and runs got official EPA. Player EPA is credited to the passer, rusher and receiver nflverse names (`sameName`, which also finds "Mi.Wilson" for Michael Wilson, whom ESPN's text could not credit), with the play text as fallback.
- **Finding past games:** a Season and Week choice on the slate (2020 on, regular weeks and the four playoff rounds) asks ESPN's scoreboard for `?dates={season}&seasontype={2|3}&week={n}` (checked live) through `LiveSource`; the choice is in the address (`#/live?season=2025&week=1`, `week=wc|div|conf|sb`), so a game page and "All games" keep it. The feed refuses an answer for another week.
- **Tests:** `shared/official.test.ts`, `pipeline/live-model/official.test.ts`, the official cases in `analysis.test.ts` (on the 2025 ARI at NO fixture: every pass and run official, team totals equal nflverse's sums) and `e2e/live-official.spec.ts` at 360 and 1280 px: the week choice finds the game, the page shows the official values (a play's EPA is the file's) with the label, a replay asks for the file only once final, and a final game without a file keeps "estimated".

### 9.2 Live data client [F]

- Endpoints: `site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard` and `.../summary?event={id}` (drives with plays, each with `wallclock`, start and end down, distance and yard line; `winprobability` by play id; box score).
- Polling: scoreboard every 15 s while any game is live, every 5 min otherwise; the open game's summary every 10 s. Pause when the tab is hidden, back off on errors, resume immediately on focus.
- Every response is zod-validated. A bad response is dropped and the last good one stays on screen.
- All requests go through `fetchJson(baseUrl, path)` so a proxy can be introduced later by configuration.

Built in M2-1 (`app/src/lib/espn/`) with three refinements: with no game live the scoreboard is asked again at the next kickoff or after 5 min, whichever is sooner; a finished game's summary is fetched once and not polled; and validation has two levels, a strict frame (drop the response) and lenient list items (drop the item, count it).

### 9.3 Spoiler delay [F]

One mechanism for everything on screen, so nothing can leak. **Decided 2026-11-16, replacing the original time-shift buffer of whole payloads: cut the newest data by `wallclock`, and buffer only the two things that cannot be cut.**

- **The cut.** One pure function, `viewAt(game, cutoff)` with `cutoff = now - delay`, turns the newest game into what the viewer may see: the plays released by then, the score, clock and situation of the last of them, win probability for those plays only, a drive's result only once that drive is over for the viewer, and "final" only when every play is visible. Pages are given views and nothing else; the newest `LiveGame` never reaches a component. That is the one mechanism.
- **Why not buffer payloads.** (1) Every ESPN play carries the score after it and a `wallclock` (checked on a real game), so everything except the box score can be derived for any past moment. (2) Calibration is defined on `wallclock` (`delay = now - play.wallclock`). A buffer keyed by fetch time would add ESPN's own feed lag on top of the calibrated delay and run late. (3) Cold start, a reload mid-game, replay and post-game all become the same code path as the steady state, instead of a second mechanism that must agree with the first. (4) A play ESPN later corrects is shown corrected.
- **What cannot be cut:** the box score (running totals with no times) and the other games on the slate (the scoreboard has no plays). For these two only, the feed keeps a short history of copies stamped with fetch time, and the view shows the newest copy fetched at or before the cutoff. Until one exists it shows "syncing, 40 s" in their place. Shown at once, because they cannot be ahead: anything when the delay is off; the box score of a game that is final for the viewer; a slate game that has not started or kicked off more than 6 hours before the cutoff.
- **Delay off ("live")** means no cutoff at all, not `cutoff = now`, so a device clock that runs slow cannot hide plays.
- **Calibration:** "Sync to my TV" shows the last few plays; Dan taps the one that just happened on screen, and the delay becomes `now - thatPlay.wallclock`. Fine-tune with plus and minus 5 s buttons. Stored in `localStorage`, shown permanently in the header ("delayed 38 s"), with a one-tap "live" switch. The calibration list necessarily shows undelayed plays; it says so.
- The delay also applies to the document title, notifications and any cached values: build them from a view.
- Costs accepted: the box score trails the plays by ESPN's feed lag plus up to one poll; the clock shown is the last play's, not a ticking one.
- Built in M2-2. For M2-5 and M2-6: a page calls `useDelayed()` and draws its `game` (a `GameView`) and `slate` (a `SlateView`); `useFeedState()` is only for the retry notice and for calibration. A `GameView` has `status`, `score`, `period`, `clock`, `situation`, the visible `plays` (each with `homeWp`), `drives` (with `over`) and `box` (`ok`, `none`, or `syncing` with seconds). Anything new that ESPN sends without a time inside it (leaders, scoring summary) must go through a stamped history like the box score, or be derived from the visible plays.
- **Times and scores ESPN gets wrong (2026-12-28, QA of M2):** one play stamped a day late froze a game for anyone with a delay. `believableTimes` (`game.ts`) keeps the longest run of times that never goes back and treats the others as missing. `settledScores` does the same for scores: rows between plays (timeouts, two-minute warnings) can say 0 to 0. Both are used by the replay too.
- **The try after a touchdown is held back** (`beforeTry` in `timeshift.ts`). ESPN adds it to the touchdown's own row under the touchdown's time, so a delayed viewer read it before the kick. With a delay on, the touchdown shows 6 points, no try and no win probability until the next play, or for 90 s (`TRY_MS`). A review has the same problem and is not solved: the row does not say when it came.
- Known limit, to state in the UI: if ESPN's feed is itself behind the broadcast, the app cannot be ahead of it; the delay can only hold data back. The device clock matters too, since it is compared with ESPN's `wallclock`; calibration absorbs a wrong clock.

### 9.4 Live EPA estimator [F]

- **EP table:** built in the pipeline from nflverse play-by-play 2016 to last season, using its `ep` column: smoothed mean expected points by down, distance bucket, yards to end zone, and a late-half flag. Published as a small JSON (`data/live/ep-table.json`).
- **In the browser:** EPA for a play is EP after minus EP before from the offense's point of view, with the standard special cases: touchdowns, field goals and safeties use what nflverse counts them as (the points minus the other team's expected points after the kickoff that follows, measured into the table; see "Finished" below); a change of possession uses the negative of the opponent's EP; end of half is zero; penalties and kneels are handled explicitly; kickoffs and extra points are excluded from offensive EPA.
- **Validation before shipping:** run the estimator over every 2025 game using ESPN-shaped play states and compare with official nflverse `epa`. Report per-play correlation and mean absolute error and per-team game totals in `docs/LIVE-MODEL.md`. Targets: correlation at least 0.95, team game totals within 2.0 EPA for 80% of games (90% until Dan relaxed it on 2026-12-07). If the table cannot reach that, say so and move to a small regression before shipping.
- Win probability uses ESPN's live values (no model of our own); WPA is the difference between consecutive plays.
- All live estimates are labeled "estimated" and replaced by official numbers once nflverse has the game (usually the next morning).

**M2-3 hand-off (2026-11-17, Fable stopped at its usage limit).**

Done and tested:

- `shared/ep.ts`: the table's schema (`epTableSchema`), its indexing `ep[late][down - 1][distance bucket][yards to end zone - 1]` (late is 120 s or less left in the half; distance buckets 1-2, 3-6, 7-10, 11+) and the lookup `expectedPoints`.
- `shared/epa.ts`: `estimateEpa(plays, home, table)` with every special case in the list above (the rules are at the top of the file), `classify` (pass, rush, kick, penalty, kneel, none), and `teamEpa` for team totals and pass and rush splits. A `LivePlay` fits its input as it is, and it gives the same numbers on a delayed view's plays. `shared/epa.test.ts` covers each case with a made-up table and runs the fixture game.
- Checked on the fixture: ESPN's `end` state is from the point of view of `end.team`, so a change of possession is simply `end.team` differing from `start.team`. Timeout and period-marker plays carry junk states and are never read.

For Opus to finish, in this order:

1. **Table builder**, `pipeline/live-model/build.ts` with `npm run ep-table`, run in the daily `nflverse` job after the download. Read `pbp` for 2016 to last season with `loadDataset` (`pipeline/nflverse/stage.ts`; add `ep`, `epa`, `down`, `ydstogo`, `yardline_100`, `half_seconds_remaining`, `play_type`, `posteam`, `game_id` to the columns that dataset requires if they are missing). Keep rows with a finite `ep`, `down` 1 to 4, `yardline_100` 1 to 99 and `ydstogo` at least 1. Average `ep` per cell, then smooth: along yards with a count-weighted window of plus and minus 3 yards; a cell with under 30 plays in its window takes the same cell of the other `late` value, then the nearest distance bucket. Every one of the 3,168 cells must be filled and the result must pass `epTableSchema`. Write `data/live/ep-table.json` to the derived data like the other stage outputs, add a `live-model` entry to the stages in `status.json`, and document the file in `docs/DATA-CONTRACT.md`. Unit-test the averaging and smoothing on a small made-up set of rows. Sanity checks to assert on the real table: first and 10 at the opponent's 1 is over 5.5, at one's own 1 is negative, first down beats fourth down at the same spot.
2. **Validation**, `pipeline/live-model/validate.ts` with `npm run ep-validate`, writing `docs/LIVE-MODEL.md`. For every 2025 game, turn nflverse rows into `EpaPlay`s: `start` from the row (`posteam`, `down`, `ydstogo`, `yardline_100`), `end` from the next row of the same game (its `posteam` and state), scores from `total_home_score` and `total_away_score`, `type` and `text` from `play_type` and `desc` mapped to ESPN's words (`classify` reads them). nflverse has the extra point as its own row and ESPN folds it into the touchdown play: drop those rows and carry their point into the touchdown, as ESPN does. Run `estimateEpa`, compare with `epa` on pass and rush plays, and report per-play correlation, mean absolute error, and the share of team-games whose total is within 2.0 EPA. Targets: correlation at least 0.95, 90% of team totals within 2.0. Report the numbers whether or not they are met; if they are not, say which play types miss most (expect the late-half flag and long field goals) and stop for Dan rather than tuning.
3. **One check on real ESPN shapes:** run `estimateEpa` with the real table over two or three finished 2025 games fetched with `npm run live-fixture`, and compare team totals with nflverse's for the same games. The nflverse-derived states in step 2 are cleaner than ESPN's; this is the only test of the estimator on what the browser actually receives. Put the result in `docs/LIVE-MODEL.md`.
4. Then the app side belongs to M2-6: load `data/live/ep-table.json` with `loadData` and `epTableSchema`, and label every number "estimated".

**Steps 1 to 3 done (2026-12-05, Opus). The team-total target was missed; Dan decided on 2026-12-07 (below).**

- **Table:** `pipeline/live-model/build.ts` (`npm run ep-table`, tests in `build.test.ts`) builds it as step 1 says. It runs in the daily `nflverse` job as its own step and is reported as the `live-model` stage (`health.ts` reads job outputs named `stage-<id>` as stages; the step never fails the job). 407,152 plays from 2016 to 2025, about 20 KB, live at `data/live/ep-table.json`; `docs/DATA-CONTRACT.md` 8. One check changed: "1st and 10 at the opponent's 1 over 5.5" cannot hold, since that state does not occur and nflverse's own mean `ep` for 1st and goal at the 1 is 5.44. The check is now 1st and goal at the 1 over 5.0.
- **Validation:** `pipeline/live-model/validate.ts` (`npm run ep-validate`, tests in `validate.test.ts`) writes `docs/LIVE-MODEL.md`. It checks 2025 with a table built from 2016 to 2024, so the check is out of sample. Per-play correlation is **0.979** (target 0.95, met) and mean absolute error 0.152. Team-games within 2.0 EPA: **42.3%** (target 90%, missed), mean absolute difference 2.75.
- **Why it misses:** nflverse values an offensive touchdown at about 6.04 (5.81 in 2025), not 7: its EPA subtracts the other team's expected points after the kickoff that follows. `shared/epa.ts` assumes 7 ("as nflfastR"), so every touchdown is about 1.0 too high and team totals run 2 to 4 high. Field goals are the same (about 1.9 rather than 3), though kicks are not in offensive totals. With touchdowns at 6.04 the report shows 81.1% within 2.0 (correlation 0.986), still under 90%. What remains is spread over passes and rushes, worst on fourth downs and in the last two minutes of a half; the late flag is not the main problem.
- **ESPN check:** three 2025 games recorded with `npm run live-fixture` (GB at DAL with overtime, ARI at NO, BUF at NE; fixtures in `app/src/lib/espn/fixtures/`). On all six team totals, the estimate from ESPN's own plays equals the estimate from nflverse rows, so the validation's conversion is faithful and the gap is the estimator's. 1 of 6 is within 2.0 as built, 4 of 6 with touchdowns at 6.04. Found on the way: ESPN sends a defensive conversion on a try as its own play ("Defensive PAT Conversion", no type), which `classify` correctly ignores.
- **Not changed:** the estimator. Dan's call between (a) valuing touchdowns (and field goals) as nflverse does, which reaches about 81%, then deciding whether that is close enough for a number labeled "estimated" and replaced the next morning; (b) the plan's fallback, a small regression; (c) relaxing the team-total target. Whichever he picks, rerun `npm run ep-validate`.

**Finished (2026-12-07, Opus), on Dan's decision of 2026-12-07: "Fix TDs, relax target".**

- **Decision:** option (a), and the team-total target relaxed from 90% to 80% of team-games within 2.0 EPA; per-play correlation stays at 0.95. Why: the number is labeled "estimated" and replaced by official EPA the next morning, and valuing touchdowns as nflverse does took the typical team-game miss from 2.75 to about 1.2.
- **Score values in the table:** `epTableSchema` has an optional `scores` field (`DATA-CONTRACT.md` 8): touchdown and field goal, each early and late in the half, and safety. `build.ts` measures them as the median of `ep + epa` over the **last season** in the table (not an average over seasons: the values sat still for years, 6.04 for a touchdown through 2023, then stepped to 5.84 in 2024 and 5.80 in 2025 with the kickoff rules, and an average would lag a change for years). Split by the table's own late flag because nflverse's value runs about 0.35 higher in the last two minutes of a half (the other team has less time to answer). The safety was measured as well: about -3.5 every season, not -2, so it is taken the same way. `estimateEpa` reads them with `scoreValues`; a defensive touchdown is the touchdown value with the sign turned. A table without `scores` (from before this change) falls back to plain points.
- **Result** (2025, table and score values from 2016 to 2024, so out of sample): per-play correlation **0.988**, team-games within 2.0 EPA **84.7%** (483 of 570), team-game mean absolute difference 1.17. Both targets met. On the three real ESPN games, 5 of 6 team totals are within 2.0 (1 of 6 before).
- **Harness fix on the way:** nflverse lists a few timeout rows out of order with an older score, which made a score appear on the next ordinary play; the validation's conversion now never lets a score go down (ESPN's never does). This touched 3 plays and only the validation.
- During a season the published table's score values are from the season before, so a mid-season kickoff rule change would show in the estimate only after the season ends.

### 9.5 Replay harness [F, small]

`?replay={eventId}&speed=20` feeds a finished game's summary through the same client as if it were live, releasing plays by `wallclock`. It is how Live is developed and tested when no game is on, and the Playwright smoke test uses it with a committed fixture game.

Built in M2-4:

- `app/src/lib/espn/replay.ts` is a `LiveSource` like the ESPN one, so the feed, the polling and the pages cannot tell the difference. Its clock starts a minute before the first play and runs `speed` times real time (polling speeds up with it); each request answers with the game as it stood at that moment, in ESPN's own shape.
- Addresses: `#/live?replay=401873063&speed=20` (a slate of that one game) and `#/live/game/401873063?replay=401873063&speed=20`. `&from=1800` starts that many seconds after the first play. The game is fetched from ESPN once; links inside Live keep the replay settings.
- The fixture game is `app/src/lib/espn/fixtures/summary-401873063.json` (SF 46 at DAL 40, 2026-11-15, 203 plays). `replay.test.ts` checks every moment of it; `e2e/live-replay.spec.ts` runs it in the browser with the fixture answered in place of ESPN.
- Limit: a final summary only has the final box score, so a replay has no box score until the game is over. `scripts/record-live.ts {eventId}` records a real game poll by poll (to `tmp/live-recordings/`, not committed) and reports what the live shape looked like; replaying such a recording is not built.
- The Live pages (`app/src/features/live/`) are a bare first version that proves the path: a list of the week's games and a game page with score and plays. They draw the newest data with no delay and say so on screen.

## 10. Players area (the NFL Visualized rebuild)

### 10.1 Data [O, pipeline]

From nflverse, per season 2020 onward, regular season and playoffs separately:

- `pbp`: EPA per play, success rate, CPOE, air yards, YAC, `pass_location` (left, middle, right), `run_location` and `run_gap`, down and distance, pressure and scramble flags.
- `stats_player`: weekly box stats. `nextgen_stats`: time to throw, aggressiveness, separation, cushion, rush yards over expected. `pfr_advstats`: drops, pressures, broken tackles. `ftn_charting`: play action, screens, catchable balls (2022 onward). `snap_counts`, `players`, `rosters`.

Output, sized for lazy loading:

- `data/players/index.json`: id, name, position, team by season, headshot URL.
- `data/players/{season}/leaders.json`: one row per qualified player with every metric (thresholds: QBs 100 dropbacks, RBs 60 carries, WR/TE 30 targets, scaled early in the season).
- `data/players/{season}/players/{id}.json`: weekly lines, season metrics with league percentiles, and zone tables.
- `data/players/{season}/teams/{team}.json`: the team's players and team-level zone tables.
- Zone tables: passing and receiving use depth (behind the line, 0 to 9, 10 to 19, 20 plus air yards) by left, middle, right, each cell with attempts or targets, completion rate, yards, EPA per play, touchdowns, interceptions, and the league average for the cell. Rushing uses seven gaps (left end, left tackle, left guard, middle, right guard, right tackle, right end) with carries, yards per carry, EPA per carry, success rate.

Missing inputs degrade per metric: if Next Gen Stats is unavailable, those columns are absent and the UI hides them.

**Built in M3-1 (2026-12-20, Opus).** `pipeline/players/build.ts` (pure, tested in `build.test.ts`) and `stage.ts` (`npm run players`), a step in the daily `nflverse` job reported as the `players` stage; files and rules in `docs/DATA-CONTRACT.md` 10, schemas and the metric catalog in `shared/players.ts`. What M3-2 to M3-5 need to know, and how a cloud session gets the data, is in `docs/PLAYERS-DATA.md`. Changes from the list above:

- **One catalog of 93 metrics** (`METRICS` in `shared/players.ts`): id, labels, unit, decimals, which way is better, source, and a one-sentence description, so tables, axes, percentile bars and explainers all read from one place.
- **Counting stats from `stats_player`, not play-by-play,** so yards, TDs and games equal the official box score (and ESPN). Efficiency, shares and zones come from play-by-play with rbsdm-style definitions (dropbacks include sacks and scrambles, credited with `qb_epa`; designed runs exclude scrambles and kneels; two-point tries and penalty no-plays are never counted).
- **Optional inputs live outside the nflverse stage.** NGS, PFR, FTN and snap counts are `PLAYER_DATASETS` in `pipeline/nflverse/datasets.ts`, loaded with the same cache by the players stage only, so a failure there cannot stop leaders, the EP table or the model. `rosters` were not needed (`stats_player` and `players.parquet` give position, team and headshot).
- **`leaders.json` lists every player** with a `qualified` flag, the bar applied and per-position averages, so the leaders view can offer a threshold toggle and crosshairs. Playoff bars are scaled by playoff rounds over regular-season weeks.
- **`league.json`** holds the league zone tables on their own (each cell also carries its league value, as planned).
- **A game counts as played** with a box score row or an offensive snap (ESPN counts a one-snap game; found in the spot checks).
- **Not built:** routes run, YPRR and anything else that needs participation data (no 2026 file, plan 4); defense and special teams (out of scope).

### 10.2 Views

- **Leaders:** position tabs, a sortable table, and a scatter plot with selectable axes (for example EPA per play against CPOE) with league-average crosshairs.
- **Team:** a franchise's QBs, RBs and receivers side by side, target and carry share, and the team's field charts.
- **Player:** headline metrics with percentile bars, week-by-week trend, field charts, and compare with one other player.

**The player page is built (P4 and P5, `app/src/features/players/`, `#/players/{id}`).** What P6 to P9 need to know:

- **Everything chosen is in the address:** `season`, `type=post`, `plays` (throws, targets, runs), `view`, and the filters `down`, `near`, `from`, `to` (`filters.ts`, tested). The last view is also kept in `prefs.ts`: `fieldView`, and `fieldViewCompare` for comparing.
- **Throws have the three views** through `PassField` (`ui/field/PassField.tsx`); targets and runs are always seen from the side.
- **Filtering never changes a field's scale,** and turns the league comparison off, because league numbers cover every play.
- **Shared pieces:** `useData(path, schema)` loads one file, `formatMetric` (`lib/metrics.ts`) writes any metric, `Term` (`ui/Term.tsx`) is a word that explains itself, `headline.ts` says which numbers a position leads with.
- **Second half (P5):** the play list (`PlayList.tsx`, order in `list=best|worst`), "Play the season" (`season.ts`; the week it rests on is `to` in the address), week by week (`Trend.tsx`, `trend={metric}`; the dashed line is the average a game for totals and the season's rate for rates) and comparing with one other player (`vs={id}`, same season). A field, a list and a second field follow one choice when they are given the same `state` (`usePlayState`, `ui/field/parts.tsx`).
- **Comparing:** both sides get the same `extent` and `peak`, worked out from every play of both. Quarterbacks are offered only quarterbacks, everyone else only each other. Only numbers both have are shown. The first player is solid (`--side-a`), the second open (`--side-b`), never color alone.
- **`PlayerSearch`** (`PlayerSearch.tsx`, matching in `search.ts`) finds a player by name.

**The team page is built (P6, `TeamPage.tsx`, `#/players/team/{id}`).** Quarterbacks (with the weeks each one threw), runners and receivers side by side, and the player page's field card (`FieldCard`, with `team`) on the team's play list, where one man is picked out with `who={id}`.

- **Shares here are not the files' `targetShare` and `carryShare`.** Those count only the games a man played, so a team's add up to about 120%. `team.ts` works out each man's share of the whole season's targets or called runs from the play list, which adds up to 100%, and the page says so.
- **Someone with no player file** (a cornerback who catches passes: 45 targets for Jacksonville in 2025) is in the list all the same, with numbers from the plays and no link.

**The leaders table is built (P7, `LeadersPage.tsx`, `#/players`).** Position tabs, any column sorts (best first, pressed again the other way), Qualified or All, sets of columns, and each man's plays from `strips.json` beside his name.

- **The address:** `pos`, `cols` (`main` left out, or a metric group), `sort`, `dir` (only when not best first), `who=all`, with `season` and `type=post` as on the other pages. `leaders.ts` reads and writes it, and orders the rows (tested).
- **Averages are worked out from the rows (`averageOf`), not read from `leaders.json`,** whose averages are rounded like the metric itself (15.3 touchdowns is stored as 15). The scatter's crosshairs (P8) should use the same function.
- **The table scrolls in its own box,** so names, heads and the average stay in sight. A column nobody at the position has a number for is not there.

**The leaders plot is built (P8, `Scatter.tsx`, `#/players?show=plot`).** A dot for each qualified player at two chosen numbers (`x` and `y` in the address, left out when they are the position's usual two, `DEFAULT_AXES` in `scatter.ts`), dashed lines at `averageOf`, and names on those farthest from the average. `placeNames` puts a name only where it covers no dot, name or line label, so fewer names show on a phone. One color for every dot, with a ring for the favorite team: 32 team colors can't be told apart. A dot, or the stepper, reads one player and links to his page.

**Getting around (P9).** `Around` is the row on top of every Players page: back to the leaders, find a player, go to a team. `usePlayerLinks(season)` (`links.ts`) turns a name anywhere in the app into a link: by nflverse id (Season's stat leaders), by ESPN id (a game's box score) or, for award candidates, by name, and then only when exactly one player of that season and team fits. A name without a page stays plain text. Pages change their choices through `useAddress` (`lib/useAddress.ts`), not the router's `useSearchParams`, which loses the first of two quick changes. `ScrollMemory` (`ui/ScrollMemory.tsx`, in `Shell`) starts a new page at its top and holds the old place after going back while the page loads; the leaders table keeps its own place too.

**After the QA pass (P11, 2026-12-27, `docs/qa/2026-12-27-M3.md`).** More of a page is in the address: `against=share|epa` (the league comparison) and, on a team page, `as=receiver|passer` beside `who`, for a man who both threw and caught. A week in the address without a play of his is named in the boxes ("Week 10, no plays"). `kinds` with nothing to draw have no tab. The app stays one script: loading each area's code on its own was tried and measured, and gained nothing (within 50 ms on a throttled phone). A control that its own choice draws again elsewhere keeps the focus with `useKeptFocus`. In a table row's drawing a touchdown has a dot over its pile and an interception a tick under the line, so neither depends on color.

### 10.3 Field charts [F: the `Field` component; O: the pages around it]

**Replaced on 2026-12-21 by the owner's pick:** every throw drawn at its real depth, in three views (Broadcast, Side, Overhead). The design is in `docs/cruise-queue.md` ("The look") and `docs/design/players-mockup.html`, and the plays come from `players/{season}/plays/` and `strips.json` (`docs/DATA-CONTRACT.md` 10). The 12-box grid below was the earlier idea.

**`Field` is built (P2, `app/src/ui/field/`), on `#/styleguide`.** Give it `plays` (every throw that could be shown, from `passPlay`) and narrow them with `show`, never by passing fewer plays: a throw then keeps its place. `focus` keeps the color of one receiver's targets only. `league` takes the passing zones of `league.json`; leave it out while `show` narrows the plays, because the league numbers cover everything. `camera` belongs to the page, and `controls` holds its switch; pages use `PassField`, which has all three views and the switch. For two fields side by side, pass both the same `extent` (`passExtent`). It handles turning, tapping, stepping, result filters, the text table and reduced motion itself. Geometry is in `geometry.ts` (tested: never mirrored, depth to scale), words and zone numbers in `model.ts`, the canvas in `draw.ts`. Colors are the `--field-*` and `--play-*` tokens; `Mark` (`parts.tsx`) draws the same shapes for legends.

**The side view is built (P3, `SideView.tsx`, drawing in `strips.ts`).** `PassSideView` has a row for each third, `RunSideView` one for each of the seven gaps with the player's average and the league's (`league.json` rushing zones; leave scrambles out). To compare, give both views the same `peak` (the larger `passPeak` or `runPeak`) and throws the same `extent`: a yard is then as wide and a play as tall in both. Runs of more than 40 yards stand at the edge with their length. `SmallStrip` is the size for a table row, drawn from `strips.json`; give every row of a table the largest `smallPeak`. `Field` itself draws throws only; runs are always seen from the side.

One reusable SVG `Field` component draws a football field section with yard lines and shades zones by a chosen metric relative to league average, on a diverging scale, with the count in each cell and a tap-through to detail. Passing and receiving use the depth grid above the line of scrimmage; rushing uses gap lanes at the line. It must read clearly at 360 px wide and in both themes. This is the visual signature of the hub, so it gets real design attention.

## 11. Look and feel (starting point, reviewed with Dan at M1)

- Dark first, with a light theme; the choice persists. Dense but calm: a broadcast analytics desk, not a sportsbook.
- Neutral surfaces; team colors carry meaning (lines, accents, the favorite team), always through the readable-color mapping.
- System font stack with tabular numerals for every number.
- Navigation: Live, Season, Players. A bottom tab bar on phones, a top bar on wider screens. Favorite team picker in the header.
- Layouts designed at 360, 768 and 1280 px. Charts are touch first: tap for tooltip, no hover-only information.
- A small "More projects" link back to the portfolio.

Built in M1-5. What later tasks need to know:

- **Tokens:** `app/src/ui/tokens.css` holds every color, size and space as a CSS variable, for both themes. Use the variables; do not write a hex color or a pixel size in a page.
- **Building blocks:** `app/src/ui/primitives.tsx` has `PageHeader`, `Card`, `Grid`, `Badge`, `Notice` and `Segmented`. Pages are composed from these inside `Shell` (`app/src/ui/Shell.tsx`), which draws the header, the navigation (bottom tab bar under 720 px, top bar from 720 px) and the footer.
- **Preferences:** `app/src/lib/prefs.ts` is the only code that touches `localStorage` (theme, favorite team, source per metric, live delay). Corrupt or missing values fall back field by field.
- **Team colors:** always `teamColor(id, theme)` or `useTeamColors()` from `app/src/ui/theme.ts`, never `team.color`. A dark color is lightened with its hue kept; eight teams are drawn in another of their colors so no two division rivals look alike (tested). `--team` is the favorite team's color, used for small accents.
- **Routes:** each area owns `/live/*`, `/season/*` and `/players/*` in `app/src/App.tsx`; the three area pages are placeholders. `#/styleguide` shows every token, block and team color.

## 12. Deprecation plan

| Repo | Today (2026-11-12) | When | Final state |
|---|---|---|---|
| `nfl-season-tracker` (v1) | Capture workflow disabled | After M4 | Unpublish Pages, archive repo |
| `nfl-season-tracker-v2` | Capture workflow disabled | After M4 | Unpublish Pages, archive repo |
| `nfl-dashboard` | Fetch workflow disabled | After M4 | Unpublish Pages, archive repo |
| `NFL-NERD` | Fetch workflow disabled (was failing since Jan 1) | After M4 | Archive repo |
| `nfl-season-tracker-v3` | **Still capturing weekly** so 2026 history has no gap | At the M1 checkpoint, once Dan accepts the hub's season view and the import is verified | Disable capture, replace the site with a one-line pointer to the hub, archive repo, replace its portfolio card with the hub's |
| `fantasy-dashboard-v1` (Sunday HQ) | Untouched | Not part of this project | Future separate rebuild |
| `fantasy-football-command-center-v1` | Untouched | With a general cleanup of Dan's repos | Archive |

Archiving and unpublishing need Dan's go-ahead at the time. The vault notes for NFL Season Tracker, NFL Live Companion and NFL Visualized should be marked as superseded by NFL Hub; agents may only edit the NFL Hub note, so Dan does this or grants permission.

## 13. Milestones

Each ends with a checkpoint where Dan uses the live site. Do not start a milestone before the previous checkpoint passes.

**QA gate:** before each checkpoint, a separate QA session (Opus or Sonnet, not the session that built the code) runs that milestone's sections of `docs/QA.md` and writes a report to `docs/qa/`. Blockers and majors are fixed and re-checked before Dan is asked to look. Fable does not spend usage on QA.

### M0. Foundation (no visible features)

| # | Task | Who | Done when |
|---|---|---|---|
| M0-1 ✅ | Repo scaffold: Vite app shell, pipeline folder, shared package, lint, `ci.yml` (typecheck, tests, build) | O | CI green on an empty app deployed to Pages |
| M0-2 ✅ | `shared/` schemas and `docs/DATA-CONTRACT.md`: ids, team table, snapshot, series, status | F | Schemas compile; team table round-trips all 32 teams for every provider naming |
| M0-3 ✅ | Adapter framework: HTTP helper, adapter interface, sanity checks, fixture runner, `capture.ts` with merge-not-overwrite | F | Contract tests pass; a forced failure yields a valid snapshot with an error block |
| M0-4 ✅ | Exemplar adapters: `espn-fpi` and `polymarket`, with fixtures | F | Both produce 32-team coverage live and from fixtures |
| M0-5 ✅ | `health.ts`, `status.json`, issue sync | F | Simulated outage opens an issue; recovery closes it |
| M0-6 ✅ | `daily.yml` with independent jobs, `derived` branch publish, deploy that survives failed stages | F | A run with one job forced to fail still deploys with last good data |
| M0-7 ✅ | Remaining adapters from the exemplar pattern: `draftkings`, `kalshi`, `bovada` | O | Each has a fixture and contract test and live coverage recorded in `docs/SOURCES.md` |
| M0-8 ✅ | nflverse download module with asset caching; prove `hyparquet` or fall back to csv.gz | O | `pbp`, `stats_player`, `games`, `players` load for 2025 in CI |
| M0-9 ✅ | `docs/SOURCES.md`, `docs/RUNBOOK.md`, `npm run doctor`, `CLAUDE.md` | O | A fresh session can diagnose a broken fixture using only the runbook |

M0-1 to M0-6 were finished on 2026-11-13 (✅), M0-7 to M0-9 the same day. M0 is waiting for its QA pass and checkpoint.

Checkpoint: Dan sees a bare status page listing every source green, and three days of unattended captures.

### M1. Season

| # | Task | Who | Done when |
|---|---|---|---|
| M1-1 ✅ | Hub model: ratings, simulation, tiebreakers, `docs/MODEL.md` | F | 2020 to 2025 final seeds reproduce; evaluation numbers recorded (2026-11-13: seeds reproduce; held-out Brier 0.2225 against the spread's 0.2094, so the 0.01 target in 8.3 was missed by 0.003) |
| M1-2 ✅ | Model backfill 2020 to 2026 and daily run | O | Weekly forecasts exist for every completed week (2026-11-15: a point after every game day, not only weekly, so the daily hub line is exact; 2020 to 2025 have 21 or 22 completed weeks each, 2026 has 9; full backfill about 4 minutes, a normal daily run recomputes only the current season) |
| M1-3 ✅ | Import v3 2026 snapshots | O | Ten dates present; spot-check three values per source against v3's live site (2026-11-15: eleven files, see 8.4; 15 values spot-checked against v3's data file, all match) |
| M1-4 ✅ | `compile.ts`: series, weekly, consensus | O | Unit tests for alignment, gaps and consensus (2026-11-15: `pipeline/compile.test.ts`; rules in `docs/DATA-CONTRACT.md` 3.1, including how consensus avoids mixing raw and de-vigged values) |
| M1-5 ✅ | Design system: tokens, themes, layout shell, navigation, favorite team | F | Looks right at 360, 768, 1280 in both themes (2026-11-15: built in `app/src/ui/` with preferences in `app/src/lib/prefs.ts`; everything is on one page at `#/styleguide`. Not yet reviewed by Dan. Playwright is not installed yet; M1-6 adds it) |
| M1-6 ✅ | `TimeSeriesChart` and `SourceTabs` with the state model in 8.2 | F | Switching source preserves isolation, zoom and scroll; verified by a Playwright test (2026-11-15: built in `app/src/ui/chart/`, see 8.2. `e2e/season-chart.spec.ts` checks at 360 and 1280 px that a source switch keeps isolated teams, span, resolution, the tapped day and scroll, that the choice survives a reload and silently falls back when its data goes, that the info popover and compare mode work, and that a remembered tab at the end of the row is scrolled into view. `npm run e2e`; runs in CI) |
| M1-7 ✅ | Outlook, Standings, Awards pages | O | All charts in 8.1 render for 2026 and 2022 (2026-11-16: Outlook is `#/season`, all 16 charts of 8.1 from `TeamMetricChart`, with a season selector kept in the URL (`?season=2022`; `app/src/features/season/useSeason.ts`) and a one-line Hub-Model-only note before 2026. Awards is `#/season/awards`: `app/src/ui/chart/AwardChart.tsx` (same pattern, lines keyed by player name, top 8 of the chosen source drawn); the Outlook/Awards switch only offers views the season has data for. `TeamMetricChart` and `AwardChart` draw nothing when no source has data. `e2e/outlook.spec.ts` and `e2e/awards.spec.ts` check every chart for 2026 and 2022. Known gaps: week bands are not drawn; coaches have no team, so Coach of the Year lines share one neutral color; two candidates from one team share its color. Standings is `#/season/standings` (`Standings.tsx`): each team's record and seed if the season ended today, from a `standings` block the model stage writes into `data/model/{season}.json` with its own tiebreaker code (`standingsAsOf` in `pipeline/model/stage.ts`, `MODEL_VERSION` 2, tested against the real 2022 records and seeds), plus the hub's projected wins and playoff, division, 1 seed and Super Bowl odds. Without that block (preseason) divisions are ordered by the odds and the two columns are left out) |
| M1-8 ✅ | Leaders pipeline and page | O | 2025 final leaders match nflverse totals (2026-11-16: `pipeline/leaders.ts` (`npm run leaders`, in the daily `nflverse` job) writes `data/season/{season}/leaders.json` for 2020 on: top 10 in twelve regular-season categories (yards, TDs and EPA for passing, rushing and receiving, receptions, sacks, interceptions) with running totals by week; `docs/DATA-CONTRACT.md` 7. All 120 totals for 2025 equal nflverse's own `stats_player_reg_2025.parquet`. `#/season/leaders` shows a season-race chart for a chosen stat and the twelve top-10 lists; `e2e/outlook.spec.ts` checks it for 2026 and 2022. Not done: success-rate or CPOE leaders, which need play-by-play (M3)) |
| M1-9 ✅ | Status page and stale markers | O | Matches `status.json` (2026-11-16: `app/src/features/status/` shows one row per source and stage with status, last ok, coverage, error and issue link, plus newest-data dates and a warning when snapshots are more than 2 days old (plan 14); `e2e/status.spec.ts` checks every row against the fixture. Stale markers follow 7.4: "stale since Nov 9" only past 3 days (`staleSince` in `app/src/ui/chart/model.ts`)) |

Checkpoint: Dan uses the season view for a week. If accepted: retire v3 (section 12).

### M2. Live

| # | Task | Who | Done when |
|---|---|---|---|
| M2-1 ✅ | ESPN live client and schemas | F | Survives malformed payloads in tests (2026-11-16: `app/src/lib/espn/`, described in `docs/SOURCES.md` "ESPN live games". `LiveFeed` in `feed.ts` is the client; pages use it through the views of M2-2, never directly. Tests in `espn.test.ts` on three real recorded responses, including 500 random mutations of a game. Built and checked on finished and not-yet-started games only: the in-progress shape is unverified, see SOURCES) |
| M2-2 ✅ | Spoiler delay: views cut by wallclock, box and slate history, calibration (9.3) | F | Replay test proves no element shows data newer than the delay (2026-11-16: `app/src/lib/espn/timeshift.ts` (`viewAt`, `slateAt`, `cutoffFor`, `remember`, `delayToShow`), histories kept by `LiveFeed`, a `liveDelayOn` preference, `useDelayed()` in `app/src/features/live/useLive.tsx` and `DelayBar.tsx`. Proof: `timeshift.test.ts` replays the fixture game poll by poll and checks over 3,000 views against the fixture; `e2e/live-replay.spec.ts` does the same on the page at 360 and 1280 px, with Sync to my TV, the nudges and the live switch. Not done: the delay bar is on the Live pages, not in the app header; nothing sets a document title or notification yet; never tried against a game in progress or a real TV) |
| M2-3 ✅ | EP table builder and EPA estimator, validated | F, then O | `docs/LIVE-MODEL.md` reports the numbers against the targets (2026-11-17: the estimator is done. 2026-12-05: the table builder runs daily as the `live-model` stage and the validation is written; team-games within 2.0 EPA were 42.3% because the estimator counted a touchdown as 7. 2026-12-07: on Dan's decision of 2026-12-07, scores are valued as nflverse values them, measured into the table, and the team-total target is 80% (was 90%), since the number is labeled "estimated" and replaced the next morning. Out of sample on 2025: correlation 0.988, 84.7% within 2.0. See 9.4) |
| M2-4 ✅ | Replay harness and fixture game | F | `?replay=` works locally and in Playwright (2026-11-16: see 9.5. Checked in the browser against the real ESPN API as well) |
| M2-5 ✅ | Slate page | O | Correct for a live window, checked by replay (2026-12-14: see 9.1. `e2e/live-pages.spec.ts` replays the fixture game with a 180 s delay and checks that the tile's score is one the game had by the cutoff and never a later one, with situation, win probability and the favorite pinned; plus upcoming with hub odds, and final) |
| M2-6 ✅ | Game page: header, WP chart, play feed, drives, team comparison, box score | O | Verified on a replayed game at phone and desktop widths (2026-12-14: see 9.1. Playwright at 360 and 1280 px with a 300 s delay: header, title, chart, feed, drives and swings never show a play newer than the cutoff; final game, box score with player EPA, filters, explainers. Checked by three `ui-qa` agents at 1440, 1024 and 375 px in both themes) |
| M2-7 ✅ | Stat explainers | O | Every advanced stat has one (2026-12-14: ten explainers in `explainers.ts`, each with an example from the game; `analysis.test.ts` checks that every one has all parts and, on the fixture game, an example) |
| M2-8 ✅ | Post-game mode with official nflverse EPA | O | A 2025 game shows official values and the label (2026-12-14: see 9.1. `e2e/live-official.spec.ts` finds ARI at NO, 2025 week 1, through the new season and week choice and checks the official values, the label and that the file is never asked for before the game is final for the viewer) |

Checkpoint: Dan watches a real game with it and calibrates the delay.

### M3. Players

| # | Task | Who | Done when |
|---|---|---|---|
| M3-1 ✅ | Analytics pipeline for 2020 onward | O | Spot checks against nflverse for five players per position (2026-12-20: see 10.1. `pipeline/players/`, `npm run players`, daily as the `players` stage, 2020 to 2026 in `data/players/` (about 47 MB on the derived branch). Checked against ESPN rather than nflverse alone, since the box totals come from nflverse: 192 of 192 values for 24 player-seasons match, and the play-by-play EPA equals nflverse's own once two-point tries, one aborted snap and scrambles are accounted for (`docs/qa/2026-12-20-M3-1-players.md`). Cloud sessions get the data as in `docs/PLAYERS-DATA.md`) |
| M3-2 | `Field` component | F | Passing grid and rushing lanes readable at 360 px in both themes |
| M3-3 | Leaders view with scatter | O | Sorting, thresholds, axis selection work |
| M3-4 | Player page and compare | O | Verified for a QB, RB, WR and TE |
| M3-5 | Team view | O | Verified for three teams |

Checkpoint: Dan browses players.

### M4. Finish

- Remaining deprecation steps in section 12 [O, with Dan's go-ahead].
- Portfolio card per the portfolio repo's `AGENTS.md` [O].
- README with honest data limitations [O].
- Full `docs/QA.md` pass, all sections [QA agents].
- One week of unattended running with no open issues, or with issues that were correctly raised.

## 14. Risks and open items

- **ESPN's live feed is about 45 s behind real time** (measured 2026-11-16: median 43 s, 19 to 89 s). The spoiler delay can only hold data back, so on a TV that is less than that behind (antenna, most cable) the page trails the broadcast and nothing can fix it from ESPN's summary endpoint. Streaming services are usually further behind and can be matched. Worth Dan's attention at the M2 checkpoint; a faster source would be a new decision.

- **ESPN changes or blocks browser access.** Live would break. Mitigation: validated client, degraded state, and the proxy seam. Not mitigated in advance beyond that.
- **nflverse changes file names or columns.** Mitigation: column presence checks per file and per-metric degradation; a core-tier health check.
- **GitHub schedule delays or a disabled schedule.** Mitigation: idempotent runs, two schedules a day, daily commits, and a freshness check in `status.json` that the app surfaces if snapshots are more than 2 days old.
- **Repo growth from daily snapshots.** Estimated under 40 MB per year. Revisit yearly; old seasons can move to a release asset.
- **Hub model quality.** It is a simple results-only model and will lag markets on injuries. It is labeled as a model and is one tab among several.
- **Live EPA accuracy.** Measured in M2-3 (`docs/LIVE-MODEL.md`): with scores valued as nflverse does (2026-12-07), per-play correlation 0.988 and 84.7% of team game totals within 2.0 EPA, against targets of 0.95 and 80% (relaxed from 90% by Dan). Still an estimate; the app labels it so and swaps in official EPA the next morning. A mid-season kickoff rule change would lag until the season ends.
- **Kalshi coverage** was checked in M0-7 (2026-11-13): every team metric, 1 seed and all seven awards, but no 2026 win totals. `docs/SOURCES.md` has the series list.
- **Things not verified in planning:** (`hyparquet` against nflverse files and the play-by-play column names were verified in M0-8); whether ESPN `wallclock` is close enough to broadcast time for calibration to feel right; kickoff, halftime and overtime of an ESPN game as they happen (the rest of the in-progress shape was checked on 2026-11-16, `docs/SOURCES.md`); Sunday HQ's logged-in flow (out of scope).
