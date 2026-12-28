# NFL Hub: data contract

The shapes the pipeline writes and the app reads. The zod schemas in `shared/` are the source of truth; this file explains them. Change the schema and this file in the same commit.

| File | Schema | Written by | Lives in |
|---|---|---|---|
| `data/snapshots/{season}/{date}.json` | `shared/snapshot.ts` | `pipeline/capture.ts` | `main`, committed, append-only |
| `data/season/{season}/series.json`, `weekly.json` | `shared/series.ts` | `pipeline/compile.ts` (M1-4) | `derived` branch |
| `data/status.json` | `shared/status.ts` | `pipeline/health.ts` | `derived` branch |
| `data/model/{season}.json` | `shared/model.ts` | `pipeline/model/stage.ts` (M1-2) | `derived` branch |

## 1. Identifiers (`shared/ids.ts`, `shared/teams.ts`)

- **Season:** the year the season starts. `seasonForDate` puts January and February in the previous year's season; the league year turns over on March 1.
- **Dates:** `YYYY-MM-DD` in UTC. Timestamps are ISO 8601 UTC ending in `Z`.
- **Teams:** nflverse abbreviations (`KC`, `LA`, `WAS`, `JAX`, `LV`). `shared/teams.ts` is the only place provider naming is mapped:

  | Provider form | Example | Lookup |
  |---|---|---|
  | ESPN numeric id | `12`, in `$ref` URLs | `teamFromEspnId` |
  | ESPN abbreviation | `LAR`, `WSH` | `teamFromEspnAbbr` |
  | Full name (Polymarket, Bovada, ESPN) | `Kansas City Chiefs` | `teamFromName` |
  | Nickname (Polymarket win totals) | `Chiefs` | `teamFromName` |
  | Kalshi short name | `Kansas City`, `Los Angeles R`, `New York G` | `teamFromName` |
  | Kalshi ticker suffix | `KXSB-27-JAC`, `-LAR` | `teamFromKalshiCode` |

  `teamFromName` ignores case and punctuation and returns `undefined` for anything ambiguous (`Los Angeles`, `New York`) or unknown. Adapters record an `unknown-name` issue then; they never guess.
- **Team colors:** ESPN's primary and alternate. Never draw with them directly: `readableColor(color, altColor, background)` in `shared/colors.ts` returns a version with at least 3:1 contrast on that background.
- **Players:** nflverse `gsis_id`. **Matching is not built yet:** every award candidate has `playerId: null` (all 606 on 2026-11-13), although M0-8 loads the nflverse `players` file. When matching is built (by `espn_id` for DraftKings, by name elsewhere), unmatched candidates keep `null`. Kalshi and Polymarket candidates also always have `team: null`.
- **Team metrics:** `superBowl` (win it), `conference` (win the conference, i.e. reach the Super Bowl), `division`, `playoffs`, `seed1` are probabilities from 0 to 1. `wins` is a number of regular-season wins (projected, or a market win total).
- **Award markets:** `mvp`, `opoy`, `dpoy`, `oroy`, `droy`, `coy`, `cpoy`.
- **Sources:** `hub`, `espn-fpi`, `draftkings`, `polymarket`, `kalshi`, `bovada`. Compiled series add a computed `consensus`. Each source has a `kind` (`model`, `forecast`, `market`) and a `tier` (`core`, `standard`, `bonus`).

## 2. Daily snapshot

One file per UTC day holding what every source said that day. Observations cannot be fetched again later, so these files are committed and never rewritten once every source is `ok`.

```jsonc
{
  "schemaVersion": 1,
  "season": 2026,
  "date": "2026-11-13",
  "capturedAt": "2026-11-13T08:41:10.000Z",   // first write of the file
  "context": { "phase": "regular", "lastCompletedWeek": 9, "gamesInProgress": false },  // null if ESPN's scoreboard failed
  "sources": {
    "polymarket": {
      "status": "ok",                  // ok | partial | error
      "fetchedAt": "...", "observedAt": null, "durationMs": 384,
      "error": null,                   // the main issue; null exactly when status is ok
      "issues": [],                    // every issue found; empty exactly when status is ok
      "teams": { "KC": { "superBowl": 0.0935, "conference": 0.17, "division": 0.52, "playoffs": 0.89 } },
      "awards": { "mvp": [ { "playerId": null, "name": "Joe Burrow", "team": null, "prob": 0.3065 } ] },
      "coverage": { "superBowl": 32, "conference": 32, "division": 32, "playoffs": 32, "mvp": 25 },
      "raw": { "superBowlSum": 1.0205, "divisionSum.AFC East": 1.003, "playoffsSum": 14.078 },
      "normalized": { "superBowl": true, "conference": true, "division": true, "playoffs": false }  // markets only; optional
    }
  }
}
```

### 2.1 Rules

- **Imported files.** The 2026 files dated 2026-09-08 to 2026-11-10 were converted from the old tracker (`nfl-season-tracker-v3`) by `pipeline/import-v3.ts` (M1-3), not captured here. They carry a top-level `imported: { from, importedAt, note }`, and a block may carry `provenance` (a sentence on where its values came from). No file this pipeline captures has either field. In those files `raw` is empty (v3 kept only de-vigged values), `durationMs` is 0 (unknown), `normalized` is set from the group sums, and v3's FPI division values were rescaled by v3 to sum to 100%. v3's 09-08 baseline also held Bovada and Polymarket quotes that v3 itself dates to 2026-09-11, after the first week-1 games; they are in the 2026-09-11 file, whose time of day is unknown (`T00:00:00.000Z`) and whose `context` is null.

