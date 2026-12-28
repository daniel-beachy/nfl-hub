# Bugs found by the extra hunt (Z1, 2026-12-28)

Draft, still being checked. Paths are under `app/src/` unless they start with `pipeline/` or `shared/`.

- Live: players with a longer short name ("Bi.Robinson", "Bri.Thomas", "Mi.Wilson") get no EPA while it is estimated (`features/live/analysis.ts`, `shortNames`).
- Live: drives of 2020 to 2024 drawn wrong when ESPN's yards to the end zone disagree with its own spot in words (`lib/espn/game.ts`, `toSpot`).
- Live: in Pro Bowl week the slate says ESPN isn't responding (`lib/espn/feed.ts`).
- Season: several equal labels on the axis when a team with a tiny chance is isolated (`ui/chart/TimeSeriesChart.tsx`).
