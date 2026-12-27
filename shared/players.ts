import { z } from "zod";
import { isoDateTime, teamId } from "./snapshot.ts";

// Player analytics (plan 10.1, M3-1): every file under data/players/, built daily by
// pipeline/players/stage.ts from nflverse, for seasons 2020 on. docs/DATA-CONTRACT.md 10
// documents the files; this module is the single definition of what each metric means,
// so the Players pages (M3-2 to M3-5) can label, sort and explain them from here.
//
//   players/index.json                     every player, with team by season
//   players/{season}/leaders.json          one row per player, all season metrics
//   players/{season}/league.json           league zone tables (the Field's baseline)
//   players/{season}/players/{id}.json     weekly lines, metrics, percentiles, zones
//   players/{season}/teams/{team}.json     the team's players and team zone tables
//   players/{season}/plays/{id}.json       a player's throws, targets and runs, one tuple a play
//   players/{season}/plays/team-{team}.json  the team's throws and runs, the same shape
//   players/{season}/strips.json           counts per yard for each qualified player (Leaders)

export const PLAYERS_SCHEMA_VERSION = 1;
export const FIRST_PLAYER_SEASON = 2020;

export const POSITION_GROUPS = ["QB", "RB", "WR", "TE"] as const;
export type PositionGroup = (typeof POSITION_GROUPS)[number];
export const positionGroup = z.enum(POSITION_GROUPS);

export const SEASON_TYPES = ["reg", "post"] as const;
export type SeasonType = (typeof SEASON_TYPES)[number];

/**
 * Where a metric comes from. `box` is nflverse `stats_player` (official box score totals);
 * `pbp` is computed from nflverse play-by-play; `ngs` is Next Gen Stats; `pfr` is Pro Football
 * Reference's advanced stats (regular season only); `ftn` is FTN charting (2022 on); `snaps`
 * is the snap counts file.
 */
export type MetricSource = "box" | "pbp" | "ngs" | "pfr" | "ftn" | "snaps";

/**
 * How a value is stored. `fraction` is 0 to 1 (show as a percentage); `points` is already in
 * percentage points (CPOE: +3.2 means 3.2 points above expected); `epa` is expected points.
 */
export type MetricUnit = "count" | "fraction" | "points" | "yards" | "epa" | "seconds" | "rating";

export type MetricGroup = "usage" | "passing" | "rushing" | "receiving";

export interface MetricDef {
  id: string;
  label: string;
  /** For table headers and axis labels. */
  short: string;
  group: MetricGroup;
  source: MetricSource;
  unit: MetricUnit;
  decimals: number;
  /** True: more is better; false: less is better (sack rate); null: neither (aDOT). */
  higherIsBetter: boolean | null;
  /** Position groups for which this is a headline metric (all players may have it). */
  positions: readonly PositionGroup[];
  /** Also in each weekly line. */
  weekly?: boolean;
  /** Only for the regular season (PFR publishes season totals for it alone). */
  regOnly?: boolean;
  /** First season with data (FTN charting starts in 2022). */
  since?: number;
  /** One plain sentence: what it is and how it is worked out. */
  description: string;
}

const Q = ["QB"] as const;
const R = ["RB"] as const;
const QR = ["QB", "RB"] as const;
const REC = ["WR", "TE"] as const;
const RREC = ["RB", "WR", "TE"] as const;
const ALL = POSITION_GROUPS;

/**
 * Every metric the files may carry, in display order within each group. Definitions used
 * throughout: a dropback is a pass play by the quarterback, counting sacks and scrambles; a
 * designed run is a run that is not a scramble or a kneel; a target is a pass aimed at a
 * player, sacks excluded; success means the play's EPA was above zero. Two-point tries and
 * plays wiped out by penalties are never counted in play-by-play metrics.
 */