- A metric a source does not offer is absent. Nothing is zero-filled or null-filled.
- `context.lastCompletedWeek` is the last regular-season week with every game final (18 in the postseason, `null` otherwise). `gamesInProgress: true` tells the weekly view to skip this snapshot. Phase and week are from the day's first capture. A later capture that puts new data into the file (any block replaced by a non-error block) fetches the scoreboard again and ORs `gamesInProgress`, so one block captured during games marks the whole day; once `true` it stays `true`.
- `observedAt` is the provider's own timestamp when it gives one (ESPN FPI's `lastUpdated`), else `null`.
- Probabilities are rounded to 4 decimals, wins to 2.
- Award lists hold real candidates only (no "Other" or placeholder rows since 2026-11-13; earlier Polymarket snapshots have them), sorted by probability, capped at 25.
- Files are written compact. `jq . file.json` to read one.

### 2.2 Checks and normalization (`pipeline/sources/finalize.ts`)

Applied identically to every source after its adapter has mapped provider values to our ids:

1. **Season:** if the provider names a season and it is not the capture season, the whole block is an error (`season-mismatch`). Polymarket, Kalshi and Bovada name no season, so they read it from each event's settlement date; when there were events but none for the capture season, they report the latest season they saw, which gives the same error.
2. **Range:** one probability outside 0 to 1, or wins outside 0 to 17, removes that whole metric or award market (`out-of-range`): a value out of range is a parse bug, such as a percent read as a fraction, so the values still in range are suspect too. A metric whose values are all zero is removed (`all-zero`).
3. **Two-way markets:** where a sportsbook quotes both "yes" and "no" for making the playoffs, the pair is de-vigged: `yes / (yes + no)`.
4. **Groups that must sum to 1:** Super Bowl (32 teams), `conference` and `seed1` (16 per conference), `division` (4 per division). For a complete group the raw sum goes into `raw` (`superBowlSum`, `conferenceSum.AFC`, `divisionSum.NFC West`). If it is outside 0.95 to 1.6 the group's values are removed (`bad-sum`): the data is wrong, not just vigged. Otherwise, for `market` sources only, values are divided by the sum. Forecasts and models are checked but not rescaled. An incomplete group stays raw, but if its teams already sum above 1.6 they are removed (`bad-sum`): a subset can never exceed the bound.
5. **Totals:** with all 32 teams present, `playoffs` must sum to 12 to 17 (14 teams qualify) and `wins` to 245 to 299 (272 games); otherwise the metric is removed (`bad-sum`).
5a. **Settled playoff teams:** books pull the playoffs line of a team that is all but in or out. A team missing from `playoffs` counts as settled when the same block's own values say so: in when its `division` value is at least 0.9 (a division winner always qualifies), out when its `superBowl` value is at most 0.002. Nothing is written into `teams` for it (no value is invented); `raw` records `playoffsSettled.{TEAM}` as 1 (in) or 0 (out). Settled teams count toward coverage in check 8, and when the present and settled teams make 32 the total in check 5 is applied with settled teams counted as 1 or 0 (`raw.playoffsSum`).
6. **Awards** are range-checked and never normalized. An award market whose candidates are all zero is removed (`all-zero`); a settled market (one candidate at 1, the rest 0) stays.
7. **Normalized:** for `market` sources, `normalized[metric]` is `true` when every kept value of that probability metric was de-vigged (complete groups, or both sides of a two-way playoffs price) and `false` when any value is raw. Consensus must not mix raw and de-vigged values. Absent for `wins`, for forecasts and models (never rescaled), and in snapshots written before 2026-11-14; readers treat absent as unknown.
8. **Coverage:** teams with a value per metric, candidates per award market. A metric the adapter `expects` with fewer than 32 teams (settled playoff teams of 5a count as present; step 10 may drop it later) adds `team-coverage` (or `market-missing` at zero); an expected award market with no candidates adds `market-missing`.
9. **Status:** `ok` when there are no issues; `partial` when there are issues and some data; `error` when there is no usable data or the fetch or parse failed.
10. **Settled across sources** (`pipeline/sources/settle.ts`, applied by `capture.ts` once every source of the run is in): from December books pull eliminated teams from every market and clinched teams from division and playoffs, so a book's own values cannot tell a pulled team from a broken parse. For each `team-coverage` issue, each missing team is checked against the same snapshot's ESPN FPI, Kalshi and Polymarket blocks (never the source itself, never an `error` block): if every one of them that has the team's value is at 0.02 or below it is settled out, at 0.95 or above settled in. An issue whose missing teams are all settled (here or by step 5a) is dropped and `raw["{metric}Settled.{TEAM}"]` records 0 or 1; otherwise it stays, its message naming the teams not settled. The same goes for a market that is gone altogether (`market-missing`, since 2026-12-28): it is dropped when all 32 teams are settled, as the divisions are after week 18, and an award's when every one of those sources that lists the award has a candidate at 0.95 or above. While one team is still open the issue stays. Status and error are then recomputed. Values, coverage, normalization and group sums are not changed: a settled team gets no value. With no reference value for a team, nothing is settled and the issue stands.

### 2.3 Issues

`{ kind, message, httpStatus, detail?, payloadHead? }`, at most 50 per block: past that, the 50th says how many more there were, by kind. `kind` is what `docs/RUNBOOK.md` is indexed by:

