# Live EPA: how close the estimate is

Written by `pipeline/live-model/validate.ts` (`npm run ep-validate`); rerun it to refresh. Plan 9.4 says what the estimator is and why; `shared/epa.ts` has its rules.

During a game the app estimates EPA from ESPN's play states with an expected-points lookup table (`data/live/ep-table.json`, `docs/DATA-CONTRACT.md` 8) and labels it "estimated". The next day nflverse's official EPA replaces it. This page measures how far apart the two are, against the plan's targets: per-play correlation at least 0.95, and team game totals within 2.0 EPA for at least 80% of team-games. (The plan first asked for 90%. Dan relaxed it to 80% on 2026-12-07, because the number is labeled "estimated" and replaced by official EPA the next morning.)

## Result (2025, run 2026-12-07)

| Measure | Target | Result | Met? |
|---|---|---|---|
| Per-play correlation | 0.95 or more | 0.988 | yes |
| Team-games within 2.0 EPA | 80.0% or more | 84.7% (483 of 570) | yes |
| Per-play mean absolute error | (none set) | 0.116 EPA | |
| Per-play mean error (estimate minus official) | (none set) | -0.002 EPA | |
| Team-game mean absolute error | (none set) | 1.17 EPA | |

**Both targets are met.**

How it was measured:

- **Games:** all 285 games of 2025 in nflverse `play_by_play_2025.parquet` (updated 2026-11-28T19:12:15Z), regular season and playoffs.
- **Table:** built the same way as the published one but from 2016 to 2024 only (366374 plays), with score values from 2024, so 2025 is out of sample on both. Sample values (early in a half): 1st and 10 at one's own 25 0.91, at midfield 2.14, at the opponent's 20 3.73; 1st and goal at the 1 5.40.
- **Plays:** each nflverse row turned into the play ESPN would send: `start` from the row (`posteam`, `down`, `ydstogo`, `yardline_100`), `end` from the next row with a snap, the score after the play from `total_home_score` and `total_away_score` (never lower than the play before's: nflverse lists a few timeout rows out of order with an older score), and ESPN's play type words from `play_type` and `desc`. Extra-point and two-point rows are dropped and their points carried into the touchdown, as ESPN does; points the defense scores on a try stay a play of their own, as ESPN sends them ("Defensive PAT Conversion", seen in GB at DAL below). The ESPN check below gives the same team totals from ESPN's own plays as from these rows, so the conversion is faithful.
- **Compared:** the plays the estimator counts (passes, including sacks and scrambles, and rushes; not kneels, penalties with no play, or kicks) where nflverse has an `epa`: 34559 plays. 24 nflverse pass or run rows got no estimate (no usable state).
- **Team-games:** a team's estimated total over those plays against nflverse's total over the same plays. Against nflverse's usual offensive total (every row with `pass` or `rush` = 1, which includes plays wiped out by penalties, which the estimator does not count) 65.4% are within 2.0, mean absolute difference 1.75.

## Score values

nflverse does not count a score as its points. Its `epa` on a scoring snap is the points minus what the other team is then expected to score from the kickoff (or, after a safety, the free kick) that follows, minus `ep` before the snap. So `ep + epa` is what it counts the score as. The table carries those values, measured as the median of `ep + epa` over one season's offensive touchdowns on passes and runs, made field goals and safeties. Touchdowns and field goals are split by the table's late-half flag (last two minutes of a half), when the other team has little time to answer. A defensive touchdown is the touchdown value with the sign turned.

| Season | Touchdown | Touchdown, late | Field goal | Field goal, late | Safety | Plays (TD / FG / safety) |
|---|---|---|---|---|---|---|
| 2016 | 6.09 | 6.42 | 2.15 | 2.83 | -3.53 | 1290 / 890 / 21 |
| 2017 | 6.09 | 6.34 | 2.16 | 2.80 | -3.55 | 1186 / 898 / 15 |
| 2018 | 6.04 | 6.36 | 2.10 | 2.91 | -3.62 | 1341 / 835 / 10 |
| 2019 | 6.04 | 6.37 | 2.10 | 2.85 | -3.59 | 1304 / 833 / 17 |
| 2020 | 6.03 | 6.29 | 2.09 | 2.90 | -3.60 | 1472 / 859 / 24 |
| 2021 | 6.03 | 6.32 | 2.09 | 2.91 | -3.59 | 1416 / 918 / 8 |
| 2022 | 6.02 | 6.41 | 2.08 | 2.86 | -3.63 | 1313 / 944 / 13 |
| 2023 | 6.03 | 6.31 | 2.07 | 2.79 | -3.60 | 1296 / 950 / 18 |
| 2024 (used here) | 5.84 | 6.23 | 1.88 | 2.85 | -3.53 | 1393 / 982 / 17 |
| 2025 (the season checked; not used) | 5.80 | 6.15 | 1.84 | 2.85 | -3.50 | 1382 / 976 / 12 |

The values sit still for years and then step when the kickoff rules change (the 2024 dynamic kickoff), so the table takes them from its **last season alone**, not an average: an average over the seasons would lag a rule change for years, and one season has well over a thousand touchdowns. The safety is about -3.5 every season, not -2, so it is measured the same way. During a season, the published table's values are from the season before; if the rules change mid-season, the estimate lags until the season ends. The plain points of the first build (touchdown 7, field goal 3, safety -2) remain only as the fallback for a table without these values.

| Estimator | Per-play correlation | Per-play mean abs. error | Team-games within 2.0 | Team-game mean abs. error |
|---|---|---|---|---|
| Plain points (as first built) | 0.980 | 0.151 | 42.1% | 2.76 |
| Score values from 2024 (as built now) | 0.988 | 0.116 | 84.7% | 1.17 |

## Where the estimate still misses

Plays the estimator counts, grouped; a play can be in several groups. Sorted by each group's share of the total absolute error. Bias is estimate minus official.

| Group | Plays | Correlation | Mean abs. error | Bias | Share of error |
|---|---|---|---|---|---|
| ordinary (none of the above) | 28065 | 0.987 | 0.095 | -0.002 | 66.4% |
| pass | 20864 | 0.990 | 0.118 | -0.001 | 61.2% |
| rush | 13695 | 0.977 | 0.114 | -0.004 | 38.8% |
| last 2 min of a half (late flag) | 4130 | 0.962 | 0.207 | 0.014 | 21.3% |
| touchdown | 1431 | 0.991 | 0.208 | -0.083 | 7.4% |
| 4th down | 928 | 0.990 | 0.297 | 0.126 | 6.9% |
| change of possession (turnover, on downs) | 997 | 0.957 | 0.262 | -0.111 | 6.5% |
| other score (safety) | 10 | 0.333 | 0.349 | -0.107 | 0.1% |

Kicks (not part of offensive EPA or the targets, shown for the record):

| Group | Plays | Correlation | Mean abs. error | Bias | Share of kick error |
|---|---|---|---|---|---|
| punt | 2042 | 0.967 | 0.141 | 0.030 | 49.4% |
| field goal made | 976 | 0.833 | 0.249 | -0.086 | 41.7% |
| kick in the last 2 min of a half | 506 | 0.926 | 0.358 | 0.040 | 31.1% |
| field goal missed or blocked | 162 | 0.905 | 0.319 | -0.188 | 8.9% |

The five team-games furthest apart:

| Game | Team | Estimated | Official (same plays) | Difference |
|---|---|---|---|---|
| 2025_16_LA_SEA | LA | 13.0 | 17.4 | -4.4 |
| 2025_02_DEN_IND | IND | 10.7 | 6.5 | 4.1 |
| 2025_06_DET_KC | DET | 1.6 | 5.6 | -4.0 |
| 2025_01_TEN_DEN | TEN | -22.8 | -18.9 | -3.8 |
| 2025_20_LA_CHI | LA | 0.0 | 3.8 | -3.8 |

## Check on real ESPN data

The rows above are cleaner than what the browser gets. Here the estimator runs on real ESPN summaries of finished 2025 games (`app/src/lib/espn/fixtures/summary-{id}.json`, recorded with `npm run live-fixture`) through the app's own parser, and its team totals are set against the same game's nflverse rows. "ESPN estimate" is what the app would show; "rows estimate" is the estimator on nflverse-derived plays; "official" is nflverse on the plays the estimator counts; "official, usual" is nflverse's usual total; "ESPN, plain points" is the ESPN estimate as first built.

| Game | Team | ESPN plays counted | ESPN estimate | Rows estimate | Official | Official, usual | ESPN, plain points |
|---|---|---|---|---|---|---|---|
| 2025_04_GB_DAL | GB | 77 | 21.2 | 21.2 | 23.3 | 25.5 | 26.6 |
| 2025_04_GB_DAL | DAL | 68 | 22.2 | 22.2 | 21.2 | 20.6 | 26.9 |
| 2025_01_ARI_NO | ARI | 61 | 1.9 | 1.9 | 3.3 | 4.7 | 3.8 |
| 2025_01_ARI_NO | NO | 69 | -1.1 | -1.1 | -2.9 | -3.4 | 0.1 |
| 2025_15_BUF_NE | BUF | 64 | 15.0 | 15.0 | 15.3 | 16.7 | 20.4 |
| 2025_15_BUF_NE | NE | 51 | 13.0 | 13.0 | 11.2 | 10.7 | 17.7 |

5 of 6 ESPN team totals are within 2.0 EPA of the official total on the same plays (mean absolute difference 1.43); with plain points it was 1 of 6 (4.03).