export const METRICS = [
  // Usage
  { id: "games", label: "Games played", short: "G", group: "usage", source: "box", unit: "count", decimals: 0, higherIsBetter: true, positions: ALL, description: "Games in which he played an offensive snap or recorded a statistic." },
  { id: "snapShare", label: "Snap share", short: "Snap%", group: "usage", source: "snaps", unit: "fraction", decimals: 3, higherIsBetter: true, positions: ALL, weekly: true, description: "Share of his team's offensive snaps he was on the field for, in the games he played." },
  { id: "offenseSnaps", label: "Offensive snaps", short: "Snaps", group: "usage", source: "snaps", unit: "count", decimals: 0, higherIsBetter: true, positions: ALL, weekly: true, description: "Offensive snaps played." },
  { id: "epaTotal", label: "Total EPA", short: "EPA", group: "usage", source: "pbp", unit: "epa", decimals: 1, higherIsBetter: true, positions: ALL, weekly: true, description: "Expected points added on all his dropbacks, designed runs and targets." },

  // Passing
  { id: "dropbacks", label: "Dropbacks", short: "DB", group: "passing", source: "pbp", unit: "count", decimals: 0, higherIsBetter: true, positions: Q, weekly: true, description: "Pass plays, counting sacks and scrambles." },
  { id: "attempts", label: "Pass attempts", short: "Att", group: "passing", source: "box", unit: "count", decimals: 0, higherIsBetter: true, positions: Q, weekly: true, description: "Passes thrown." },
  { id: "completions", label: "Completions", short: "Cmp", group: "passing", source: "box", unit: "count", decimals: 0, higherIsBetter: true, positions: Q, weekly: true, description: "Passes caught." },
  { id: "passYards", label: "Passing yards", short: "Yds", group: "passing", source: "box", unit: "yards", decimals: 0, higherIsBetter: true, positions: Q, weekly: true, description: "Yards gained on completed passes." },
  { id: "passTd", label: "Passing TDs", short: "TD", group: "passing", source: "box", unit: "count", decimals: 0, higherIsBetter: true, positions: Q, weekly: true, description: "Touchdown passes." },
  { id: "interceptions", label: "Interceptions", short: "Int", group: "passing", source: "box", unit: "count", decimals: 0, higherIsBetter: false, positions: Q, weekly: true, description: "Passes intercepted." },
  { id: "sacks", label: "Sacks taken", short: "Sk", group: "passing", source: "box", unit: "count", decimals: 0, higherIsBetter: false, positions: Q, weekly: true, description: "Times sacked." },
  { id: "sackYards", label: "Sack yards lost", short: "SkYds", group: "passing", source: "box", unit: "yards", decimals: 0, higherIsBetter: false, positions: Q, description: "Yards lost to sacks." },
  { id: "compPct", label: "Completion rate", short: "Cmp%", group: "passing", source: "box", unit: "fraction", decimals: 3, higherIsBetter: true, positions: Q, weekly: true, description: "Completions divided by attempts." },
  { id: "yardsPerAttempt", label: "Yards per attempt", short: "Y/A", group: "passing", source: "box", unit: "yards", decimals: 1, higherIsBetter: true, positions: Q, description: "Passing yards divided by attempts." },
  { id: "anyPerAttempt", label: "Adjusted net yards per attempt", short: "ANY/A", group: "passing", source: "box", unit: "yards", decimals: 2, higherIsBetter: true, positions: Q, description: "(Passing yards + 20 per TD - 45 per interception - sack yards) divided by (attempts + sacks)." },
  { id: "passerRating", label: "Passer rating", short: "Rate", group: "passing", source: "box", unit: "rating", decimals: 1, higherIsBetter: true, positions: Q, weekly: true, description: "The NFL's passer rating, from completions, yards, touchdowns and interceptions per attempt." },
  { id: "tdRate", label: "Touchdown rate", short: "TD%", group: "passing", source: "box", unit: "fraction", decimals: 3, higherIsBetter: true, positions: Q, description: "Touchdown passes divided by attempts." },
  { id: "intRate", label: "Interception rate", short: "Int%", group: "passing", source: "box", unit: "fraction", decimals: 3, higherIsBetter: false, positions: Q, description: "Interceptions divided by attempts." },
  { id: "sackRate", label: "Sack rate", short: "Sk%", group: "passing", source: "box", unit: "fraction", decimals: 3, higherIsBetter: false, positions: Q, description: "Sacks divided by attempts plus sacks." },
  { id: "passEpa", label: "Dropback EPA", short: "DB EPA", group: "passing", source: "pbp", unit: "epa", decimals: 1, higherIsBetter: true, positions: Q, weekly: true, description: "Expected points added on his dropbacks, credited to the quarterback (nflverse's qb_epa)." },
  { id: "epaPerDropback", label: "EPA per dropback", short: "EPA/DB", group: "passing", source: "pbp", unit: "epa", decimals: 3, higherIsBetter: true, positions: Q, weekly: true, description: "Dropback EPA divided by dropbacks." },
  { id: "dropbackSuccess", label: "Dropback success rate", short: "DB Succ%", group: "passing", source: "pbp", unit: "fraction", decimals: 3, higherIsBetter: true, positions: Q, weekly: true, description: "Share of dropbacks with positive EPA." },
  { id: "cpoe", label: "Completion % over expected", short: "CPOE", group: "passing", source: "pbp", unit: "points", decimals: 1, higherIsBetter: true, positions: Q, weekly: true, description: "Completion rate minus the rate nflverse's model expects from each throw's depth, location and situation, in percentage points." },
  { id: "adot", label: "Average depth of target", short: "aDOT", group: "passing", source: "pbp", unit: "yards", decimals: 1, higherIsBetter: null, positions: Q, weekly: true, description: "Average air yards of the passes he aimed at someone: how far past the line of scrimmage they were thrown. Throwaways are left out." },
  { id: "deepRate", label: "Deep pass rate", short: "Deep%", group: "passing", source: "pbp", unit: "fraction", decimals: 3, higherIsBetter: null, positions: Q, description: "Share of passes thrown 20 or more yards past the line." },
  { id: "scrambles", label: "Scrambles", short: "Scr", group: "passing", source: "pbp", unit: "count", decimals: 0, higherIsBetter: null, positions: Q, description: "Dropbacks on which he ran instead of throwing." },
  { id: "scrambleYards", label: "Scramble yards", short: "ScrYds", group: "passing", source: "pbp", unit: "yards", decimals: 0, higherIsBetter: true, positions: Q, description: "Yards gained on scrambles." },
  { id: "timeToThrow", label: "Time to throw", short: "TTT", group: "passing", source: "ngs", unit: "seconds", decimals: 2, higherIsBetter: null, positions: Q, description: "Next Gen Stats: average seconds from snap to throw." },
  { id: "aggressiveness", label: "Aggressiveness", short: "Aggr%", group: "passing", source: "ngs", unit: "fraction", decimals: 3, higherIsBetter: null, positions: Q, description: "Next Gen Stats: share of passes thrown into tight coverage (a defender within a yard of the receiver)." },
  { id: "airYardsToSticks", label: "Air yards to the sticks", short: "AYTS", group: "passing", source: "ngs", unit: "yards", decimals: 1, higherIsBetter: null, positions: Q, description: "Next Gen Stats: how far past (or short of) the first-down line his passes travel, on average." },
  { id: "pressureRate", label: "Pressure rate", short: "Pr%", group: "passing", source: "pfr", unit: "fraction", decimals: 3, higherIsBetter: false, positions: Q, regOnly: true, description: "Pro Football Reference: share of dropbacks on which he was hurried, hit or sacked." },
  { id: "badThrowRate", label: "Bad throw rate", short: "Bad%", group: "passing", source: "pfr", unit: "fraction", decimals: 3, higherIsBetter: false, positions: Q, regOnly: true, description: "Pro Football Reference: share of aimed passes (not spikes or throwaways) charted as poorly thrown." },
  { id: "onTargetRate", label: "On-target rate", short: "OnTgt%", group: "passing", source: "pfr", unit: "fraction", decimals: 3, higherIsBetter: true, positions: Q, regOnly: true, description: "Pro Football Reference: share of aimed passes charted as on target." },
  { id: "pocketTime", label: "Pocket time", short: "Pkt", group: "passing", source: "pfr", unit: "seconds", decimals: 1, higherIsBetter: null, positions: Q, regOnly: true, description: "Pro Football Reference: average seconds in the pocket per dropback." },
  { id: "throwaways", label: "Throwaways", short: "TA", group: "passing", source: "pfr", unit: "count", decimals: 0, higherIsBetter: null, positions: Q, regOnly: true, description: "Pro Football Reference: passes thrown away on purpose." },
  { id: "receiverDrops", label: "Drops by his receivers", short: "Drops", group: "passing", source: "pfr", unit: "count", decimals: 0, higherIsBetter: false, positions: Q, regOnly: true, description: "Pro Football Reference: catchable passes his receivers dropped." },
  { id: "playActionRate", label: "Play-action rate", short: "PA%", group: "passing", source: "ftn", unit: "fraction", decimals: 3, higherIsBetter: null, positions: Q, since: 2022, description: "FTN charting: share of dropbacks with a play-action fake." },
  { id: "epaPerPlayAction", label: "EPA per play-action dropback", short: "PA EPA", group: "passing", source: "ftn", unit: "epa", decimals: 3, higherIsBetter: true, positions: Q, since: 2022, description: "EPA per dropback on play-action (FTN charting marks which)." },
  { id: "epaPerNonPlayAction", label: "EPA per dropback without play action", short: "No-PA EPA", group: "passing", source: "ftn", unit: "epa", decimals: 3, higherIsBetter: true, positions: Q, since: 2022, description: "EPA per dropback without a play-action fake." },
  { id: "screenRate", label: "Screen rate", short: "Scrn%", group: "passing", source: "ftn", unit: "fraction", decimals: 3, higherIsBetter: null, positions: Q, since: 2022, description: "FTN charting: share of dropbacks that were screen passes." },
  { id: "outOfPocketRate", label: "Out-of-pocket rate", short: "OoP%", group: "passing", source: "ftn", unit: "fraction", decimals: 3, higherIsBetter: null, positions: Q, since: 2022, description: "FTN charting: share of dropbacks on which he left the pocket." },
  { id: "blitzedRate", label: "Blitzed rate", short: "Blitz%", group: "passing", source: "ftn", unit: "fraction", decimals: 3, higherIsBetter: null, positions: Q, since: 2022, description: "FTN charting: share of dropbacks against at least one blitzer." },
  { id: "intWorthyRate", label: "Interception-worthy rate", short: "IntW%", group: "passing", source: "ftn", unit: "fraction", decimals: 3, higherIsBetter: false, positions: Q, since: 2022, description: "FTN charting: share of passes charted as should-have-been intercepted." },

  // Rushing
  { id: "carries", label: "Carries", short: "Car", group: "rushing", source: "box", unit: "count", decimals: 0, higherIsBetter: true, positions: QR, weekly: true, description: "Rushing attempts, scrambles included (the official count)." },
  { id: "rushYards", label: "Rushing yards", short: "RuYds", group: "rushing", source: "box", unit: "yards", decimals: 0, higherIsBetter: true, positions: QR, weekly: true, description: "Yards gained rushing." },
  { id: "rushTd", label: "Rushing TDs", short: "RuTD", group: "rushing", source: "box", unit: "count", decimals: 0, higherIsBetter: true, positions: QR, weekly: true, description: "Rushing touchdowns." },
  { id: "rushFirstDowns", label: "Rushing first downs", short: "Ru1D", group: "rushing", source: "box", unit: "count", decimals: 0, higherIsBetter: true, positions: R, description: "Carries that gained a first down." },
  { id: "yardsPerCarry", label: "Yards per carry", short: "Y/C", group: "rushing", source: "box", unit: "yards", decimals: 1, higherIsBetter: true, positions: QR, description: "Rushing yards divided by carries." },
  { id: "fumblesLost", label: "Fumbles lost", short: "FL", group: "rushing", source: "box", unit: "count", decimals: 0, higherIsBetter: false, positions: ALL, description: "Fumbles lost on runs, catches and sacks." },
  { id: "designedRuns", label: "Designed runs", short: "Runs", group: "rushing", source: "pbp", unit: "count", decimals: 0, higherIsBetter: true, positions: R, weekly: true, description: "Carries on called runs (not scrambles or kneels)." },
  { id: "rushEpa", label: "Rushing EPA", short: "Ru EPA", group: "rushing", source: "pbp", unit: "epa", decimals: 1, higherIsBetter: true, positions: R, weekly: true, description: "Expected points added on his designed runs." },
  { id: "epaPerCarry", label: "EPA per carry", short: "EPA/C", group: "rushing", source: "pbp", unit: "epa", decimals: 3, higherIsBetter: true, positions: R, weekly: true, description: "Rushing EPA divided by designed runs." },
  { id: "rushSuccess", label: "Rushing success rate", short: "Ru Succ%", group: "rushing", source: "pbp", unit: "fraction", decimals: 3, higherIsBetter: true, positions: R, weekly: true, description: "Share of designed runs with positive EPA." },
  { id: "explosiveRunRate", label: "Explosive run rate", short: "Expl%", group: "rushing", source: "pbp", unit: "fraction", decimals: 3, higherIsBetter: true, positions: R, description: "Share of designed runs that gained 10 or more yards." },
  { id: "stuffRate", label: "Stuff rate", short: "Stuff%", group: "rushing", source: "pbp", unit: "fraction", decimals: 3, higherIsBetter: false, positions: R, description: "Share of designed runs stopped at or behind the line." },
  { id: "carryShare", label: "Carry share", short: "Car%", group: "rushing", source: "pbp", unit: "fraction", decimals: 3, higherIsBetter: true, positions: R, weekly: true, description: "His share of the team's designed runs, in the games he played." },
  { id: "ryoe", label: "Rush yards over expected", short: "RYOE", group: "rushing", source: "ngs", unit: "yards", decimals: 0, higherIsBetter: true, positions: R, description: "Next Gen Stats: rushing yards minus what its model expects from the blockers and defenders around him at the handoff." },
  { id: "ryoePerCarry", label: "Rush yards over expected per carry", short: "RYOE/C", group: "rushing", source: "ngs", unit: "yards", decimals: 2, higherIsBetter: true, positions: R, description: "Next Gen Stats: rush yards over expected divided by carries." },
  { id: "rushOverExpectedRate", label: "Runs beating expectation", short: "ROE%", group: "rushing", source: "ngs", unit: "fraction", decimals: 3, higherIsBetter: true, positions: R, description: "Next Gen Stats: share of carries that gained more than expected." },
  { id: "eightBoxRate", label: "Eight-man box rate", short: "8Box%", group: "rushing", source: "ngs", unit: "fraction", decimals: 3, higherIsBetter: null, positions: R, description: "Next Gen Stats: share of carries against eight or more defenders in the box." },
  { id: "timeToLos", label: "Time to line of scrimmage", short: "TLOS", group: "rushing", source: "ngs", unit: "seconds", decimals: 2, higherIsBetter: null, positions: R, description: "Next Gen Stats: average seconds from handoff to crossing the line." },
  { id: "yardsBeforeContact", label: "Yards before contact per carry", short: "YBC/C", group: "rushing", source: "pfr", unit: "yards", decimals: 1, higherIsBetter: true, positions: R, regOnly: true, description: "Pro Football Reference: average yards gained before the first defender touches him." },
  { id: "yardsAfterContact", label: "Yards after contact per carry", short: "YAC/C", group: "rushing", source: "pfr", unit: "yards", decimals: 1, higherIsBetter: true, positions: R, regOnly: true, description: "Pro Football Reference: average yards gained after first contact." },
  { id: "brokenTacklesRush", label: "Broken tackles (rushing)", short: "BrkTkl", group: "rushing", source: "pfr", unit: "count", decimals: 0, higherIsBetter: true, positions: R, regOnly: true, description: "Pro Football Reference: tackles broken on carries." },

  // Receiving
  { id: "targets", label: "Targets", short: "Tgt", group: "receiving", source: "box", unit: "count", decimals: 0, higherIsBetter: true, positions: RREC, weekly: true, description: "Passes thrown to him." },
  { id: "receptions", label: "Receptions", short: "Rec", group: "receiving", source: "box", unit: "count", decimals: 0, higherIsBetter: true, positions: RREC, weekly: true, description: "Passes caught." },
  { id: "recYards", label: "Receiving yards", short: "ReYds", group: "receiving", source: "box", unit: "yards", decimals: 0, higherIsBetter: true, positions: RREC, weekly: true, description: "Yards gained on catches." },
  { id: "recTd", label: "Receiving TDs", short: "ReTD", group: "receiving", source: "box", unit: "count", decimals: 0, higherIsBetter: true, positions: RREC, weekly: true, description: "Touchdown catches." },
  { id: "recFirstDowns", label: "Receiving first downs", short: "Re1D", group: "receiving", source: "box", unit: "count", decimals: 0, higherIsBetter: true, positions: REC, description: "Catches that gained a first down." },
  { id: "catchRate", label: "Catch rate", short: "Ctch%", group: "receiving", source: "box", unit: "fraction", decimals: 3, higherIsBetter: true, positions: RREC, description: "Receptions divided by targets." },
  { id: "yardsPerReception", label: "Yards per reception", short: "Y/R", group: "receiving", source: "box", unit: "yards", decimals: 1, higherIsBetter: true, positions: REC, description: "Receiving yards divided by receptions." },
  { id: "yardsPerTarget", label: "Yards per target", short: "Y/T", group: "receiving", source: "box", unit: "yards", decimals: 1, higherIsBetter: true, positions: RREC, description: "Receiving yards divided by targets." },
  { id: "airYards", label: "Air yards", short: "AY", group: "receiving", source: "box", unit: "yards", decimals: 0, higherIsBetter: null, positions: REC, weekly: true, description: "Total distance past the line of scrimmage of the passes thrown to him, caught or not." },
  { id: "yac", label: "Yards after catch", short: "YAC", group: "receiving", source: "box", unit: "yards", decimals: 0, higherIsBetter: true, positions: RREC, description: "Yards gained after the catch." },
  { id: "yacPerReception", label: "Yards after catch per reception", short: "YAC/R", group: "receiving", source: "box", unit: "yards", decimals: 1, higherIsBetter: true, positions: RREC, description: "Yards after catch divided by receptions." },
  { id: "racr", label: "Receiver air conversion ratio", short: "RACR", group: "receiving", source: "box", unit: "rating", decimals: 2, higherIsBetter: true, positions: REC, description: "Receiving yards divided by air yards: how many yards he turns each air yard into." },
  { id: "targetShare", label: "Target share", short: "Tgt%", group: "receiving", source: "pbp", unit: "fraction", decimals: 3, higherIsBetter: true, positions: RREC, weekly: true, description: "His share of the team's targets, in the games he played." },
  { id: "airYardsShare", label: "Air yards share", short: "AY%", group: "receiving", source: "pbp", unit: "fraction", decimals: 3, higherIsBetter: true, positions: REC, description: "His share of the team's air yards, in the games he played." },
  { id: "wopr", label: "Weighted opportunity rating", short: "WOPR", group: "receiving", source: "pbp", unit: "rating", decimals: 3, higherIsBetter: true, positions: REC, description: "1.5 x target share + 0.7 x air yards share: a receiver's opportunity in one number." },
  { id: "recEpa", label: "Receiving EPA", short: "Re EPA", group: "receiving", source: "pbp", unit: "epa", decimals: 1, higherIsBetter: true, positions: RREC, weekly: true, description: "Expected points added on the passes thrown to him, caught or not." },
  { id: "epaPerTarget", label: "EPA per target", short: "EPA/T", group: "receiving", source: "pbp", unit: "epa", decimals: 3, higherIsBetter: true, positions: RREC, weekly: true, description: "Receiving EPA divided by targets." },
  { id: "recSuccess", label: "Target success rate", short: "Tgt Succ%", group: "receiving", source: "pbp", unit: "fraction", decimals: 3, higherIsBetter: true, positions: RREC, description: "Share of targets with positive EPA." },
  { id: "adotTarget", label: "Average depth of target", short: "aDOT", group: "receiving", source: "pbp", unit: "yards", decimals: 1, higherIsBetter: null, positions: REC, weekly: true, description: "Average air yards of the passes thrown to him." },
  { id: "separation", label: "Separation", short: "Sep", group: "receiving", source: "ngs", unit: "yards", decimals: 2, higherIsBetter: true, positions: REC, description: "Next Gen Stats: average yards between him and the nearest defender when the ball arrives." },
  { id: "cushion", label: "Cushion", short: "Cush", group: "receiving", source: "ngs", unit: "yards", decimals: 2, higherIsBetter: null, positions: REC, description: "Next Gen Stats: average yards between him and the nearest defender at the snap." },
  { id: "yacOverExpected", label: "YAC over expected per catch", short: "YACOE", group: "receiving", source: "ngs", unit: "yards", decimals: 2, higherIsBetter: true, positions: RREC, description: "Next Gen Stats: yards after catch minus what its model expects, per reception." },
  { id: "drops", label: "Drops", short: "Drop", group: "receiving", source: "pfr", unit: "count", decimals: 0, higherIsBetter: false, positions: RREC, regOnly: true, description: "Pro Football Reference: catchable passes dropped." },
  { id: "dropRate", label: "Drop rate", short: "Drop%", group: "receiving", source: "pfr", unit: "fraction", decimals: 3, higherIsBetter: false, positions: RREC, regOnly: true, description: "Pro Football Reference: drops divided by targets." },
  { id: "brokenTacklesRec", label: "Broken tackles (receiving)", short: "BrkTkl", group: "receiving", source: "pfr", unit: "count", decimals: 0, higherIsBetter: true, positions: RREC, regOnly: true, description: "Pro Football Reference: tackles broken after catches." },
  { id: "ratingWhenTargeted", label: "Passer rating when targeted", short: "Rate", group: "receiving", source: "pfr", unit: "rating", decimals: 1, higherIsBetter: true, positions: REC, regOnly: true, description: "Pro Football Reference: the passer rating of throws to him." },
  { id: "catchableRate", label: "Catchable target rate", short: "Ctchbl%", group: "receiving", source: "ftn", unit: "fraction", decimals: 3, higherIsBetter: true, positions: REC, since: 2022, description: "FTN charting: share of his targets charted as catchable." },
  { id: "contestedRate", label: "Contested target rate", short: "Cont%", group: "receiving", source: "ftn", unit: "fraction", decimals: 3, higherIsBetter: null, positions: REC, since: 2022, description: "FTN charting: share of his targets charted as contested." },
  { id: "createdReceptions", label: "Created receptions", short: "Created", group: "receiving", source: "ftn", unit: "count", decimals: 0, higherIsBetter: true, positions: REC, since: 2022, description: "FTN charting: catches he made on passes that were not easy to catch." },
] as const satisfies readonly MetricDef[];