| Kind | Meaning |
|---|---|
| `network`, `timeout`, `http-error`, `too-large`, `not-json` | The request failed after three attempts. `timeout` also means the source passed its 3-minute deadline (`SOURCE_DEADLINE_MS` in `pipeline/sources/run.ts`): requests still open are aborted, unfinished parts become `timeout` failures, and an adapter that has not returned 5 s later is an error |
| `empty-response` | A 2xx whose body is the provider's "nothing here" (Bovada's `{}`) |
| `schema-drift` | The provider changed shape. `detail` is the path that no longer matches |
| `season-mismatch` | The provider is serving another season |
| `market-missing` | An expected metric or award market was not found. `detail` names it |
| `unknown-name` | A team name we could not map |
| `team-coverage`, `out-of-range`, `bad-sum`, `all-zero` | A check in 2.2 failed. `detail` names the metric |
| `internal` | A bug on our side |

`payloadHead` is the first 2 KB of the raw response when the response itself was the problem. The full response is saved to `tmp/failed-payloads/{source}-{date}.json`, which the workflow uploads as the `failed-payloads` artifact.

### 2.4 Capturing twice in a day

`capture` writes the file each time a source finishes, so a job killed later keeps every source that finished. It skips sources that are already `ok` today and merges the rest (`mergeBlock`): `ok` is never replaced; `partial` is replaced only by `ok` or by a `partial` with more coverage; an `error` block is replaced by any newer result. A failed fetch therefore never overwrites data. If today's file exists but does not match the schema, capture stops without writing.

## 3. Compiled series

`shared/series.ts`, built by `pipeline/compile.ts` (M1-4) into `derived/season/{season}/series.json` (daily) and `weekly.json`, for every season from 2020. One file per season and resolution:

```jsonc
{
  "schemaVersion": 1, "season": 2026, "generatedAt": "...", "resolution": "daily",   // or "weekly"
  "dates": ["2026-09-08", "2026-09-09"],       // shared x axis
  "weeks": [1, 2],                              // weekly files only, aligned with dates
  "metrics": { "superBowl": { "consensus": {
    "availability": { "firstDate": "2026-09-08", "lastDate": "2026-11-13", "daysMissingInLast7": 0 },
    "teams": { "KC": [0.09, null] }             // aligned to dates; null = no value that day
  } } },
  "awards": { "mvp": { "polymarket": { "availability": { }, "candidates": [ { "playerId": null, "name": "Joe Burrow", "team": null, "values": [0.3, 0.31] } ] } } }
}
```

A source appears under a metric only if it has at least one value, so the app shows a tab exactly when there is data; likewise a team appears only if it has a value.

### 3.1 Rules

