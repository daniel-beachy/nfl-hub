# Bugs found by the extra hunt (Z1, 2026-12-28)

Worst first. A separate subagent then tried to disprove the ones on Live, Season and the pipeline, and the main run did the same for those on Players; none fell, and the corrections are in. Every one was reproduced on the code of `da617f4` (what is live) with the published data of 2026-12-28 18:33 UTC, ESPN's real answers saved and played back, or real snapshots with the clock moved. Item Z2, by another run, reproduces each again, fixes it with a test that failed before, and fills in the Status line. **Z2, 2026-12-28: all 22 fixed**, none dropped, with tests that fail on the old code (named `Z1-<number>`, and `e2e/bugs.spec.ts` for what shows on the page).

Paths are under `app/src/` unless they start with `pipeline/`, `shared/` or `docs/`.

## Major

### 1. In January, DraftKings and Bovada will probably read as down with nothing wrong
Bookmakers take a market down once it is decided. When a division, playoff or title market is gone completely, the source turns `partial` every day: the status page says "Something is off, the site still works", and a "Source down" issue opens for DraftKings on the second day and for Bovada on the third, and stays open. DraftKings already lists only 4 of the 8 divisions; the other four are decided. By about January 11, or as soon as the last division is decided, there may be none. (ESPN's list for the finished 2025 season still has DraftKings' divisions but no playoffs market, which is enough.) In the same state one bad day for both Polymarket and Kalshi would make the whole site read "Down".

How to see it: take the raw answers of today's five sources, leave out DraftKings' division and playoff markets and Bovada's divisions, and run `capture` and `runHealth` for 2027-01-11, 12 and 13. Result: `partial`, `market-missing: No division values`, overall `degraded`; issues from the second day (DraftKings) and the third (Bovada).

Expected: `ok`, as it is today for a market that is only short of teams that are in or out. A finished market has every team at 0 or 1 at ESPN FPI (seen in its answer for 2025), so the pipeline can tell.

Where: `pipeline/sources/finalize.ts` (a metric with no team at all is `market-missing`), `pipeline/sources/settle.ts` (`settleCoverage` only looks at `team-coverage`). The conference market follows after the title games, the Super Bowl and the awards in February.

Status: fixed. A market that is gone counts as settled when ESPN FPI, Kalshi and Polymarket have every team in or out, and an award's when they have a winner (`settle.ts`); with a division still open it is `partial` as before. Replayed with the snapshot of 12-28 moved to January. Left for February: a book with no market at all after the Super Bowl reads `error`, as an empty answer always does, and an award no other source lists any more reads as missing. Expect an issue for DraftKings and Bovada until March.

### 2. Players whose short name has more than one letter get no EPA while a game is on
The league writes "Bi.Robinson" and "Bri.Thomas" when two players share a first letter and a last name. The page only looks for "B.Robinson", so in the box score of a live game, and of a finished one until nflverse's file arrives the next morning, those players have "–" for EPA.

How to see it: `#/live/game/401873127` (ATL at WAS) with the official file blocked, or any replay of it once the box score is there. Bijan Robinson has 23 carries and 3 targets, Brian Robinson Jr. 11 and 3: all "–". The same for Brian Thomas Jr. in all four Jacksonville games tried (401873154). In 60 games of 2026 it is 7 player-games of three men; in 2025 also "Mi.Wilson", "Ji.Horn" and "Co.Heyward". It is worse when the quarterback has the long name, because a target is only looked for after the passer is found: in 401326364, with "Jos.Allen", neither Josh Allen nor any Buffalo receiver has a number while it is estimated. No such quarterback was found in 2025 or 2026.

Where: `features/live/analysis.ts`, `shortNames` and `find`. `sameName` beside it already reads such names.

Status: fixed (`findPlayer`). In 190 real games the estimate now gives 2,126 of 2,643 men the same carries or targets as the box score in 2020 to 2024 (before: 2,067) and 1,771 of 1,949 in 2025 and 2026 (before: 1,741). What is left is nearly all scrambles and kneels, which are not counted as carries on purpose.

