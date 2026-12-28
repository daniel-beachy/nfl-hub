# Bugs found by the extra hunt (Z1, 2026-12-28)

Worst first. Every one was reproduced on the code of `da617f4` (what is live) with the published data of 2026-12-28 18:33 UTC, ESPN's real answers saved and played back, or real snapshots with the clock moved. Item Z2, by another run, reproduces each again, fixes it with a test that failed before, and fills in the Status line.

Paths are under `app/src/` unless they start with `pipeline/`, `shared/` or `docs/`.

## Major

### 1. From about January 11, DraftKings and Bovada will read as down with nothing wrong
Bookmakers take a market down once it is decided. When a division, playoff or title market is gone completely, the source turns `partial` every day: the status page says "Something is off, the site still works", and after two days a "Source down" issue opens for each and stays open. DraftKings already lists only 4 of the 8 divisions. In the same state one bad day for both Polymarket and Kalshi would make the whole site read "Down".

How to see it: take the raw answers of today's five sources, leave out DraftKings' and Bovada's division and playoff markets, and run `capture` and `runHealth` for 2027-01-11, 12 and 13. Result: `partial`, `market-missing: No division values`, overall `degraded`; issues from the second day (DraftKings) and the third (Bovada).

Expected: `ok`, as it is today for a market that is only short of teams that are in or out. In the same snapshots ESPN FPI and Kalshi have every team of those markets at 0 or 1.

Where: `pipeline/sources/finalize.ts` (a metric with no team at all is `market-missing`), `pipeline/sources/settle.ts` (`settleCoverage` only looks at `team-coverage`). The conference market follows after the title games, the Super Bowl and the awards in February.

Status: open.

### 2. Players whose short name has more than one letter get no EPA while a game is on
The league writes "Bi.Robinson" and "Bri.Thomas" when two players share a first letter and a last name. The page only looks for "B.Robinson", so in the box score of a live game, and of a finished one until nflverse's file arrives the next morning, those players have "–" for EPA.

How to see it: `#/live/game/401873127` (ATL at WAS) with the official file blocked, or any replay of it once the box score is there. Bijan Robinson has 23 carries and 3 targets, Brian Robinson Jr. 11 and 3: all "–". The same for Brian Thomas Jr. in all four Jacksonville games tried (401873154). In 60 games of 2026, 8 player-games of three men with 2 targets or more; 2025 has more ("Mi.Wilson" in Arizona).

Where: `features/live/analysis.ts`, `shortNames` and `find`. `sameName` beside it already reads such names.

Status: open.

### 3. Drives of 2020 to 2024 are drawn wrong
On "Drives", about one drive in eleven of those seasons has a bar that is more than 12 yards off the yards written beside it, some running backwards down the field. In 110 games of 2020 to 2024, 225 of 2,404 drives, in 95 of the games. 2025 and 2026: 2 of 1,905.

How to see it: `#/live/game/401326364?season=2021&week=3`, Buffalo's drive at Q3 3:04: "Field Goal, 4 plays, 6 yds", drawn as 55 yards the wrong way.

Where: `lib/espn/game.ts`, `toSpot`. In these seasons ESPN's `yardsToEndzone` can be plain wrong (72 for "WSH 11" with Buffalo at the Washington 11), while its spot in words is right. The words are only believed when the number is the exact mirror image. Believing them always leaves 24 of the 225; the rest were not looked into. Take care with rows where ESPN also has the wrong team.

Status: open.

### 4. Coaches stand with the wrong team, also on Consensus
On Coach of the Year, Mike Vrabel is shown with KC, DeMeco Ryans with PHI, Todd Bowles with WAS, Kellen Moore with DAL and Aaron Glenn with NO. ESPN's record of a coach holds the last team he played for. The team also gives the line its color and marks the favorite team's candidate.

How to see it: `#/season/awards`, Coach of the Year, DraftKings: "Kellen Moore DAL", "Aaron Glenn NO". In `season/2026/series.json`, `awards.coy`.