export type MetricId = (typeof METRICS)[number]["id"];
export const METRIC_IDS = METRICS.map((m) => m.id) as [MetricId, ...MetricId[]];
export const METRIC_BY_ID: Record<MetricId, MetricDef> = Object.fromEntries(METRICS.map((m) => [m.id, m as MetricDef])) as Record<MetricId, MetricDef>;
export const WEEKLY_METRIC_IDS = METRICS.filter((m) => "weekly" in m && m.weekly).map((m) => m.id) as MetricId[];

/**
 * Who counts as qualified for percentiles and the default leaders table (plan 10.1): at least
 * this many plays over a full regular season, scaled by the share of the regular season
 * played so far (`leaders.json` records the scale). In the playoffs the bar is scaled by
 * playoff games over regular-season games.
 */
export const QUALIFY: Record<PositionGroup, { metric: MetricId; full: number }> = {
  QB: { metric: "dropbacks", full: 100 },
  RB: { metric: "carries", full: 60 },
  WR: { metric: "targets", full: 30 },
  TE: { metric: "targets", full: 30 },
};

/** Metric values: only metrics with a value are present (missing is absent, never null). */
export const metricValues = z.partialRecord(z.enum(METRIC_IDS), z.number());
export type MetricValues = z.infer<typeof metricValues>;
/** Percentile among qualified players of the same position group, 0 to 100, where 100 is best. */
export const metricPercentiles = z.partialRecord(z.enum(METRIC_IDS), z.number().int().min(0).max(100));