### 3. Drives of 2020 to 2024 are drawn wrong
On "Drives", about one drive in eleven of those seasons has a bar that is more than 12 yards off the yards written beside it, 70 of them running the wrong way. In 110 games of 2020 to 2024, 225 of 2,404 drives, in 95 of the games. 2025 and 2026: 2 of 1,905.

How to see it: `#/live/game/401326364?season=2021&week=3`, Buffalo's drive at Q3 3:04: "Field Goal, 4 plays, 6 yds", drawn as 55 yards the wrong way.

Where: `lib/espn/game.ts`, `toSpot`. In these seasons ESPN's `yardsToEndzone` can be plain wrong (72 for "WSH 11" with Buffalo at the Washington 11), while its spot in words is right. The words are only believed when the number is the exact mirror image. Believing them always leaves 24 of the 225; the rest were not looked into. Always believing them also breaks one drive that is right today (401873141, Chicago's 94-yard touchdown, would end at 85), probably where ESPN has the wrong team on a row.

Status: fixed. The spot in words is always believed; one game names one team at both ends (401772784), and there the number is. Two more causes were behind the rest: a flag on the try after a touchdown was taken for the drive's end, and a lost ball was drawn where the defense got it. Of 2,345 drives of 2020 to 2024, 8 are more than 12 yards off (before: 177), and of 1,801 since, 4 (before: 14), all in that game. The 8 are drives ESPN splits or measures differently. A snap that got away also no longer gives the offense the defense's return yards; the four such games now match the box score.

### 4. "Better than 5%" of players for someone who beats nobody
Under each headline number a player page says how many of the qualified players he beats. Among equals it is wrong, and with touchdowns, fumbles or interceptions many are equal. Calvin Ridley's 0 receiving touchdowns in 2025 are "Better than 5%": 11 of 111 receivers have 0 and nobody has fewer. His 0 fumbles lost are "Better than 60%", though only 22 of 111 lost one. Of 14,722 headline figures since 2020, 995 are 5 points or more too high, by 12 at most, and 154 say "better than" some percent for a man who beats nobody.

How to see it: `#/players/00-0034837?season=2025`, "Receiving TDs", and "Fumbles lost" under "Every number".