- **Daily axis:** the season's snapshot dates. A season with no snapshots (2020 to 2025) uses the hub model's point dates (the day after each game day).
- **Hub values** come from `data/model/{season}.json` (section 6): at any date, the latest point on or before it, or the preseason point before the first game. This is exact, because the forecast changes only when a game is played. Past the first unplayed game day after the latest point there is no hub value (the model stage is behind), never a carried-forward one.
- **Weekly axis:** one point per completed week, from the model's `weekComplete` points (the day after each week's last game, by the schedule). Each week uses the first snapshot taken after that game and before the next week ends, skipping snapshots with `gamesInProgress: true`. The date alone does not tell: a snapshot's day is in UTC, so one from 01:12 can come before the Monday night game. In the regular season `context.lastCompletedWeek` must have reached the week; without it, and in the postseason, a snapshot dated the day after the last game must be from 06:00 UTC or later (`afterWeek`, since 2026-12-28); week 0 (preseason) uses the latest snapshot on or before the first game day. A week with no such snapshot is still a point, dated the day after its last game, with only the hub value. Its hub value is that week's own `weekComplete` point. `weeks` holds nflverse week numbers (the postseason continues after the last regular week). Without a model file the weeks come from the snapshots' `lastCompletedWeek`.
- **Consensus** is the median of the market sources (`draftkings`, `polymarket`, `kalshi`, `bovada`) for one team, metric and snapshot, when at least two have a value. De-vigged and raw values are never mixed: a group metric (`superBowl`, `conference`, `seed1`, `division`) counts as de-vigged when the team's whole group is in that block (finalize de-vigs a market's group exactly then, so this also covers snapshots without `normalized`); `playoffs` only when the block has `normalized.playoffs: true`; `wins` has one basis. The larger set with at least two values is used, de-vigged on a tie. In practice `playoffs` consensus is a median of raw "yes" prices, because no market quotes both sides today. Award consensus is the median of the markets' raw prices for a candidate listed by at least two.
- **What is put right while reading** (`readable` in `compile.ts`, since 2026-12-28; the snapshots stay as they are):
  - A market's incomplete `superBowl`, `conference`, `seed1` or `division` group is scaled to add up to 1 when every missing team is out of it: recorded as settled at 0 in the block's `raw`, or at 0.02 or below in ESPN FPI, Kalshi and Polymarket the same day (2.2 step 10). It then counts as de-vigged. It stays as quoted when a missing team may still be in it, when one has won it, or when what is left adds up to less than 0.95.
  - Bovada's `wins` in imported files are left out. The old tracker kept one line of the ladder as quoted; ours is the median of the ladder, up to three wins away.
  - An award board is left out when the chance missing from it is larger than its leader's (1 minus the sum of its candidates, unnamed slots not counted): someone who is not listed may be the favorite. ESPN's list of DraftKings' odds lacks some of them (Kyle Shanahan, John Harbaugh, Carnell Tate in 2026), and Polymarket's did until 2026-12-08 (`wholeBoard`). It counts neither for the source nor for the consensus.
  - DraftKings' coaches lose their team: ESPN has the last team they played for. Snapshots since 2026-12-29 no longer hold it.
  - Candidate names lose a code in brackets ("(HOU).") and one known misspelling (Polymarket's "Jaxson" Smith-Njigba), and each person has one spelling in the whole file.
- **Awards:** a candidate is the same person across sources and days by `playerId`, else by name ignoring case, punctuation and a Jr/Sr/II/III suffix. Per source and market, a candidate is kept if it was in that source's top 10 on at least one date. Candidates are ordered by their value on the last date, then by their last value. Unnamed slots in snapshots from before 2026-11-13 ("Player A", "Other") are left out (`isPlaceholderName` in `shared/ids.ts`). "Last date" is the last date of that source, not of the file.
- **Availability:** `firstDate` and `lastDate` are the first and last axis dates with any value; `daysMissingInLast7` counts calendar days, among the 7 ending on the file's last date, on which the source had no value (no snapshot that day counts as missing; the hub has a value every day up to its next unplayed game day). The weekly file repeats the daily file's availability.
- Values are rounded like the snapshots (probabilities 4 decimals, wins 2). The stage writes nothing unless every season compiled and validated.

## 4. status.json

`shared/status.ts`, built by `pipeline/health.ts` from the snapshots on every run.

```jsonc
{
  "schemaVersion": 1, "generatedAt": "...", "season": 2026,
  "overall": "degraded",                 // ok | degraded | down
  "sources": [ {
    "id": "bovada", "name": "Bovada", "kind": "market", "tier": "bonus",
    "status": "error",                   // ok | partial | error | missing (no block in the latest snapshot)
    "lastOk": "2026-11-09", "consecutiveFailures": 3,
    "error": { "kind": "empty-response", "message": "...", "httpStatus": 200 },
    "coverage": {}, "issue": 14          // open GitHub issue number, or null
  } ],
  "stages": [ { "id": "capture", "status": "ok", "lastOk": "...", "detail": "...", "issue": null } ],
  "dataFreshness": { "snapshots": "2026-11-13", "pbp": "2026-11-13" },  // pbp: from the nflverse manifest
  "runUrl": "https://github.com/daniel-beachy/nfl-hub/actions/runs/..."
}
```

`overall` is `down` when a `core` source or a pipeline stage is failing, or when the sources as a whole are down: no `market` source is `ok`, or fewer than two sources are `ok` (`sourcesDown` in `pipeline/health.ts`). It is `degraded` when anything else is not `ok`, and `ok` otherwise. When the sources as a whole are down, one `source-down` issue titled `All sources down` opens on the first such day, beside the per-source issues, and closes when they recover.

If `health.ts` itself crashes, it writes a minimal file instead: `overall: "down"`, `sources: []`, one stage `{ "id": "health", "status": "error", "detail": "health.ts crashed: ..." }`, empty `dataFreshness`. The job fails and the file is still published, so the site never keeps showing an old `ok`.

Stages are the workflow's jobs (`capture`, `nflverse`, `model`, `compile`), plus `live-model`, the EP table and official EPA steps inside the `nflverse` job: a job reports such steps as an output named `stage-<id>` holding their outcome (`jobsFromNeeds` in `pipeline/health.ts`; for `live-model`, the EP table's outcome if it did not succeed, else official EPA's). The steps never fail their job, so a broken EP table or official EPA run shows only as its own stage. Its `detail` names the EP table's seasons and, when the current season has official files, how many games and which play-by-play they came from (section 9).

The `nflverse` stage's `detail` names the newest play-by-play file and when nflverse last rebuilt it, from the manifest below. From September 15 to February 15, if the current season's play-by-play has not been rebuilt for more than 3 days, the stage is `stale` (the job ran, the data stopped): `overall` becomes `degraded` (a stage `error` makes it `down`) and a `pipeline-broken` issue opens.

## 5. nflverse manifest

`shared/nflverse.ts`, written by `pipeline/nflverse/stage.ts` to `derived/nflverse/manifest.json` (served at `data/nflverse/manifest.json`) only when every file loaded and passed its checks. It records what the last good nflverse run loaded; the files themselves stay in the workflow cache, not on the derived branch.

```jsonc
{
  "schemaVersion": 1, "generatedAt": "2026-11-13T21:24:01Z", "seasons": [2025, 2026],
  "files": [ {
    "dataset": "pbp",                    // pbp | stats_player | games | players
    "season": 2026,                      // null for games and players (all seasons in one file)
    "name": "play_by_play_2026.parquet", // the release asset
    "updatedAt": "2026-11-13T17:11:44Z", // the asset's updated_at on GitHub
    "size": 10197719, "rows": 24002
  } ],
  "notPublished": []                     // current-season files not out yet (normal before mid-September)
}
```

Checks before the manifest is written: every column in the dataset's `required` list (`pipeline/nflverse/datasets.ts`) exists; the file has rows; a per-season file has no other season's rows; `games` reaches at least last season; `players` has at least 5,000 rows and 1,000 ESPN ids.

## 6. Hub model forecasts

`shared/model.ts`, written by `pipeline/model/stage.ts` to `derived/model/{season}.json` (served at `data/model/{season}.json`), one file per season from 2020 to the current one. How the model works is in `docs/MODEL.md`.

```jsonc
{
  "schemaVersion": 1, "season": 2026, "generatedAt": "...",
  "sims": 20000, "params": { "k": 22, "hfa": 52, "regress": 0.45 },
  "inputHash": "3f9c0a...",                  // games of this and earlier seasons + params + sims
  "gamesUpdatedAt": "2026-11-15T07:01:12Z",  // the nflverse games file used
  "points": [                                // oldest first
    { "date": "2026-09-09", "week": 0, "phase": "preseason", "weekComplete": true, "gamesPlayed": 0, "gamesLeft": 272,
      "teams": { "KC": { "rating": 1561.2, "playoffs": 0.6312, "division": 0.4021, "seed1": 0.1104,
                         "conference": 0.1532, "superBowl": 0.0811, "wins": 10.12 } } },
    { "date": "2026-09-11", "week": 1, "phase": "regular", "weekComplete": false, "gamesPlayed": 1, "gamesLeft": 271, "teams": { } }
  ],
  "current": {                               // null when no game is scheduled: once the season is over, and until the wild card games are on the schedule
    "date": "2026-11-13",                    // the latest point
    "winDist": { "KC": [0, 0, 0.0001, ...] },  // chance of exactly 0 to 17 wins
    "games": [ { "id": "2026_11_NYJ_NE", "week": 11, "date": "2026-11-15", "home": "NE", "away": "NYJ", "homeWinProb": 0.6123 } ]
  },
  "standings": {                             // null before the first game; absent in files from before MODEL_VERSION 2
    "date": "2026-11-13",                    // the latest point: games final before it
    "records": { "KC": { "w": 6, "l": 3, "t": 0 } },
    "order": { "AFC": ["BUF", "CIN", ...], "NFC": [...] }   // 16 each: seeds 1 to 4 division winners, 5 to 7 wild cards, then the rest
  }
}
```

Rules:

- **Only results known at the time.** A point dated `D` is `forecast(asOf(games, D))`: games before `D` count with their results, later results are blanked and later playoff games dropped. `asOf` is the only way games are limited. Past seasons are therefore "computed afterwards from results known at the time", with parameters tuned on 2010 to 2019.
- **Points:** the preseason point (week 0), dated the season's first game day, then one point per game day once every game that day is final, dated the next day so it lines up with the snapshot captured that morning. A game day still being played gets no point yet. A game that was never played does not hold back later points (it counts as settled once a later game is final).
- **Playoff matchups:** `current.games` also lists the playoff games already on the schedule on the day of the run, with odds from the latest ratings (since 2026-12-28). No point uses them: on the date of an earlier point nobody knew who would play.
- **Between points the forecast does not change** (no game was played), so the forecast for any date is the latest point on or before it, and the preseason point also stands for every earlier date of its season. `compile.ts` relies on this; it is exact, not interpolation.
- **Weekly view:** points with `weekComplete: true` are the day after the last game of `week`. `week` follows nflverse numbering: regular weeks 1 to 18 (17 in 2020), then the postseason rounds.
- **Standings** are the regular season as of the latest point, "if the season ended today", ordered by the same tiebreaker code that reproduces the real 2020 to 2025 seeds (`pipeline/model/standings.ts`). A tie still level after every tiebreaker step is broken by a coin flip seeded with the season, so it is stable from run to run. Added 2026-11-16 (`MODEL_VERSION` 2).
- Every point has all 32 teams. Probabilities rounded to 4 decimals, wins to 2, ratings to 1.
- The file for a season is recomputed only when its `inputHash` changes (a new result, a schedule change, new parameters or simulation count, or `MODEL_VERSION` in `stage.ts`); otherwise the previous file is kept as is.
- The stage writes nothing unless every season succeeds. A season with no schedule yet (the new season, before the schedule is released in spring) is skipped without error; a past season with no schedule fails the stage.

## 7. Stat leaders

`data/season/{season}/leaders.json`, one per season since 2020, schema `shared/leaders.ts`, built by `pipeline/leaders.ts` (`npm run leaders`) in the daily workflow's `nflverse` job.

- Source: nflverse `stats_player_week_{season}.parquet`, regular season (`season_type == "REG"`) only. Postseason stats are not counted.
- Twelve categories, each one column summed over the season: passing, rushing and receiving yards, TDs and EPA, receptions, sacks (`def_sacks`) and interceptions (`def_interceptions`). EPA is nflverse's own per-player EPA.
- Top 10 per category by total; ties broken by player id. A player with no value in a category is left out of it, so a category can have fewer than 10 (or none).
- `weeks` are the regular-season weeks that have stats; `dates` the last game day of each week from `games.parquet`; every leader's `cumulative` aligns with them.
- `team` is the team of the player's latest game that season, null if it is not one of our 32 ids.
- Checked 2026-11-16: all 120 leader totals for 2025 equal nflverse's own `stats_player_reg_2025.parquet`.

## 8. EP table (live EPA)

`data/live/ep-table.json`, schema `epTableSchema` in `shared/ep.ts`, built by `pipeline/live-model/build.ts` (`npm run ep-table`) in the daily workflow's `nflverse` job, reported as the `live-model` stage in `status.json`. The browser uses it with `estimateEpa` (`shared/epa.ts`) to estimate EPA during a game (plan 9.4); how close that estimate is to nflverse's official EPA is in `docs/LIVE-MODEL.md`. About 20 KB.

```jsonc
{
  "schemaVersion": 1, "builtAt": "2026-12-05T08:10:00.000Z",
  "seasons": [2016, 2025],               // play-by-play used: 2016 to last season
  "plays": 407152,                       // rows that went into the averages
  "ep": [ [ [ [0.912, ...99 values], ...4 distance buckets ], ...4 downs ], ...2 ],
  // ep[late][down - 1][distance bucket][yards to end zone - 1], expected points for the offense
  "scores": {                            // optional (added 2026-12-07); what a score is worth to the offense
    "season": 2025,                      // measured from this season alone: the table's last
    "touchdown": [5.80, 6.15],           // [early, late] in the half, try included
    "fieldGoal": [1.84, 2.85],           // [early, late]
    "safety": -3.50,                     // to the offense that gave it up
    "plays": { "touchdowns": 1382, "fieldGoals": 976, "safeties": 12 }
  }
}
```

- **Index.** `late` is 1 with 120 seconds or less left in the half (or overtime period), else 0. Distance buckets are 1-2, 3-6, 7-10 and 11 or more yards to go. Yards to the end zone run 1 to 99. Look values up with `expectedPoints`, which clamps out-of-range input.
- **Source.** nflverse `play_by_play_{season}.parquet`, column `ep` (nflfastR's expected points before the play), all season types. Rows are kept with a finite `ep`, `down` 1 to 4, `yardline_100` 1 to 99, `ydstogo` at least 1 and a known `half_seconds_remaining`.
- **Smoothing.** A cell is the count-weighted mean of `ep` over its own yards plus and minus 3. A window with fewer than 30 plays borrows, in order, the same window with the other `late` value, then the nearest distance buckets (each with both `late` values). Where no candidate has 30 (states that hardly happen, such as 1st and 10 inside the 5), the fullest is used, widening the window until it has a play, so every one of the 3,168 cells comes from real plays. Values are rounded to 3 decimals.
- **Score values (`scores`).** What nflverse counts each score as: the points minus what the other team is then expected to score from the kickoff (or free kick) that follows, so it moves when kickoff rules change (a touchdown was 6.04 until 2023, 5.84 in 2024, 5.80 in 2025). Measured as the median of `ep + epa` over the last season's offensive touchdowns on passes and runs and its made field goals, each split by `late`, and over its safeties. `estimateEpa` reads them with `scoreValues`: a defensive touchdown is the touchdown value with the sign turned. Optional so a table built before 2026-12-07 still reads; without it the estimator falls back to plain points (7, 3 and -2, `PLAIN_POINTS`). Readers that predate the field ignore it. Ranges in the schema: touchdown 5 to 7, field goal 1 to 3, safety -5 to -2.
- **Checks before writing.** The schema (every value between -4 and 7, score values in their ranges); 1st and goal at the opponent's 1 is over 5.0 (nflverse's raw mean there is 5.44); 1st and 10 at one's own 1 is negative; 1st and 10 beats 4th and 10 at 20, 50 and 75 yards to go; at least 100,000 plays; score values present, from the table's last season, resting on at least 500 touchdowns, 300 field goals and 3 safeties, and a score late in a half worth at least as much as early. Any failure keeps the previous table and marks the `live-model` stage `error`.
- Rebuilt on every run (about 4 seconds a season from the cache). It changes only when nflverse rebuilds an old season's file or a new season begins.

## 9. Official EPA per game (post-game mode)

`data/live/official/{season}/{espnEventId}.json`, one per finished game since 2020, schema `officialGameSchema` in `shared/official.ts`, built by `pipeline/live-model/official.ts` (`npm run official-epa`) in the daily workflow's `nflverse` job and reported in the `live-model` stage. The game page loads a game's file once the game is final for the viewer (never before, so it cannot get ahead of the spoiler delay) and uses nflverse's EPA, and usually its win probability, in place of the live estimate (plan 9.1). About 8 KB a game, 2.5 MB a season.

```jsonc
{
  "schemaVersion": 1, "season": 2025, "week": 1,
  "gameId": "2025_01_ARI_NO",            // nflverse's game id
  "espnId": "401772718",                 // the `espn` column of nflverse games.parquet
  "home": "NO", "away": "ARI",
  "pbpUpdatedAt": "2026-11-28T19:12:15Z",// the play-by-play file it came from
  "plays": [                             // in play order; one tuple per row:
    // [qtr, clock, offense, down, yards to the end zone, epa, home win probability after, passer, rusher, receiver]
    [1, "15:00", "NO", null, null, null, 0.566, null, null, null],   // a kickoff: under the kicking team, win probability only
    [1, "14:56", "ARI", 1, 78, -0.197, 0.58, null, "J.Conner", null],
    [1, "14:18", "ARI", 2, 75, 0.903, 0.545, "K.Murray", null, "T.McBride"]
  ]
}
```

And one `data/live/official/{season}/index.json` per season (`officialIndexSchema`): `pbpUpdatedAt`, `buildVersion`, `builtAt`, `games` (the ESPN ids with a file) and `noEspnId` (nflverse games with no ESPN id, so no file).

- **Source.** nflverse `play_by_play_{season}.parquet`, all season types, joined to `games.parquet` on `game_id` for the ESPN id. Only games final in `games.parquet` get a file.
- **Rows kept.** Passes, runs, punts, field goals, penalties with no play, kneels and spikes, and kickoffs: the plays ESPN lists with a state. Timeouts, period markers and tries are left out. `clock` is printed as ESPN prints it (`9:28`, not `09:28`). `epa` and the win probability (`home_wp_post`) are nflverse's, rounded to 3 decimals; names are nflverse's (`passer_player_name`, `rusher_player_name`, `receiver_player_name`, "K.Murray").
- **Two rows changed to fit ESPN.** A kickoff is listed under the kicking team (nflverse lists it under the receiving team; ESPN under the kicker) with no down, spot or EPA: it is there for its win probability, so a return's swing lands on the kickoff. A try's win probability goes to the touchdown before it, because ESPN folds the try into the touchdown play and its win probability is after the try.
- **Checks before writing.** Every file passes the schema (teams are our ids, win probability 0 to 1, at least one play); a game with fewer than 80 rows is taken as unfinished and skipped; a season where under 90% of the play-by-play's games can be built fails as a whole. A failed season keeps its previous files.
- **Rebuilt** only when nflverse rebuilt that season's play-by-play (the index's `pbpUpdatedAt` differs) or `BUILD_VERSION` in `official.ts` changes, so a normal run reads only the current season. Files of games that disappear are not deleted.
- **Matching in the app.** nflverse has no ESPN play ids. `matchOfficial` (`shared/official.ts`) pairs ESPN's plays with the rows in order: the best-scoring common subsequence on quarter, clock within 30 s and offense, with down and spot as tie-breakers, skipping what either side lacks. A row with no down (a kickoff, or a penalty on the try) is never paired with a snap. On the four real ESPN games in the fixtures every row is paired. Plays left unpaired keep the estimate; nflverse's win probability is used only when at least 90% of the plays that can be paired were, and then for every play (a play with no row has none), so the chart never mixes two models.