// Zone tables (plan 10.1): what the Field component draws.

export const PASS_DEPTHS = ["behind", "short", "medium", "deep"] as const;
/** Air yards: behind the line (< 0), 0 to 9, 10 to 19, 20 or more. */
export const PASS_DEPTH_LABELS: Record<(typeof PASS_DEPTHS)[number], string> = { behind: "Behind the line", short: "0-9 yards", medium: "10-19 yards", deep: "20+ yards" };
export const PASS_SIDES = ["left", "middle", "right"] as const;
/** Run gaps from the offense's left to its right. nflverse has no gap for runs up the middle. */
export const RUN_GAPS = ["leftEnd", "leftTackle", "leftGuard", "middle", "rightGuard", "rightTackle", "rightEnd"] as const;
export const RUN_GAP_LABELS: Record<(typeof RUN_GAPS)[number], string> = { leftEnd: "Left end", leftTackle: "Left tackle", leftGuard: "Left guard", middle: "Middle", rightGuard: "Right guard", rightTackle: "Right tackle", rightEnd: "Right end" };

const rate = z.number().min(0).max(1);

/** League values for the same cell, season and season type: the baseline a cell is shaded against. */
export const passCellLeagueSchema = z.strictObject({ att: z.number().int(), compPct: rate.nullable(), yardsPerAtt: z.number().nullable(), epaPerAtt: z.number().nullable() });
export const passCellSchema = z.strictObject({
  depth: z.enum(PASS_DEPTHS),
  side: z.enum(PASS_SIDES),
  /** Pass attempts (passing) or targets (receiving). Sacks and spikes are not attempts. */
  att: z.number().int().min(0),
  comp: z.number().int().min(0),
  yards: z.number(),
  td: z.number().int().min(0),
  int: z.number().int().min(0),
  /** Sum of EPA over the attempts. */
  epa: z.number(),
  compPct: rate.nullable(),
  yardsPerAtt: z.number().nullable(),
  epaPerAtt: z.number().nullable(),
  league: passCellLeagueSchema,
});
export type PassCell = z.infer<typeof passCellSchema>;
/** Always 12 cells, every depth by every side, behind-left first; `unknown` counts attempts nflverse gave no depth or side (mostly throwaways and spikes are already excluded). */
export const passZonesSchema = z.strictObject({ cells: z.array(passCellSchema).length(12), unknown: z.number().int().min(0) });
export type PassZones = z.infer<typeof passZonesSchema>;

