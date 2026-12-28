# Player data: where it lives and how a cloud session gets it

Written 2026-12-20 with M3-1, for the sessions building M3-2 to M3-5 (the Players pages), most of them cloud runs that cannot download nflverse releases (GitHub blocks other people's repos there; this repo and ESPN work).

## The short version

You never need nflverse. Everything the Players pages need is already built from it, every day, by the daily workflow on GitHub Actions (which can reach nflverse), and published in this repo:

| What | Where | Size | Use it for |
|---|---|---|---|
| **Fixtures** (real files, one season) | `e2e/fixtures/data/players/` on `main` | 1.2 MB, 15 files | Playwright tests and building pages: always there, no network |
| **Everything** (2020 to today) | `players/` on this repo's `derived` branch | about 80 MB, about 9,000 files | Checking pages against every season, team and player |
| Same, as the site serves it | `https://daniel-beachy.github.io/nfl-hub/data/players/...` | | The app in production reads `./data/players/...` |

The file shapes are in `docs/DATA-CONTRACT.md` section 10, and the zod schemas and the metric catalog (labels, units, which way is better, one-sentence descriptions for explainers) in `shared/players.ts`. Load files in the app with `loadData("players/...", schema)` like every other page.

## Getting the full data in a cloud session

```bash
scripts/players-data.sh
```

It runs `git fetch --depth 1 origin derived` and unpacks the branch's `players/` folder into `derived/players/` (gitignored), the same place `npm run players` writes on a Mac. It only needs read access to this repo's own remote.

To see the real data in the app:

```bash
npm run build
```

```bash
scripts/players-data.sh dist/data
```

```bash
npm run preview
```

If the fetch is refused, try `https://raw.githubusercontent.com/daniel-beachy/nfl-hub/derived/players/index.json` (the repo is public), then the live site URL above. If none is reachable, build and test against the fixtures; they are real pipeline output, and `serveFixtures(page, edit)` in `e2e/data.ts` can change a file in flight for a test (no qualified players, a missing NGS block, a playoff table).

## What not to do

- **Do not run `npm run players` in the cloud.** It downloads nflverse and will fail. It also is not needed: the workflow runs it twice a day.
- **Do not commit the full data to `main`.** It is reproducible (plan 5.3) and 80 MB; it lives on `derived`. Add to the fixtures only what a test needs, copied unchanged.
- **Do not hand-edit fixture values.** Change them in flight in the test.

## If a page needs something the files do not have

The pipeline can only be changed and checked where nflverse downloads work: on the Mac, or by pushing and letting the workflow run. A cloud session can still change it:

1. Change `pipeline/players/build.ts` and `shared/players.ts`, with a unit test in `pipeline/players/build.test.ts` (synthetic rows, no downloads), and run `npm run check`.
2. Push to `main`. The workflow's `nflverse` job runs `npm run players` on the real files and publishes them to `derived` (about 15 minutes after the push; a run already in progress delays it). Then `scripts/players-data.sh` brings them down.
3. If the step fails, `status.json` shows the `players` stage as `error`, a `pipeline-broken` issue opens with the log link, and every season keeps its previous files.

If that is too slow or risky for the change, leave a note in `~/brain/ideas/nfl-hub/inbox.md` for a Mac session instead and build the page so it hides what is missing (a metric that is absent is never shown, as everywhere in the app).

## Things worth knowing before building on it

- **Metrics are absent, not null.** A WR file has no passing metrics unless he threw. NGS season values exist only for players NGS qualified (about 40 QBs a season); PFR values are regular season only; FTN starts in 2022. Read `leaders.json`'s `available` for what a season has. Hide what is absent; never show an empty column or "not available".
- **Percentiles** are for qualified players in the regular season only (`percentiles` is null otherwise) and are oriented so 100 is best: the share of the others he beats, equals not counted. For neutral metrics (`higherIsBetter: null`, such as aDOT) 100 is just the highest.
- **The leaders table lists everyone**; `qualified` and `qualify` (the bar applied this season, scaled by weeks played) are there for a threshold toggle. `averages` per position group are the scatter crosshairs. They are rounded like the metric itself (15.3 touchdowns is 15), so the pages work them out from the rows instead (`averageOf` in `app/src/features/players/leaders.ts`).
- **Zones:** 12 passing cells (always in order, behind-left first) and 7 rushing gaps (left end first), each with its own numbers and the league's for the same cell. `league.json` has the league tables alone. A zone table is absent when the player had no play of that kind.
- **Play lists** (`plays/{id}.json`, `plays/team-{team}.json`) hold every throw, target and run, for the fields. Load one only when a field is shown, and read its tuples with `passPlay` and `runPlay`.
- **Team files** give each player's numbers for that team only (a traded player shows up on both teams) and leave out NGS, PFR and FTN metrics, which have no team split. For those, open the player's own file.
- **2026 is in progress.** `throughWeek` says how far; the qualifying bar scales with it. The current season changes every day; past seasons change only when nflverse corrects something.
- **Headshots** are URLs on `static.www.nfl.com`; some players have none (`headshot: null`).
- **Weekly lines** carry the subset of metrics marked `weekly` in the catalog, one line per game he played: one with snaps and no statistic has only the snap numbers.
- **Checked:** box score totals and games played match ESPN for 24 player-seasons (`docs/qa/2026-12-20-M3-1-players.md`).