## 10. Player analytics

Everything under `data/players/`, schemas and the metric catalog in `shared/players.ts`, built by `pipeline/players/stage.ts` (`npm run players`) in the daily workflow's `nflverse` job and reported as the `players` stage in `status.json` (plan 10.1, M3-1). Seasons 2020 on. About 12 MB a season, 80 MB in all on 2026-12-27, of which the play lists are 5 MB a season. Where a cloud session finds these files is in `docs/PLAYERS-DATA.md`.

```text
players/index.json                     every player with a file: id, name, position group, headshot, ESPN id, teams by season
players/{season}/leaders.json          one row per player per season type with every season metric; qualifying bars; averages
players/{season}/league.json           league zone tables (the baseline the Field shades against)
players/{season}/players/{gsisId}.json weekly lines, season metrics, percentiles, zone tables
players/{season}/teams/{team}.json     the team's players (their numbers for this team) and the team's zone tables
players/{season}/plays/{gsisId}.json   every throw, target and run of a player, one tuple a play
players/{season}/plays/team-{team}.json  the team's throws and runs, the same shape
players/{season}/strips.json           counts per yard for each qualified player, and the league's
```

```jsonc
// players/2025/players/00-0039075.json (trimmed)
{
  "schemaVersion": 1, "season": 2025, "generatedAt": "...",
  "id": "00-0039075", "name": "Puka Nacua", "positionGroup": "WR", "position": "WR", "headshot": "https://static.www.nfl.com/...",
  "reg": {
    "team": "LA", "teams": ["LA"], "qualified": true,
    "metrics": { "games": 16, "targets": 166, "receptions": 129, "recYards": 1715, "targetShare": 0.303, "epaPerTarget": 0.574, "separation": 2.83, ... },
    "percentiles": { "recYards": 99, "epaPerTarget": 95, ... },   // null unless regular season and qualified
    "zones": { "receiving": { "cells": [ { "depth": "behind", "side": "left", "att": 7, "comp": 5, "yards": 28, "td": 0, "int": 0, "epa": -0.37,
                                           "compPct": 0.714, "yardsPerAtt": 4, "epaPerAtt": -0.052,
                                           "league": { "att": 1331, "compPct": 0.804, "yardsPerAtt": 4.499, "epaPerAtt": -0.129 } }, ...12 cells ],
                             "unknown": 0 },
               "rushing": { "cells": [ ...7 gaps ], "unknown": 0 } }
  },
  "post": { ... } | null,
  "weeks": [ { "week": 1, "seasonType": "reg", "gameId": "2025_01_HOU_LA", "team": "LA", "opponent": "HOU",
               "metrics": { "targets": 11, "receptions": 10, "recYards": 130, "targetShare": 0.393, "snapShare": 0.633, ... } } ]
}
```

