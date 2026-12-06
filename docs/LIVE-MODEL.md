# Live EPA: how close the estimate is

Written by `pipeline/live-model/validate.ts` (`npm run ep-validate`); rerun it to refresh. Plan 9.4 says what the estimator is and why; `shared/epa.ts` has its rules.

During a game the app estimates EPA from ESPN's play states with an expected-points lookup table (`data/live/ep-table.json`, `docs/DATA-CONTRACT.md` 8) and labels it "estimated". The next day nflverse's official EPA replaces it. This page measures how far apart the two are, against the targets the plan set before shipping: per-play correlation at least 0.95, and team game totals within 2.0 EPA for at least 90% of team-games.

## Result (2025, run 2026-12-06)

| Measure | Target | Result | Met? |
|---|---|---|---|
| Per-play correlation | 0.95 or more | 0.979 | yes |
| Team-games within 2.0 EPA | 90.0% or more | 42.3% (241 of 570) | **no** |
| Per-play mean absolute error | (none set) | 0.152 EPA | |
| Per-play mean error (estimate minus official) | (none set) | 0.041 EPA | |
| Team-game mean absolute error | (none set) | 2.75 EPA | |

**Not every target is met. The estimator has not been tuned; what to do is Dan's call (plan 9.4: "move to a small regression before shipping").**

How it was measured:

- **Games:** all 285 games of 2025 in nflverse `play_by_play_2025.parquet` (updated 2026-11-28T19:12:15Z), regular season and playoffs.
- **Table:** built the same way as the published one but from 2016 to 2024 only (366374 plays), so 2025 is out of sample. Sample values (early in a half): 1st and 10 at one's own 25 0.91, at midfield 2.14, at the opponent's 20 3.73; 1st and goal at the 1 5.40.
- **Plays:** each nflverse row turned into the play ESPN would send: `start` from the row (`posteam`, `down`, `ydstogo`, `yardline_100`), `end` from the next row with a snap, the score after the play from `total_home_score` and `total_away_score`, and ESPN's play type words from `play_type` and `desc`. Extra-point and two-point rows are dropped and their points carried into the touchdown, as ESPN does; points the defense scores on a try stay a play of their own, as ESPN sends them ("Defensive PAT Conversion", seen in GB at DAL below). The ESPN check below gives the same team totals from ESPN's own plays as from these rows, so the conversion is faithful.
- **Compared:** the plays the estimator counts (passes, including sacks and scrambles, and rushes; not kneels, penalties with no play, or kicks) where nflverse has an `epa`: 34559 plays. 24 nflverse pass or run rows got no estimate (no usable state).
- **Team-games:** a team's estimated total over those plays against nflverse's total over the same plays. Against nflverse's usual offensive total (every row with `pass` or `rush` = 1, which includes plays wiped out by penalties, which the estimator does not count) 42.1% are within 2.0, mean absolute difference 2.80.

## Where the estimate misses

One cause stands out, and it is not the lookup table itself:

- **Touchdowns are worth less in nflverse than 7.** nflverse counts an offensive touchdown as worth about 6.04, not 7: its EPA is that minus the EP before the snap (the median of `ep + epa` on 2016 to 2024 touchdown plays; 5.81 in 2025 itself, perhaps because recent kickoff rules put the ball further up the field after a touchback). It subtracts what the other team is expected to score after the kickoff that follows. `shared/epa.ts` counts 7 ("no allowance for the kickoff that follows, as nflfastR"), which is not what nflfastR does. Every touchdown is overstated by about 1.0, and with two or three a team-game that alone moves the total by 2 to 4. Field goals show the same pattern (see the kicks table) but are not counted in offensive totals.