export const runCellLeagueSchema = z.strictObject({ carries: z.number().int(), yardsPerCarry: z.number().nullable(), epaPerCarry: z.number().nullable(), successRate: rate.nullable() });
export const runCellSchema = z.strictObject({
  gap: z.enum(RUN_GAPS),
  carries: z.number().int().min(0),
  yards: z.number(),
  td: z.number().int().min(0),
  epa: z.number(),
  yardsPerCarry: z.number().nullable(),
  epaPerCarry: z.number().nullable(),
  successRate: rate.nullable(),
  league: runCellLeagueSchema,
});
export type RunCell = z.infer<typeof runCellSchema>;
/** Always 7 cells, left end first; designed runs only. */
export const runZonesSchema = z.strictObject({ cells: z.array(runCellSchema).length(7), unknown: z.number().int().min(0) });
export type RunZones = z.infer<typeof runZonesSchema>;

/** Zone tables are present only when there is at least one play of that kind. */
export const zonesSchema = z.strictObject({ passing: passZonesSchema.optional(), receiving: passZonesSchema.optional(), rushing: runZonesSchema.optional() });
export type Zones = z.infer<typeof zonesSchema>;

const playerId = z.string().regex(/^00-\d{7}$/);
const headshot = z.string().nullable();
/** nflverse names every season type in two letters in some files; ours are always reg and post. */
const seasonTypeEnum = z.enum(SEASON_TYPES);

