import { AWARD_MARKETS, type AwardMarket, type SourceId, type TeamMetric } from "../../shared/ids.ts";
import type { Issue, Snapshot, SourceBlock } from "../../shared/snapshot.ts";
import { TEAM_IDS, type TeamId } from "../../shared/teams.ts";

// Settled teams across sources (docs/DATA-CONTRACT.md 2.2 step 10). Once a team is eliminated
// or has clinched, sportsbooks pull it from that market: DraftKings and Bovada dropped
// eliminated teams from every market, and clinched ones from division and playoffs, in
// December 2026. The book's own block cannot tell that from a broken parse, so the other
// sources captured the same day decide. A market that is decided for every team (the divisions
// after week 18, an award once it is given) goes from the book altogether; the same rule covers
// that. Pure; capture.ts applies it once every source is in.

/** Sources that keep settled markets (as 0 or 1) or forecast every team, in this order. */
export const REFERENCE_SOURCES: readonly SourceId[] = ["espn-fpi", "kalshi", "polymarket"];
/**
 * A team every reference has at or below this is out; at or above SETTLED_IN, in. In is 95%,
 * not 98%: prediction markets keep a margin on a near-lock (KC at Kalshi 0.975 and Polymarket
 * 0.9685 to make the playoffs on 2026-12-14, with FPI at 1) while the books have already pulled
 * it, so 98% left DraftKings partial for days (issue #8). Out stays at 2%: live long shots sit
 * at 3 to 4% (DET and MIN to win the Super Bowl on 2026-12-15), and they are not eliminated.
 */
export const SETTLED_OUT = 0.02;
export const SETTLED_IN = 0.95;

type ProbabilityMetric = Exclude<TeamMetric, "wins">;
const isProbabilityMetric = (m: string | undefined): m is ProbabilityMetric =>
  m === "superBowl" || m === "conference" || m === "division" || m === "playoffs" || m === "seed1";

/**
 * 1 when every reference that has the team's value is at SETTLED_IN or above, 0 when every one is
 * at SETTLED_OUT or below, otherwise (or with no reference value at all) undefined.
 */
export function settledBy(references: readonly SourceBlock[], metric: ProbabilityMetric, team: TeamId): 0 | 1 | undefined {
  const values = references.map((r) => r.teams[team]?.[metric]).filter((v): v is number => v !== undefined);
  if (values.length === 0) return undefined;
  if (values.every((v) => v <= SETTLED_OUT)) return 0;
  if (values.every((v) => v >= SETTLED_IN)) return 1;
  return undefined;
}

const isAward = (m: string | undefined): m is AwardMarket => (AWARD_MARKETS as readonly string[]).includes(m ?? "");

/** Whether an award is as good as given: every reference that lists it (one at least) has someone at SETTLED_IN or above. */
export function awardDecided(references: readonly SourceBlock[], market: AwardMarket): boolean {
  const boards = references.flatMap((r) => (r.awards[market]?.length ? [r.awards[market]] : []));
  return boards.length > 0 && boards.every((list) => list.some((c) => c.prob >= SETTLED_IN));
}

/**
 * The block with each `team-coverage` and `market-missing` issue checked against the references: an issue whose
 * missing teams are all settled is dropped, and `raw["{metric}Settled.{TEAM}"]` records 1 (in)
 * or 0 (out) for each; an issue with any unsettled team stays and names them. Status and error
 * are recomputed from what is left. Values and coverage are never changed: nothing is invented.
 */
export function settleCoverage(block: SourceBlock, references: readonly SourceBlock[]): SourceBlock {
  const checked = (i: Issue) => i.kind === "team-coverage" || i.kind === "market-missing";
  if (block.status !== "partial" || !block.issues.some(checked)) return block;
  const raw = { ...block.raw };
  const issues: Issue[] = [];
  for (const issue of block.issues) {
    const metric = issue.detail;
    if (issue.kind === "market-missing" && isAward(metric) && awardDecided(references, metric)) continue;
    if (!checked(issue) || !isProbabilityMetric(metric)) {
      issues.push(issue);
      continue;
    }
    const missing = TEAM_IDS.filter((t) => block.teams[t]?.[metric] === undefined);
    // Teams finalize already settled from the source's own values (step 5a) count as settled.
    const own = (t: TeamId) => block.raw[`${metric}Settled.${t}`] as 0 | 1 | undefined;
    const settled = new Map<TeamId, 0 | 1>();
    const open: TeamId[] = [];
    for (const t of missing) {
      const s = own(t) ?? settledBy(references, metric, t);
      if (s === undefined) open.push(t);
      else settled.set(t, s);
    }
    if (open.length === 0) {
      for (const [t, s] of settled) raw[`${metric}Settled.${t}`] = s;
      continue;
    }
    // The whole market is gone while teams are still in it: that is a failure, and it already says so.
    if (issue.kind === "market-missing") {
      issues.push(issue);
      continue;
    }
    const note = settled.size > 0 ? `; ${settled.size} more missing but settled` : "";
    issues.push({ ...issue, message: `${metric} has ${TEAM_IDS.length - missing.length} of ${TEAM_IDS.length} teams; missing and not settled: ${open.join(", ")}${note}` });
  }
  const status = issues.length === 0 ? "ok" : "partial";
  return { ...block, status, error: status === "ok" ? null : issues[0]!, issues, raw };
}

/** `settleCoverage` on every partial block of a snapshot, with the other reference blocks. */
export function settleSnapshot(sources: Snapshot["sources"]): Snapshot["sources"] {
  const out: Snapshot["sources"] = { ...sources };
  for (const [id, block] of Object.entries(sources) as [SourceId, SourceBlock][]) {
    const references = REFERENCE_SOURCES.filter((r) => r !== id)
      .map((r) => sources[r])
      .filter((b): b is SourceBlock => b !== undefined && b.status !== "error");
    out[id] = settleCoverage(block, references);
  }
  return out;
}
