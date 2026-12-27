import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { passPlay, playerSeasonSchema, playsFileSchema, runPlay, SEASON_TYPES, stripsSchema, type MetricId, type PlaysFile } from "../shared/players.ts";

// Do the play lists add up to the box score? For every player file of a season, compares the
// throws, targets and runs in players/{season}/plays/{id}.json (plus what was left out) with
// his official totals, and lists every difference. Also the largest file, against 150 KB.
//   npx tsx scripts/plays-check.ts [season] [dir, default derived/players] [ids to print in full]

const [season = "2026", dir = "derived/players", ...show] = process.argv.slice(2);
const root = join(resolve(dir), season);
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, path), "utf8"));

type Totals = Partial<Record<MetricId, number>>;
function totals(f: PlaysFile, type: "reg" | "post"): Totals {
  const mine = (p: { game: { seasonType: string } }) => p.game.seasonType === type;
  const sum = <T>(a: T[], v: (x: T) => number) => a.reduce((t, x) => t + v(x), 0);
  const throws = (f.throws?.plays ?? []).map((t) => passPlay(f, t)).filter(mine);
  const targets = (f.targets?.plays ?? []).map((t) => passPlay(f, t)).filter(mine);
  const runs = (f.runs?.plays ?? []).map((t) => runPlay(f, t)).filter(mine);
  const caught = (p: { result: string }) => p.result === "complete" || p.result === "touchdown";
  const left = { throws: f.throws?.leftOut[type], targets: f.targets?.leftOut[type], runs: f.runs?.leftOut[type] };
  return {
    attempts: throws.length + (left.throws?.spikes ?? 0) + (left.throws?.noEpa ?? 0),
    completions: throws.filter(caught).length, passYards: sum(throws, (p) => p.yards),
    passTd: throws.filter((p) => p.result === "touchdown").length, interceptions: throws.filter((p) => p.result === "interception").length,
    targets: targets.length + (left.targets?.noEpa ?? 0), receptions: targets.filter(caught).length, recYards: sum(targets, (p) => p.yards), recTd: targets.filter((p) => p.result === "touchdown").length,
    carries: runs.length + (left.runs?.kneels ?? 0) + (left.runs?.noEpa ?? 0), rushYards: sum(runs, (p) => p.yards), rushTd: runs.filter((p) => p.touchdown).length,
  };
}

const compared = new Map<string, { n: number; off: number }>();
const lines: string[] = [];
let zonesOff = 0;
let kneels = 0;
for (const name of readdirSync(join(root, "players"))) {
  const p = playerSeasonSchema.parse(read(`players/${name}`));
  const f = playsFileSchema.parse(read(`plays/${name}`));
  for (const type of SEASON_TYPES) {
    const box = p[type];
    if (!box) continue;
    const t = totals(f, type);
    const cell = (z: { cells: { att: number }[]; unknown: number } | undefined) => (z ? z.cells.reduce((a, c) => a + c.att, 0) + z.unknown : 0);
    const inType = (list: { plays: { 0: number }[] } | undefined) => (list?.plays ?? []).filter((x) => f.games[x[0]]!.seasonType === type).length;
    if (cell(box.zones.passing) !== inType(f.throws) || cell(box.zones.receiving) !== inType(f.targets)) zonesOff++;
    const off: string[] = [];
    for (const [id, v] of Object.entries(t) as [MetricId, number][]) {
      const official = box.metrics[id] ?? 0;
      const c = compared.get(id) ?? { n: 0, off: 0 };
      if (official !== 0 || v !== 0) c.n++;
      // A kneel-down is counted, not listed, so its yards (0 to -3 each) are the box score's alone.
      const short = v - official;
      if (id === "rushYards" && short > 0 && short <= 3 * (f.runs?.leftOut[type].kneels ?? 0)) kneels++;
      else if (id === "rushYards" && !f.runs && official <= 0) kneels++;
      else if (official !== v) {
        c.off++;
        off.push(`${id} ${v} here, ${official} in the box score`);
      }
      compared.set(id, c);
    }
    if (show.includes(p.id)) console.log(`${p.name} ${type}: ${JSON.stringify(t)} left out ${JSON.stringify([f.throws?.leftOut[type], f.targets?.leftOut[type], f.runs?.leftOut[type]])}`);
    if (off.length) lines.push(`  ${p.name} (${p.id}, ${p.positionGroup}, ${type}): ${off.join("; ")}`);
  }
}
stripsSchema.parse(read("strips.json"));
const sizes = ["strips.json", ...readdirSync(join(root, "plays")).map((n) => `plays/${n}`)].map((n) => [n, statSync(join(root, n)).size] as const).sort((a, b) => b[1] - a[1]);
console.log(`${season}: ${lines.length} player lines differ from the box score; ${kneels} more only by the yards of kneel-downs; ${zonesOff} differ from their zone tables`);
for (const [id, c] of compared) console.log(`  ${id}: ${c.n - c.off} of ${c.n} equal`);
console.log(lines.join("\n"));
console.log(`Files: ${sizes.length}, ${(sizes.reduce((t, s) => t + s[1], 0) / 1e6).toFixed(1)} MB; largest ${sizes.slice(0, 3).map(([n, b]) => `${n} ${(b / 1000).toFixed(0)} KB`).join(", ")}`);
if (sizes[0]![1] > 150_000) process.exitCode = 1;