Where: `pipeline/sources/draftkings.ts`, `parse` (the award branch stores the athlete's team); `pipeline/compile.ts`, `awardDay` hands it on to Consensus. `docs/SOURCES.md` says coaches have no team there. Old snapshots hold it too, so compiling has to drop it.

Status: open.

### 5. DraftKings' Coach and Offensive Rookie charts lead with long shots
DraftKings' tab for Coach of the Year opens with Dan Campbell at 9% and nobody else above 1%. Kyle Shanahan, the favorite everywhere else (50 to 66%), is not there, nor are the next two. Offensive Rookie has Fernando Mendoza first at 41% and Carnell Tate at 14% from September 8, while the others have Tate at 71 to 78%. ESPN's list of DraftKings' odds leaves these men out, and nothing on the page says so. The odds on the two boards add up to 0.11 and 0.50; DraftKings' other awards add up to 1.07 or more. Dan Campbell's 9% also counts in Consensus.

How to see it: `#/season/awards`, both cards, DraftKings.

Where: `pipeline/sources/finalize.ts` checks the sum of a team market but not of an award; `pipeline/compile.ts`, `awardDay`.

Status: open.

### 6. In the week of the Pro Bowl, Live says ESPN is not responding
ESPN's scoreboard then holds one game, AFC against NFC. The page can't read its teams, takes the answer for a broken one and shows "ESPN not responding. The page keeps trying by itself" all week, asking again and again.

How to see it: answer the scoreboard request with ESPN's own for `dates=2025&seasontype=3&week=4` and open `#/live`.

Expected: "No games this week". The heading must not fall back to "Week 4" then: `weekLabel` has no name for this week, and `Slate.tsx` uses the bare number.

Where: `lib/espn/feed.ts`, `fetchSlate` ("no readable games"); `lib/espn/game.ts`, `normalizeScoreboard`.

Status: open.

## Minor

### 7. `npm run doctor` calls DraftKings and Bovada PARTIAL while the pipeline calls them ok
It compares nothing with the other sources, so teams that are out count as missing. It exits with an error on every run until the season ends, and the runbook sends whoever fixes a real failure to it first.

How to see it: `npm run doctor`, beside `status.json`.

Where: `pipeline/doctor.ts`, `probeSource` (`settleSnapshot` is never used).

Status: open.

### 8. Leaders can say "through week 16" before Monday's game is in it
After a run between midnight UTC on Tuesday and nflverse's next rebuild (about 10:00 UTC), the page says the week is complete, though the game may not even have started.

How to see it: serve `season/2026/leaders.json` with `generatedAt` at `2026-12-29T00:30:00Z`: "Regular season, through week 16."

Where: `features/season/Leaders.tsx`, `underWay` compares a UTC date with a US one. The file's `sourceUpdatedAt` says how new the numbers are.

Status: open.

### 9. During the playoffs Standings says "as if the season ended today" and "after week 19"
The records and seeds are final by then, and week 19 is the wild card round. It will read like that from January 11 to the Super Bowl.

How to see it: serve `model/2025.json` without its points after the wild card round as a season's file and open `#/season/standings`.

Where: `features/season/Standings.tsx`: `over` is only true after the Super Bowl. `point.phase` is there to use.

Status: open.

### 10. Players known by another name have no EPA even when it is official
nflverse writes "Z.Knight" and "A.Ogletree", ESPN's box score "Bam Knight" and "Drew Ogletree". So `#/live/game/401873135` shows Bam Knight's 6 carries with "–". Hollywood Brown is without in every Baltimore and Arizona game tried (7, 12, 7 and 8 targets), Tank Dell in two of Houston's.

Where: `features/live/analysis.ts`, `sameName` and `named`: the first letter has to fit. The box score's only player of that team with that last name would do when nobody fits.

Status: open.

### 11. A player hurt on a play is taken for its target
"B.Purdy pass incomplete short right [L.Williams]. SF-J.Tonges was injured during the play." counts as a target of Tonges, so his EPA per target is over 7 plays and the box score beside it says 6 (`#/live/game/401772984`). The same for Kyle Monangai in 401873141 (3 for 2). Also with official EPA, when nflverse names no receiver.

Where: `features/live/analysis.ts`, `cleanText` and the search for a target in `playerEpa`.

Status: open.

### 12. The axis repeats its labels when a team with a tiny chance is isolated
Isolate Cleveland on "Win the Super Bowl" with ESPN FPI: the axis reads 0%, 0.1%, 0.1%, 0.1%, 0.2%. With "4 wk" it can read "<0.1%" four times. 38 of the combinations tried on the 2026 Outlook, 3 on Awards.

Where: `ui/chart/TimeSeriesChart.tsx` prints the ticks with the numbers' own format, one decimal.

Status: open.

### 13. The example under "Success rate" says "gained only 1 yards" and "gained only -5 yards"
In 27 of 133 finals the example is a play of 1 yard ("1 yards"), in 4 one that gained nothing or lost yards, such as a sack that a penalty made good ("sacked … for -5 yards … gained only -5 yards but was a success", 401547515).

Where: `features/live/explainers.ts`, `success`.

Status: open.

### 14. In August, Live calls a preseason week "Week 2"
ESPN's scoreboard for the preseason has week numbers of its own. The heading then says "Live · Week 2" over preseason games, and the week list beside it shows "–".

How to see it: answer the scoreboard request with ESPN's own for `dates=2025&seasontype=1&week=2` and open `#/live`.

Where: `features/live/Slate.tsx`, `label` falls back to the bare number.

Status: open.

### 15. A run that starts just before midnight UTC reports the site as down
The capture takes its date when it starts, the health check a new one some minutes later, finds no snapshot for the new day, and opens "Pipeline broken: capture". The next run clears it. It needs a push between about 23:52 and 00:00 UTC.

How to see it: `computeStatus` with a snapshot of 2026-12-28 and the clock at 2026-12-29 00:04 UTC, with the job marked a success.

Where: `pipeline/health.ts`, `computeStatus` (`fresh`).

Status: open.