- **Who.** Every player whose latest box score row that season has position group QB, RB, WR or TE (nflverse `stats_player`; `players.parquet` fills a gap). Other positions get no file even if they threw a pass. About 600 a season.
- **Metrics.** `METRICS` in `shared/players.ts` is the one definition: id, label, short label, group, source, unit, decimals, whether higher is better, the position groups it headlines, whether it is in weekly lines, and a sentence saying what it is. A metric with no value is absent, never null or zero; a player has a group's metrics only if he has volume in it (a WR has no passing block unless he threw). Rates are fractions 0 to 1 except CPOE (percentage points). Values are rounded to the catalog's decimals.
- **Sources per metric.** Counting stats (yards, TDs, attempts, carries, targets, receptions, first downs, air yards, YAC) are the official box score from `stats_player`, which matched ESPN on all 192 values checked (`docs/qa/2026-12-20-M3-1-players.md`). Efficiency, shares and zones come from play-by-play: a dropback is a pass play by the quarterback counting sacks and scrambles (credited with nflverse's `qb_epa`); a designed run is a run that is not a scramble or kneel; a target is a pass to the player, sacks excluded; success is EPA above zero; two-point tries and plays wiped out by penalties are never counted. So `passEpa` includes scrambles while nflverse's own `passing_epa` does not, and `recEpa` leaves out failed two-point tries that nflverse's `receiving_epa` counts. Next Gen Stats, PFR (regular season only) and FTN (2022 on) add their own metrics; snap counts add `snapShare` and `offenseSnaps`.
- **Games.** A game counts when the player has a box score row or played an offensive snap (a QB in for one kneel has a snap but no statistic; ESPN counts that game too). Each has a weekly line; one for a game with snaps and no statistic holds only `offenseSnaps` and `snapShare`.
- **Whose play it is** comes from the league's own ids (`receiver_player_id`, `rusher_player_id`), as in the box score. nflverse's `receiver_id` and `rusher_id` are worked out from short names and mix up two men of one name on one team (David and Duke Johnson, Houston 2020: QA-M3-1).
- **Laterals.** Yards and touchdowns after a lateral are in the box score of whoever took it, though he had no target or carry; in play lists, zones and strips the touchdown counts for the passer and is a plain catch for the first receiver, told by his own `receiving_yards` ending short of the end zone (`td_player_id` still names him). A run finished by a teammate is no touchdown in any list, zone or strip: the runner's own `rushing_yards` end short of the end zone (one since 2020).
- **Average depth of target** (`adot`) leaves out throwaways: passes with no receiver.
- **Shares** (`targetShare`, `airYardsShare`, `carryShare`, `snapShare`) are over the team's plays in the games he played, so a player who missed half the season is not penalized for it.
- **Qualifying** (plan 10.1): QBs 100 dropbacks, RBs 60 carries, WR and TE 30 targets over a full regular season, multiplied by weeks played over regular-season weeks (17 in 2020, 18 since) while the season is on. In the playoffs the bar is multiplied by playoff rounds played over regular-season weeks (4/18: QB 22, RB 13, WR and TE 7). `leaders.json` records the scale and the bar applied. The leaders file lists every player; `qualified` says who clears the bar.
- **Percentiles** are the share of the other qualified players of the same position group, in the regular season, who have the number and are worse, 0 to 100 (since 2026-12-28; before, equals shared the middle rank). Equals are not beaten, so with 11 receivers at 0 touchdowns each has 0; only a player ahead of everyone has 100. Absent when nobody else in the group has the number. Inverted for metrics where lower is better (sack rate); for neutral metrics (aDOT) 100 is simply the highest. Only qualified players in the regular season have them.
- **Averages** in `leaders.json` are the plain mean of each metric over qualified players per position group: the leaders scatter plot's crosshairs.
- **Zones.** Passing and receiving: 12 cells, depth (air yards behind the line, 0 to 9, 10 to 19, 20+) by side (left, middle, right), always in that order (behind-left first). Attempts exclude sacks and spikes; `unknown` counts attempts nflverse gave no depth or side (throwaways). Rushing: 7 gaps from left end to right end over designed runs; nflverse has no gap for runs up the middle, so that is one cell. Cell EPA is the play's `epa` (not `qb_epa`). Every cell carries the league's value for the same cell, season and season type; `league.json` has the same league tables on their own.
- **Teams.** A team file's players carry their numbers for that team only, so a traded player appears on both with each part. NGS, PFR and FTN metrics are season totals with no team split and are left out of team files. The team's own `metrics` use the same definitions over the whole offense (receiving metrics are left out: they are the same plays as passing).
- **Play lists** (`pipeline/players/plays.ts`, one file for every player file and every team file; load one only when a field is shown). A play is a tuple, to keep a quarterback's season near 35 KB; its game and people are indexes into the file's `games` and `people`. Never read a tuple by position in the app: use `passPlay` and `runPlay` in `shared/players.ts`. A pass is `[game, quarter, clock, down, distance, yards to the end zone, air yards, side, result, yards, yards after catch, EPA, passer, receiver]`, a run `[game, quarter, clock, down, distance, yards to the end zone, yards, gap, touchdown, scramble, EPA, runner]`. Side, result and gap index `PASS_SIDES`, `PASS_RESULTS` and `RUN_GAPS`; air yards, side and gap are null when nflverse has none.
  - **Which plays.** Throws and targets are exactly the attempts of the zone tables. Runs are the designed runs of the zone tables plus the quarterback's scrambles, marked. `throws`, `targets` and `runs` are absent when he has no such play; a team has no `targets` (they are its throws).
  - **Left out, and counted** in each list's `leftOut` by season type: sacks, spikes, kneels, two-point tries, and plays with no EPA. A play wiped out by a penalty is in neither.
  - **Yards** on a pass are the passer's in `throws` and the receiver's own in `targets`; they differ only after a lateral.
  - `npx tsx scripts/plays-check.ts 2026` compares every list with the box score (`docs/qa/2026-12-27-P1-plays.md`). Passing agrees exactly; what differs is kneel-downs (counted, not listed), yards after a lateral credited to a second receiver, and about 20 carries a season that nflverse gives no runner (the two looked up were fumbled snaps).
- **Strips** (`strips.json`): what a Leaders row draws, for qualified players only. `passing` (QBs), `receiving` (WRs and TEs): three sides, each `[incompletions, completions, touchdowns, interceptions]` by air yards. `rushing` (RBs): seven gaps, each `[other runs, touchdowns]` by yards gained, scrambles excluded. Incompletions, completions and other runs are counts, `[first yard, count, next yard's count, ...]`, read with `yardEntries`; touchdowns and interceptions are few, so they are plain lists of yards. `league` has the same for every play in the league. `unknown` counts plays with no depth, side or gap, and is absent when there are none.
- **Optional inputs.** If NGS, PFR, FTN or snap counts cannot be loaded, a season that already has files keeps them and the stage fails (so an issue opens); a season with no files yet is written without those metrics. `leaders.json`'s `sources` gives each input's nflverse `updated_at`, null when it was not used.
- **Checks and writes.** Every file passes its schema before anything is written. A season is written to a temporary folder and swapped in whole, so a failure keeps the previous season. A season whose content (ignoring `generatedAt` and `sources`) did not change is not rewritten, so past seasons stay byte-identical on the derived branch. The index merges rebuilt seasons into the previous index.