What the targets would read with touchdowns valued as nflverse does (computed here only; the estimator is **not** changed, that is Dan's call). What is left after that is spread over passes and rushes, with fourth downs and the last two minutes of a half the worst groups (table below).

| Variant | Per-play correlation | Per-play mean abs. error | Team-games within 2.0 | Team-game mean abs. error |
|---|---|---|---|---|
| As built | 0.979 | 0.152 | 42.3% | 2.75 |
| An offensive touchdown worth 6.04 | 0.986 | 0.118 | 81.1% | 1.24 |

By play group, as built:

Plays the estimator counts, grouped; a play can be in several groups. Sorted by each group's share of the total absolute error. Bias is estimate minus official.

| Group | Plays | Correlation | Mean abs. error | Bias | Share of error |
|---|---|---|---|---|---|
| pass | 20864 | 0.984 | 0.155 | 0.045 | 61.9% |
| ordinary (none of the above) | 28063 | 0.987 | 0.095 | -0.002 | 50.9% |
| rush | 13695 | 0.958 | 0.146 | 0.035 | 38.1% |
| touchdown | 1431 | 0.987 | 1.043 | 0.950 | 28.5% |
| last 2 min of a half (late flag) | 4130 | 0.956 | 0.232 | 0.047 | 18.3% |
| 4th down | 928 | 0.985 | 0.395 | 0.239 | 7.0% |
| change of possession (turnover, on downs) | 997 | 0.957 | 0.262 | -0.111 | 5.0% |
| other score (safety) | 13 | -0.858 | 2.628 | -0.434 | 0.7% |

Kicks (not part of offensive EPA or the targets, shown for the record):

| Group | Plays | Correlation | Mean abs. error | Bias | Share of kick error |
|---|---|---|---|---|---|
| field goal made | 976 | 0.729 | 0.871 | 0.800 | 70.3% |
| punt | 2042 | 0.962 | 0.149 | 0.020 | 25.2% |
| kick in the last 2 min of a half | 506 | 0.933 | 0.387 | 0.107 | 16.2% |
| field goal missed or blocked | 162 | 0.912 | 0.335 | -0.205 | 4.5% |

The five team-games furthest apart:

| Game | Team | Estimated | Official (same plays) | Difference |
|---|---|---|---|---|
| 2025_02_CHI_DET | DET | 32.0 | 22.0 | 10.1 |
| 2025_11_TB_BUF | BUF | 21.3 | 12.8 | 8.4 |
| 2025_07_WAS_DAL | DAL | 12.7 | 4.3 | 8.4 |
| 2025_09_NO_LA | LA | 25.1 | 16.7 | 8.4 |
| 2025_15_DET_LA | LA | 21.5 | 13.2 | 8.3 |

## Check on real ESPN data

The rows above are cleaner than what the browser gets. Here the estimator runs on real ESPN summaries of finished 2025 games (`app/src/lib/espn/fixtures/summary-{id}.json`, recorded with `npm run live-fixture`) through the app's own parser, and its team totals are set against the same game's nflverse rows. "ESPN estimate" is what the app would show; "rows estimate" is the estimator on nflverse-derived plays; "official" is nflverse on the plays the estimator counts; "official, usual" is nflverse's usual total; "ESPN, touchdown at 6.04" is the ESPN estimate with the what-if above.

| Game | Team | ESPN plays counted | ESPN estimate | Rows estimate | Official | Official, usual | ESPN, touchdown at 6.04 |
|---|---|---|---|---|---|---|---|
| 2025_04_GB_DAL | GB | 77 | 26.6 | 26.6 | 23.3 | 25.5 | 21.8 |
| 2025_04_GB_DAL | DAL | 68 | 26.9 | 26.9 | 21.2 | 20.6 | 22.1 |
| 2025_01_ARI_NO | ARI | 61 | 3.8 | 3.8 | 3.3 | 4.7 | 1.9 |
| 2025_01_ARI_NO | NO | 69 | 0.1 | 0.1 | -2.9 | -3.4 | -0.9 |
| 2025_15_BUF_NE | BUF | 64 | 20.4 | 20.4 | 15.3 | 16.7 | 15.6 |
| 2025_15_BUF_NE | NE | 51 | 17.7 | 17.7 | 11.2 | 10.7 | 13.8 |

As built, 1 of 6 ESPN team totals are within 2.0 EPA of the official total on the same plays (mean absolute difference 4.03); with touchdowns at 6.04, 4 of 6 (mean absolute difference 1.46).