Where: `pipeline/players/build.ts`, `percentileOf` gives equals the middle rank, which is a fair way to draw the bar; `features/players/Numbers.tsx`, `Percentile` words it as a count. The sentence or the number has to change. For a number that few of the group have (Patrick Mahomes's receiving touchdowns in 2020) the comparison is only with those who have it, which the note doesn't say.

Status: fixed. The number is now the share of the others who are worse, so equals are not beaten; 0 reads "Better than nobody", someone alone with a number is compared with nobody, and the note says the comparison is with those who have the number. The bar shows the same number.

### 5. DraftKings' Coach and Offensive Rookie charts lead with long shots
DraftKings' tab for Coach of the Year opens with Dan Campbell at 9% and nobody else above 1%. Kyle Shanahan, the favorite everywhere else (50 to 66%), is not there, nor are John Harbaugh and Todd Monken: none of them in any of the 57 snapshots. Offensive Rookie has Fernando Mendoza first at 41% and Carnell Tate at 14% from September 8, while the others have Tate at 71 to 78%. ESPN's list of DraftKings' odds leaves these men out, and nothing on the page says so. The odds on the two boards add up to 0.11 and 0.50; DraftKings' other awards add up to 1.07 or more. Dan Campbell's 9% also counts in Consensus.

How to see it: `#/season/awards`, both cards, DraftKings.

Where: `pipeline/sources/finalize.ts` checks the sum of a team market but not of an award; `pipeline/compile.ts`, `awardDay`. Don't make it a source error: the Coach board was never whole in the snapshots looked at, so DraftKings would be `partial` nearly every day. Leave such a board out when compiling, or say what it is.

Status: fixed. A board is left out when more is missing from it than its leader has. That takes DraftKings' Coach chart away, ends its Offensive Rookie line on December 6, and also drops Polymarket's boards for both until December 7, which lacked the same favorites. Three charts of DraftKings lose their first point, a list of five names from September 8.

### 6. A touchdown after a lateral goes to the man who handed the ball on
Patrick Mahomes's runs of 2020 show a third touchdown, "Touchdown, 1 yard, Week 15 at NO", snapped at the 13; the headline above says 2. Le'Veon Bell scored it, from 12 yards. His own page says 2 touchdowns and 328 yards, and his field 1 and 316, without a word why. Kansas City's team page has the same wrong touchdown. It is the only such touchdown since 2020; a few others differ by some yards (Nick Chubb 2020: 1,067 and 1,065).

How to see it: `#/players/00-0033873?season=2020&plays=runs` and `#/players/00-0030496?season=2020&plays=runs`.

Where: `pipeline/players/plays.ts` (`runs` and `runStrip`) and the zones in `pipeline/players/build.ts` take `rush_touchdown` without asking who scored. `lateralText` in `features/players/PlayField.tsx` explains the difference for targets only.

Status: fixed, for lists, zones and strips. A runner's page now explains a difference after a lateral, as a receiver's did (seven player-seasons since 2020).

### 7. "Show week 5 on the field" while the season plays
The page shows "Through week 3" and "No throws", plays on to the end, and then drops the end of the choice: all weeks from 5 on, not week 5.

How to see it: `#/players/00-0033873?season=2025`; under "Week by week" press the arrow to week 5; "Play the season"; after a second or two "Show week 5 on the field".

Where: `features/players/PlayerPage.tsx`, `showWeek` only changes the address. Choosing From or To by hand goes through `setWeeks` in `PlayField.tsx`, which stops the playback first.

Status: fixed.

### 8. In the week of the Pro Bowl, Live says ESPN is not responding
ESPN's scoreboard then holds one game, AFC against NFC. The page can't read its teams, takes the answer for a broken one and shows "ESPN not responding. The page keeps trying by itself" for about a week, in early February.

How to see it: answer the scoreboard request with ESPN's own for `dates=2025&seasontype=3&week=4` and open `#/live`.

Expected: "No games this week". Once that works, the heading must not fall back to "Live · Week 4": `weekLabel` has no name for this week, and `Slate.tsx` then uses the bare number.

Where: `lib/espn/feed.ts`, `fetchSlate` ("no readable games"); `lib/espn/game.ts`, `normalizeScoreboard`.

Status: fixed. The heading is "Live · Pro Bowl week".

## Minor

### 9. From and To can show weeks that are not the ones in use
Only when one end is set, to a week outside those he played. `#/players/00-0033873?season=2025&from=17` (Patrick Mahomes last played in week 15) shows "From Week 1 at LAC, To Week 17, no plays" and no throws. To get there by hand: compare with Josh Allen, set From to week 17, "Stop comparing".

Where: `features/players/PlayField.tsx`, the week lists: the missing end falls back to his first or last week, on the wrong side of the chosen one, and the chosen one then drops out of its own list.

Status: fixed.

### 10. On a team page "Show" doesn't say who is shown after changing to Runs
On `#/players/team/DET?season=2024` press "Show" for Jahmyr Gibbs under Receivers, then "Runs". The field and the Player box show his 250 runs; both his buttons say "Show" and neither is pressed.

Where: `features/players/TeamPage.tsx`, `picked` compares with `as=receiver`, which stays in the address; the field falls back to the role he has.

Status: fixed. The buttons and the field now find the man the same way.

### 11. A pressure rate of 150%
Aaron Rodgers in 2023, who dropped back twice, was under pressure on 150.0% of his dropbacks, and leads that column when everyone is listed. It is Pro Football Reference's own number, but the page calls it a share. The only share above 100% in the data.

How to see it: `#/players/00-0023459?season=2023`, "Every number"; `#/players?season=2023&who=all&cols=passing&sort=pressureRate&dir=desc`.

Where: `pipeline/players/build.ts`, the PFR passing numbers. Leave an impossible share out.

Status: fixed.

### 12. Coaches stand with the wrong team
On DraftKings' Coach of the Year, Kellen Moore is shown with DAL and Aaron Glenn with NO. The data also has Mike Vrabel with KC, DeMeco Ryans with PHI and Todd Bowles with WAS, and Consensus takes these teams over; today they are just below the eight who are drawn. ESPN's record of a coach holds the last team he played for. The team also gives the line its color and marks the favorite team's candidate.

How to see it: `#/season/awards`, Coach of the Year, DraftKings: "Kellen Moore DAL", "Aaron Glenn NO". In `season/2026/series.json`, `awards.coy`.

Where: `pipeline/sources/draftkings.ts`, `parse` (the award branch stores the athlete's team); `pipeline/compile.ts`, `awardDay` hands it on to Consensus. `docs/SOURCES.md` says coaches have no team there. Old snapshots hold it too, so compiling has to drop it. (Dan Campbell's DET is right only because he last played there; it would go too.)

Status: fixed, for old snapshots too.

### 13. Leaders can say "through week 16" before Monday's game is in it
After a run between midnight UTC on Tuesday and nflverse's next rebuild (about 10:00 UTC), the page says the week is complete, though the game may not even have started. The scheduled run at 08:00 UTC falls in that time, so this can happen every Tuesday.

How to see it: serve `season/2026/leaders.json` with `generatedAt` at `2026-12-29T00:30:00Z`: "Regular season, through week 16."

Where: `features/season/Leaders.tsx`, `underWay` compares a UTC date with a US one. The file's `sourceUpdatedAt` says how new the numbers are.

Status: fixed on Season. The Players tables say "Through week 16" from their own file, which has no dates; that was not on this list and is left.

### 14. During the playoffs Standings says "as if the season ended today" and "after week 19"
The records and seeds are final after week 18, and week 19 is the wild card round. It will read like that from about January 11 to the Super Bowl. (`docs/qa/2026-12-28-M1.md` had this for finished seasons, and only those were fixed.)

How to see it: serve `model/2025.json` without its points after the wild card round as a season's file and open `#/season/standings`.

Where: `features/season/Standings.tsx`: `over` is only true after the Super Bowl. `point.phase` helps, but between week 18 and the wild card games it is still "regular", so week 18 with `weekComplete` counts too.

Status: fixed. From the last regular-season game on it says the records are final, names the playoff round, and speaks only of the Super Bowl odds.

### 15. Players known by another name have no EPA even when it is official
nflverse writes "Z.Knight" and "A.Ogletree", ESPN's box score "Bam Knight" and "Drew Ogletree". So `#/live/game/401873135` shows Bam Knight's 6 carries with "–". He had 14 carries in 401772863, also without. The same for Hollywood Brown in every older game tried (up to 12 targets) and Tank Dell in two.

Where: `features/live/analysis.ts`, `sameName` and `named`: the first letter has to fit. The box score's only player of that team with that last name would do when nobody fits. That doesn't help someone who changed his last name (Robbie Chosen).

Status: fixed, for ESPN's text as well: when nobody fits by first letter, the only man of that last name does. Robbie Chosen stays without.

### 16. A player hurt on a play is taken for its target
"B.Purdy pass incomplete short right [L.Williams]. SF-J.Tonges was injured during the play." counts as a target of Tonges, so his EPA per target is an average over 7 plays, while the box score beside it says 6 targets (`#/live/game/401772984`). The same for Kyle Monangai in 401873141 (3 for 2). Also with official EPA, when nflverse names no receiver.

Where: `features/live/analysis.ts`, `cleanText` and the search for a target in `playerEpa`.

Status: fixed. Only the man after "to" or "intended for" is a target.

### 17. `npm run doctor` calls DraftKings and Bovada PARTIAL while the pipeline calls them ok
It compares nothing with the other sources, so teams that are out count as missing. It exits with an error on every run until the season ends, and the runbook sends whoever fixes a real failure to it first.

How to see it: `npm run doctor`, beside `status.json`.

Where: `pipeline/doctor.ts`, `probeSource` (`settleSnapshot` is never used).

Status: fixed. Doctor settles markets as the pipeline does, and asks the reference sources too when one source is named.

### 18. The axis repeats its labels when a team with a tiny chance is isolated
Isolate Cleveland on "Win the Super Bowl" with ESPN FPI: the axis reads 0%, 0.1%, 0.1%, 0.1%, 0.2%. With "4 wk" it can read "<0.1%" four times. 38 of the combinations tried on the 2026 Outlook, 3 on Awards.

Where: `ui/chart/TimeSeriesChart.tsx` prints the ticks with the numbers' own format, one decimal.

Status: fixed. An axis takes more decimals only when two labels would be the same.

### 19. A broken sentence when two quarterbacks' runs are compared
"Patrick Mahomes's 52 scrambles are and Josh Allen's 48 scrambles are left out here and counted in the carries above."

How to see it: `#/players/00-0033873?season=2025&vs=00-0034857&plays=runs`.

Where: `features/players/PlayField.tsx`, the note on scrambles: the verb is inside each part.

Status: fixed.

### 20. The example under "Success rate" says "gained only 1 yards" and "gained only -5 yards"
In 27 of 198 finals the example is a play of 1 yard ("1 yards"), in 4 one that gained nothing or lost yards. With the estimate, as in a live game, it is 17, and 43 that gained nothing or lost yards. The worst read like a sack that a penalty made good ("sacked … for -5 yards … gained only -5 yards but was a success", 401547515).

Where: `features/live/explainers.ts`, `success`.

Status: fixed. The example is a gain of 2 to 4 yards, or 1 if there is no other, on a play without a flag.

### 21. In August, Live calls a preseason week "Week 2"
ESPN's scoreboard for the preseason has week numbers of its own: 1 is "Hall of Fame Weekend", 2 is "Preseason Week 1". The heading then says "Live · Week 2" over preseason games, and the week list beside it shows "–".

How to see it: answer the scoreboard request with ESPN's own for `dates=2025&seasontype=1&week=2` and open `#/live`.

Where: `features/live/Slate.tsx`, `label` falls back to the bare number.

Status: fixed ("Live · Preseason Week 1").

### 22. A run that starts just before midnight UTC reports the site as down
The capture takes its date when it starts, the health check a new one some minutes later, finds no snapshot for the new day, and opens "Pipeline broken: capture". The next run clears it. It needs a run that starts between about 23:52 and 00:00 UTC: a push, a run by hand or a very late scheduled one.

How to see it: `computeStatus` with a snapshot of 2026-12-28 and the clock at 2026-12-29 00:04 UTC, with the job marked a success.

Where: `pipeline/health.ts`, `computeStatus` (`fresh`).

Status: fixed. Until 02:00 UTC the snapshot of the day before counts, if this run's capture succeeded.

## Looked at, and nothing found

- Outlook, every chart with every source, weekly and daily, whole season and 4 weeks, with lines isolated (2022, 2025, 2026; 1280 and 375 px). The race charts of 2021.
- 198 real finals through the page's own code: scores after a touchdown before its try, EPA totals against the averages shown, the sentences of "How it was won" (60 of 2026 read).
- Back from a player to the same place on a game page, a week changed twice while the first is loading, a slow and a failing ESPN, 320 and 375 px without sideways scrolling, a replay with a 2 minute delay.
- Recompiling the real snapshots gives the published season files. The hub model replayed day by day from week 17 to after the Super Bowl for 2021, 2024 and 2025.
- Every player and team file since 2020 against each other, about 70 random walks through the Players pages, 20 odd addresses.

Not checked: Safari, Firefox, a real phone, a live game, anything that needs nflverse itself, the turn of the season in March.