// players/index.json

export const playerIndexEntrySchema = z.strictObject({
  id: playerId,
  name: z.string(),
  /** Latest season's position group. */
  positionGroup: positionGroup,
  /** nflverse's position (e.g. FB within RB). */
  position: z.string().nullable(),
  headshot,
  espnId: z.string().nullable(),
  /** Each season he has a file for: the teams he played for in order (the last is his latest). */
  seasons: z.record(z.string().regex(/^\d{4}$/), z.array(teamId).min(1)),
});
export type PlayerIndexEntry = z.infer<typeof playerIndexEntrySchema>;
export const playerIndexSchema = z.strictObject({
  schemaVersion: z.literal(PLAYERS_SCHEMA_VERSION),
  generatedAt: isoDateTime,
  seasons: z.array(z.number().int()),
  players: z.array(playerIndexEntrySchema),
});
export type PlayerIndex = z.infer<typeof playerIndexSchema>;

// players/{season}/leaders.json

/** What each input was, for honesty and debugging: the nflverse asset's updated_at, or null when it was unavailable or does not cover the season. */
export const sourcesSchema = z.strictObject({
  pbp: z.string(),
  stats_player: z.string(),
  ngs: z.string().nullable(),
  pfr: z.string().nullable(),
  ftn: z.string().nullable(),
  snaps: z.string().nullable(),
});

export const leaderRowSchema = z.strictObject({
  id: playerId,
  name: z.string(),
  positionGroup: positionGroup,
  position: z.string().nullable(),
  /** Team of his latest game in this season type. */
  team: teamId,
  headshot,
  qualified: z.boolean(),
  metrics: metricValues,
});
export type LeaderRow = z.infer<typeof leaderRowSchema>;

export const leaderTableSchema = z.strictObject({
  /** Last week with games in this season type (0 when none yet). */
  throughWeek: z.number().int(),
  /** Multiplier applied to QUALIFY's full-season numbers: weeks played over weeks in the regular season (1 once it is over); playoff games over regular-season games for post. */
  qualifyScale: z.number().min(0).max(1),
  /** The bar actually applied, per position group. */
  qualify: z.strictObject({ QB: z.number(), RB: z.number(), WR: z.number(), TE: z.number() }),
  /** Mean of each metric over qualified players, per position group: the scatter plot's crosshairs. */
  averages: z.strictObject({ QB: metricValues, RB: metricValues, WR: metricValues, TE: metricValues }),
  rows: z.array(leaderRowSchema),
});
export type LeaderTable = z.infer<typeof leaderTableSchema>;

export const playerLeadersSchema = z.strictObject({
  schemaVersion: z.literal(PLAYERS_SCHEMA_VERSION),
  season: z.number().int(),
  generatedAt: isoDateTime,
  sources: sourcesSchema,
  /** Metric ids with a value for at least one player this season. */
  available: z.array(z.enum(METRIC_IDS)),
  reg: leaderTableSchema,
  /** Null until the playoffs start. */
  post: leaderTableSchema.nullable(),
});
export type PlayerLeaders = z.infer<typeof playerLeadersSchema>;

