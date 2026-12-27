# Cruise log

Newest last. One line per event: `YYYY-MM-DD HH:MM UTC | lock, done or blocked | item | note`.

## Log

2026-12-27 09:06 UTC | lock | P1
2026-12-27 09:31 UTC | done | P1 | Play lists for every player and team, and strips.json, live for 2020 on. Five players match the box score with every difference explained (docs/qa/2026-12-27-P1-plays.md). strips.json for 2022 was 0.6 KB over 150 KB; the fix went out with P3. Not explained: two or three players a season differ by one target.
2026-12-27 09:31 UTC | done | P2 | Field, tilted and overhead, on the style guide with turning, tapping, stepping, filters and league shading. Looked at 1440, 1024 and 360 px in both themes. A turn takes 3.8 ms of script a frame; 60 a second on the phone size here, 30 at 1440 px on this machine without a graphics card. Not tried on a real phone or in Safari.
2026-12-27 09:31 UTC | done | P3 | Side view for throws and runs, and the small size for table rows, on the style guide. Not tried on a real phone or in Safari.
2026-12-27 09:31 UTC | lock | P4
2026-12-27 09:38 UTC | done | P4 | Player page at #/players/{id}: season and playoffs, headline numbers with percentile bars, every number, and the field with down, red zone and week filters, all in the address. For a QB, RB, WR and TE every number equals leaders.json (e2e/players.spec.ts). Looked at 1440, 1024 and 360 px in both themes, with a playoff season and a traded player. #/players has no list yet (P7), so pages open by direct link only. The strips.json fix from P1 is live in the data: 140 to 147 KB. Not tried on a real phone or in Safari. Subagents: none
2026-12-27 10:06 UTC | lock | P5
2026-12-27 10:19 UTC | done | P5 | Player page, second half: play list tied to the field, Play the season with a slider, week by week, and comparing with one other player (side view first, all three views, one scale). A5: 42,437 weekly lines since 2020 have the right team, 138 traded player-seasons; same names told apart by position and team; nobody in the data changed position group, so that part had no case. A6: tested without NGS and FTN, alone and compared. A9: same width, height and scale on both sides (e2e/players-compare.spec.ts). Looked at 1440, 1024 and 375 px, dark and light. Known: in 9 player-seasons the weekly files leave out yards from a lateral in a week with no carry or target, so those weeks show none. One Live delay test failed once under load and then passed 17 times in a row; that code was not touched. Not tried on a real phone or in Safari. Subagents: none
2026-12-27 10:19 UTC | lock | P6
2026-12-27 10:25 UTC | done | P6 | Team page at #/players/team/{id}, linked both ways with the player pages: quarterbacks with the weeks each threw, runners and receivers side by side, shares, and the team's field with one man picked out. A8: LA, KC and IND (three quarterbacks in 2025) match the team files man by man and shares add up to 100% (e2e/players-team.spec.ts); also looked at CIN, CLE and JAX. Looked at 1440, 1024, 375 and 360 px across dark and light. #/players itself is still a placeholder (P7). Not tried on a real phone or in Safari. Subagents: none
2026-12-27 11:06 UTC | lock | P7
2026-12-27 11:18 UTC | done | P7 | Leaders table at #/players: position tabs, sets of columns, any column sorts, Qualified or All, a strip in each qualified row, all in the address. A4 and A7 (table part): every column of every set sorts both ways with the numbers of leaders.json at all four positions, averages worked out again (e2e/players-leaders.spec.ts); every season and playoff table since 2020 opened with the right number of rows. Averages in leaders.json are rounded like the metric, so the page works them out itself. On a phone size slowed four times the qualified receivers scroll at about 55 frames a second, all 241 with 29 columns at about 40. Looked at 1440, 1024, 375 and 360 px across dark and light. Not tried on a real phone or in Safari. Subagents: none
2026-12-27 11:18 UTC | lock | P8

## For the owner

- 2026-12-27, all items: merged `claude/wip-` branches can't be deleted from here (the git server answers 403). An item logged `done` is finished even if its branch still exists. They can be deleted on GitHub's branches page.
- 2026-12-27, P2: the league comparison shades the 12 zones by how often he throws there, or by EPA, against the league. The plan didn't say which numbers. To change them, edit `zoneDifference` in `app/src/ui/field/model.ts`.
- 2026-12-27, P3: runs are only ever drawn from the side, and runs over 40 yards stand at the edge with their length beside them, so one long run doesn't squeeze the rest. To show them in place, raise `RUN_EXTENT` in `app/src/ui/field/strips.ts`.
- 2026-12-27, P4: the numbers each position leads with are my choice. To change them, edit `HEADLINE` in `app/src/features/players/headline.ts`.
- 2026-12-27, P5: "Compare with" offers quarterbacks only for a quarterback, and running backs, receivers and tight ends for each other, always in the same season. A comparison lists only numbers both players have. To allow any pair, change `comparable` in `app/src/features/players/search.ts`.
- 2026-12-27, P6: target and run shares on a team's page are of the whole season, so they add up to 100%. The share on a player's own page counts only the games he played, so the two differ, and the page says so. To use the player's own figure there too, read `targetShare` and `carryShare` in `app/src/features/players/team.ts`.
- 2026-12-27, P6: on a phone the tables have no "Show" button, for lack of room; the "Player" list above the field does the same.
- 2026-12-27, P7: each position opens sorted by the first number its players' pages lead with (EPA per dropback, rushing yards, receiving yards). To change that, reorder `HEADLINE` in `app/src/features/players/headline.ts`.
- 2026-12-27, P7: the drawings are only there for qualified players, because `strips.json` holds no others. The players short of the bar are marked "few plays".
