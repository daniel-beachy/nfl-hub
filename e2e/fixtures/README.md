# Browser test fixtures

Real files copied unchanged from the live site on 2026-11-15, served under `/data/` by `e2e/data.ts`:

- `data/season/2026/series.json` and `weekly.json` from https://daniel-beachy.github.io/nfl-hub/data/season/2026/
- `data/status.json` from https://daniel-beachy.github.io/nfl-hub/data/status.json

- `data/live/official/2025/{401772718,401772795,401772921}.json`: official EPA files written by `npm run official-epa -- --seasons 2025` on 2026-12-14 (pipeline output, as the live site will serve them), for the three 2025 ESPN summaries in `app/src/lib/espn/fixtures/`. `401772873.json` was added on 2026-12-28 from the `derived` branch, for a game lost on a failed two-point pass.

Never hand-edit values here. A test that needs different data (a missing source, say) changes the JSON in flight through `serveFixtures(page, edit)`. To refresh, copy newer files from the live site; tests that name a team or source may need updating.

- `data/players/`: player analytics written by `npm run players`, last copied on 2026-12-27 after the QA fixes (pipeline output, as the live site serves it; `docs/DATA-CONTRACT.md` 10): the whole `index.json`, 2025's `leaders.json` and `league.json`, nine 2025 player files (QB Matthew Stafford `00-0026498` and Josh Allen `00-0034857`, RB Jonathan Taylor `00-0036223` and Christian McCaffrey `00-0033280`, WR Puka Nacua `00-0039075`, Ja'Marr Chase `00-0036900` and Davante Adams `00-0031381`, TE Trey McBride `00-0037744` and Travis Kelce `00-0030506`) and three team files (LA, KC, IND). Enough for the Players pages' browser tests (M3-3 to M3-5); the full data is on the `derived` branch (`scripts/players-data.sh`, `docs/PLAYERS-DATA.md`).
- `data/players/2025/plays/`: the play lists of six of those players (Josh Allen's and Ja'Marr Chase's added on 2026-12-27 for comparing) and of the three teams, copied from the `derived` branch.