// players/{season}/league.json

export const leagueSchema = z.strictObject({
  schemaVersion: z.literal(PLAYERS_SCHEMA_VERSION),
  season: z.number().int(),
  generatedAt: isoDateTime,
  /** Every pass and designed run in the league; the cells' `league` values are the same numbers. */
  reg: z.strictObject({ passing: passZonesSchema, rushing: runZonesSchema }),
  post: z.strictObject({ passing: passZonesSchema, rushing: runZonesSchema }).nullable(),
});
export type League = z.infer<typeof leagueSchema>;

// players/{season}/players/{id}.json

export const playerSeasonTypeSchema = z.strictObject({
  team: teamId,
  teams: z.array(teamId).min(1),
  qualified: z.boolean(),
  metrics: metricValues,
  /** Regular season and qualified only; null otherwise (a small sample's percentile misleads). */
  percentiles: metricPercentiles.nullable(),
  zones: zonesSchema,
});
export type PlayerSeasonType = z.infer<typeof playerSeasonTypeSchema>;

export const weeklyLineSchema = z.strictObject({
  week: z.number().int().min(1),
  seasonType: seasonTypeEnum,
  /** nflverse game id, "2025_01_ARI_NO". */
  gameId: z.string(),
  team: teamId,
  opponent: teamId,
  metrics: metricValues,
});
export type WeeklyLine = z.infer<typeof weeklyLineSchema>;

export const playerSeasonSchema = z.strictObject({
  schemaVersion: z.literal(PLAYERS_SCHEMA_VERSION),
  season: z.number().int(),
  generatedAt: isoDateTime,
  id: playerId,
  name: z.string(),
  positionGroup: positionGroup,
  position: z.string().nullable(),
  headshot,
  /** Null when he played no regular-season game (a playoff-only call-up). */
  reg: playerSeasonTypeSchema.nullable(),
  post: playerSeasonTypeSchema.nullable(),
  weeks: z.array(weeklyLineSchema),
});
export type PlayerSeason = z.infer<typeof playerSeasonSchema>;

// players/{season}/teams/{team}.json

/** A player's numbers for this team only (a traded player appears on both teams with each part). NGS, PFR and FTN metrics are season totals with no team split, so they are not here: read the player's own file. */
export const teamPlayerSchema = z.strictObject({
  id: playerId,
  name: z.string(),
  positionGroup: positionGroup,
  headshot,
  metrics: metricValues,
});
export const teamSeasonTypeSchema = z.strictObject({
  /** The whole offense's numbers, with the same definitions (passing metrics over all dropbacks, and so on). */
  metrics: metricValues,
  players: z.array(teamPlayerSchema),
  zones: z.strictObject({ passing: passZonesSchema, rushing: runZonesSchema }),
});
export type TeamSeasonType = z.infer<typeof teamSeasonTypeSchema>;
export const teamSeasonSchema = z.strictObject({
  schemaVersion: z.literal(PLAYERS_SCHEMA_VERSION),
  season: z.number().int(),
  generatedAt: isoDateTime,
  team: teamId,
  reg: teamSeasonTypeSchema.nullable(),
  post: teamSeasonTypeSchema.nullable(),
});
export type TeamSeason = z.infer<typeof teamSeasonSchema>;

// players/{season}/plays/{id}.json and players/{season}/plays/team-{team}.json
//
// Every throw, target and run, for drawing on a field: loaded only when a field is shown.
// Compact on purpose (a quarterback has 600 throws), so a play is a tuple whose games and
// people are indexes into the file's own lists. Read them with `passPlay` and `runPlay`.

/** How a pass ended, by index. An intercepted pass is 3 whatever happened after. */
export const PASS_RESULTS = ["incomplete", "complete", "touchdown", "interception"] as const;
export type PassResult = (typeof PASS_RESULTS)[number];

const index = z.number().int().min(0);
const quarter = z.number().int().min(1);
const clock = z.string().regex(/^\d{1,2}:\d{2}$/).nullable();
const down = z.number().int().min(1).max(4).nullable();

/** [game, quarter, clock, down, distance, yards to the end zone, air yards, side (PASS_SIDES), result (PASS_RESULTS), yards, yards after catch, EPA, passer, receiver] */
export const passTupleSchema = z.tuple([
  index, quarter, clock, down, z.number().int().nullable(), z.number().int().nullable(),
  z.number().int().nullable(), z.number().int().min(0).max(2).nullable(), z.number().int().min(0).max(3), z.number().int(), z.number().int().nullable(), z.number(),
  index, index.nullable(),
]);
export type PassTuple = z.infer<typeof passTupleSchema>;

/** [game, quarter, clock, down, distance, yards to the end zone, yards, gap (RUN_GAPS), 1 for a touchdown, 1 for a scramble, EPA, runner] */
export const runTupleSchema = z.tuple([
  index, quarter, clock, down, z.number().int().nullable(), z.number().int().nullable(),
  z.number().int(), z.number().int().min(0).max(6).nullable(), z.union([z.literal(0), z.literal(1)]), z.union([z.literal(0), z.literal(1)]), z.number(),
  index,
]);
export type RunTuple = z.infer<typeof runTupleSchema>;

/** Plays of his that are not in the list, by reason. `noEpa` is a play nflverse gave no EPA. Plays wiped out by a penalty are not counted anywhere. */
export const leftOutSchema = z.strictObject({ sacks: index, spikes: index, kneels: index, twoPoint: index, noEpa: index });
export type LeftOut = z.infer<typeof leftOutSchema>;
const leftOutByType = z.strictObject({ reg: leftOutSchema, post: leftOutSchema });

const passListSchema = z.strictObject({ plays: z.array(passTupleSchema), leftOut: leftOutByType });
const runListSchema = z.strictObject({ plays: z.array(runTupleSchema), leftOut: leftOutByType });

