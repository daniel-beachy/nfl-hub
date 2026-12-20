import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { z } from "zod";
import { playerIndexSchema, playerSeasonSchema, type MetricId, type PlayerSeason } from "../shared/players.ts";
import { isMain, parseArgs, REPO_ROOT, writeFileAtomic } from "../pipeline/lib/files.ts";
import { createHttp } from "../pipeline/lib/http.ts";

// Spot checks for the players stage (M3-1): our regular-season numbers for five players per
// position against ESPN's own season totals (the athlete stats API behind espn.com's player
// pages), written as a Markdown report.
//   npm run players -- --out tmp/players-check
//   npx tsx scripts/players-spot-check.ts --data tmp/players-check --out docs/qa/2026-12-20-M3-1-players.md
// ESPN is a separate provider from nflverse, so agreement here means the box score totals and
// games played are right, not just consistent with themselves.

const PICKS: Record<string, { season: number; names: string[] }[]> = {
  QB: [{ season: 2025, names: ["Josh Allen", "Matthew Stafford", "Patrick Mahomes", "Jalen Hurts", "Drake Maye"] }, { season: 2020, names: ["Aaron Rodgers"] }],
  RB: [{ season: 2025, names: ["Jonathan Taylor", "Saquon Barkley", "Bijan Robinson", "Derrick Henry", "Christian McCaffrey"] }, { season: 2020, names: ["Derrick Henry"] }],
  WR: [{ season: 2025, names: ["Puka Nacua", "Ja'Marr Chase", "Justin Jefferson", "CeeDee Lamb", "Amon-Ra St. Brown"] }, { season: 2020, names: ["Davante Adams"] }],
  TE: [{ season: 2025, names: ["Trey McBride", "George Kittle", "Travis Kelce", "Brock Bowers", "Sam LaPorta"] }, { season: 2020, names: ["Travis Kelce"] }],
};

/** Our metric and ESPN's (category, stat name) for it. */
const CHECKS: Record<string, [MetricId, string, string][]> = {
  QB: [
    ["games", "passing", "gamesPlayed"], ["completions", "passing", "completions"], ["attempts", "passing", "passingAttempts"], ["passYards", "passing", "passingYards"],
    ["passTd", "passing", "passingTouchdowns"], ["interceptions", "passing", "interceptions"], ["sacks", "passing", "sacks"], ["passerRating", "passing", "QBRating"],
    ["carries", "rushing", "rushingAttempts"], ["rushYards", "rushing", "rushingYards"], ["rushTd", "rushing", "rushingTouchdowns"],
  ],
  RB: [
    ["games", "rushing", "gamesPlayed"], ["carries", "rushing", "rushingAttempts"], ["rushYards", "rushing", "rushingYards"], ["rushTd", "rushing", "rushingTouchdowns"],
    ["rushFirstDowns", "rushing", "rushingFirstDowns"], ["targets", "receiving", "receivingTargets"], ["receptions", "receiving", "receptions"], ["recYards", "receiving", "receivingYards"], ["recTd", "receiving", "receivingTouchdowns"],
  ],
  WR: [
    ["games", "receiving", "gamesPlayed"], ["targets", "receiving", "receivingTargets"], ["receptions", "receiving", "receptions"], ["recYards", "receiving", "receivingYards"],
    ["recTd", "receiving", "receivingTouchdowns"], ["recFirstDowns", "receiving", "receivingFirstDowns"],
  ],
};
CHECKS.TE = CHECKS.WR!;

const espnStats = z.object({
  categories: z.array(z.object({
    name: z.string(),
    names: z.array(z.string()),
    statistics: z.array(z.object({ season: z.object({ year: z.number() }), stats: z.array(z.string()) })),
  })),
});

const parseNum = (s: string) => Number(s.replace(/,/g, ""));

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const data = join(resolve(REPO_ROOT, typeof args.data === "string" ? args.data : "derived"), "players");
  const outPath = resolve(REPO_ROOT, typeof args.out === "string" ? args.out : "tmp/players-spot-check.md");
  const index = playerIndexSchema.parse(JSON.parse(readFileSync(join(data, "index.json"), "utf8")));
  const http = createHttp();
  const lines: string[] = [];
  let total = 0;
  let mismatched = 0;
  for (const [pos, groups] of Object.entries(PICKS)) {
    lines.push(`### ${pos}`, "", "| Player | Season | " + CHECKS[pos]!.map(([id]) => id).join(" | ") + " |", "|---|---|" + CHECKS[pos]!.map(() => "---").join("|") + "|");
    for (const { season, names } of groups) {
      for (const name of names) {
        const entry = index.players.find((p) => p.name === name && p.positionGroup === pos && p.seasons[String(season)]);
        if (!entry) throw new Error(`${name} (${pos}) has no ${season} file`);
        if (!entry.espnId) throw new Error(`${name} has no ESPN id`);
        const file: PlayerSeason = playerSeasonSchema.parse(JSON.parse(readFileSync(join(data, String(season), "players", `${entry.id}.json`), "utf8")));
        const espn = espnStats.parse(await http.getJson(`https://site.web.api.espn.com/apis/common/v3/sports/football/nfl/athletes/${entry.espnId}/stats`));
        const cells: string[] = [];
        for (const [metric, cat, stat] of CHECKS[pos]!) {
          const ours = file.reg?.metrics[metric] ?? 0;
          const c = espn.categories.find((x) => x.name === cat);
          // A traded player has one row per team: sum counts, and games, across rows.
          const rows = c?.statistics.filter((s) => s.season.year === season) ?? [];
          const at = c?.names.indexOf(stat) ?? -1;
          let theirs: number | null = rows.length && at >= 0 ? rows.reduce((t, r) => t + parseNum(r.stats[at] ?? "0"), 0) : null;
          if (theirs !== null && rows.length > 1 && metric === "passerRating") theirs = null;
          if (theirs === null && (cat !== "passing" || pos !== "QB")) theirs = 0; // no row: none recorded (an RB with no catches)
          total++;
          const ok = theirs !== null && Math.abs(ours - theirs) <= (metric === "passerRating" ? 0.1 : 0);
          if (!ok) mismatched++;
          cells.push(ok ? String(ours) : `**${ours} vs ${theirs ?? "none"}**`);
        }
        lines.push(`| ${name} (${file.reg?.team ?? "?"}) | ${season} | ${cells.join(" | ")} |`);
      }
    }
    lines.push("");
  }
  const header = [
    `## ESPN comparison (${new Date().toISOString().slice(0, 10)})`,
    "",
    `Regular-season totals from our player files against ESPN's season totals (\`site.web.api.espn.com/apis/common/v3/sports/football/nfl/athletes/{espnId}/stats\`). A plain number matched exactly (passer rating within 0.1); **bold** shows ours vs ESPN's. ${total - mismatched} of ${total} values match.`,
    "",
  ];
  writeFileAtomic(outPath, `${[...header, ...lines].join("\n")}\n`);
  console.log(`${total - mismatched} of ${total} match; wrote ${outPath}`);
}