export const playsFileSchema = z.strictObject({
  schemaVersion: z.literal(PLAYERS_SCHEMA_VERSION),
  season: z.number().int(),
  generatedAt: isoDateTime,
  /** A player's id, or a team's for a team file. */
  id: z.union([playerId, teamId]),
  /** In order: the regular season by week, then the playoffs. */
  games: z.array(z.strictObject({ gameId: z.string(), week: z.number().int().min(1), seasonType: seasonTypeEnum, team: teamId, opponent: teamId, home: z.boolean() })),
  /** Everyone named by a play. `positionGroup` is null for someone with no player file (a tackle who caught a pass). */
  people: z.array(z.strictObject({ id: z.string(), name: z.string(), positionGroup: positionGroup.nullable() })),
  /** A list is absent when he has no such play. A team file has no targets: they are its throws. */
  throws: passListSchema.optional(),
  targets: passListSchema.optional(),
  runs: runListSchema.optional(),
}).superRefine((f, ctx) => {
  const bad = (what: string) => ctx.addIssue({ code: "custom", message: `${f.id}: ${what} index outside its list` });
  for (const p of [...(f.throws?.plays ?? []), ...(f.targets?.plays ?? [])]) {
    if (p[0] >= f.games.length) return bad("a pass's game");
    if (p[12] >= f.people.length || (p[13] ?? 0) >= f.people.length) return bad("a pass's person");
  }
  for (const p of f.runs?.plays ?? []) {
    if (p[0] >= f.games.length) return bad("a run's game");
    if (p[11] >= f.people.length) return bad("a run's person");
  }
});
export type PlaysFile = z.infer<typeof playsFileSchema>;
export type PlaysGame = PlaysFile["games"][number];
export type PlaysPerson = PlaysFile["people"][number];

interface PlayBase { game: PlaysGame; quarter: number; clock: string | null; down: number | null; distance: number | null; toEndZone: number | null; yards: number; epa: number }
export interface PassPlay extends PlayBase {
  /** Yards past the line of scrimmage where the ball came down or was caught; null when nflverse has none. */
  airYards: number | null;
  side: (typeof PASS_SIDES)[number] | null;
  result: PassResult;
  yac: number | null;
  passer: PlaysPerson;
  receiver: PlaysPerson | null;
}
export interface RunPlay extends PlayBase { gap: (typeof RUN_GAPS)[number] | null; touchdown: boolean; scramble: boolean; runner: PlaysPerson }

type Lists = Pick<PlaysFile, "games" | "people">;
export const passPlay = (f: Lists, t: PassTuple): PassPlay => ({
  game: f.games[t[0]]!, quarter: t[1], clock: t[2], down: t[3], distance: t[4], toEndZone: t[5],
  airYards: t[6], side: t[7] === null ? null : PASS_SIDES[t[7]]!, result: PASS_RESULTS[t[8]]!, yards: t[9], yac: t[10], epa: t[11],
  passer: f.people[t[12]]!, receiver: t[13] === null ? null : f.people[t[13]]!,
});
export const runPlay = (f: Lists, t: RunTuple): RunPlay => ({
  game: f.games[t[0]]!, quarter: t[1], clock: t[2], down: t[3], distance: t[4], toEndZone: t[5],
  yards: t[6], gap: t[7] === null ? null : RUN_GAPS[t[7]]!, touchdown: t[8] === 1, scramble: t[9] === 1, epa: t[10], runner: f.people[t[11]]!,
});

// players/{season}/strips.json: what a Leaders row draws, for every qualified player at once.

/** Counts per yard from a first yard: [first yard, count, next yard's count, ...], or empty. */
export const yardCountsSchema = z.array(z.number().int()).refine((a) => a.length !== 1, "a first yard with no counts");
export type YardCounts = z.infer<typeof yardCountsSchema>;
/** One yard per play, lowest first: shorter than counts for the rare results. */
const yardListSchema = z.array(z.number().int());
/** `cells`: three sides (PASS_SIDES), each by result (PASS_RESULTS): counts of incompletions and completions by air yards, then every touchdown's and interception's air yards. `unknown`: attempts with no depth or side, absent when there are none. */
export const passStripSchema = z.strictObject({ cells: z.array(z.tuple([yardCountsSchema, yardCountsSchema, yardListSchema, yardListSchema])).length(3), unknown: index.optional() });
export type PassStrip = z.infer<typeof passStripSchema>;
/** `cells`: seven gaps (RUN_GAPS), each the counts of other runs by yards gained, then every touchdown's yards. Designed runs only, as in the zone tables. `unknown`: runs with no gap, absent when none. */
export const runStripSchema = z.strictObject({ cells: z.array(z.tuple([yardCountsSchema, yardListSchema])).length(7), unknown: index.optional() });
export type RunStrip = z.infer<typeof runStripSchema>;

export const stripTableSchema = z.strictObject({
  /** The whole league's plays, the marks each row is compared with. */
  league: z.strictObject({ passing: passStripSchema, rushing: runStripSchema }),
  /** By player id: quarterbacks' throws, receivers' and tight ends' targets, running backs' runs. */
  passing: z.record(playerId, passStripSchema),
  receiving: z.record(playerId, passStripSchema),
  rushing: z.record(playerId, runStripSchema),
});
export type StripTable = z.infer<typeof stripTableSchema>;
export const stripsSchema = z.strictObject({
  schemaVersion: z.literal(PLAYERS_SCHEMA_VERSION),
  season: z.number().int(),
  generatedAt: isoDateTime,
  reg: stripTableSchema,
  post: stripTableSchema.nullable(),
});
export type Strips = z.infer<typeof stripsSchema>;

/** Yard and count pairs from a YardCounts, zeros left out. */
export const yardEntries = (c: YardCounts): [yard: number, count: number][] =>
  c.slice(1).flatMap((n, i): [number, number][] => (n > 0 ? [[c[0]! + i, n]] : []));
