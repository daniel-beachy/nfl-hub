// The nflverse files the hub uses (docs/PLAN.md 4 and 10.1, docs/SOURCES.md "nflverse").
// Each is a GitHub release asset of nflverse/nflverse-data. Parquet is read with hyparquet;
// every file checked so far (2026-11-13) is Snappy-compressed, which hyparquet reads natively.
//
// `required` columns are the ones later stages rely on. A missing required column fails the
// stage with the column names (nflverse renaming a column is the likely future breakage).
// Add to these lists when a stage starts reading a new column.

export interface Dataset {
  id: DatasetId | PlayerDatasetId;
  /** Release tag in nflverse/nflverse-data. */
  tag: string;
  /** Asset file name; per-season datasets get the season. */
  file: (season: number) => string;
  perSeason: boolean;
  required: readonly string[];
}

export const DATASET_IDS = ["pbp", "stats_player", "games", "players"] as const;
export type DatasetId = (typeof DATASET_IDS)[number];

const cols = (s: string) => s.trim().split(/\s+/);

export const DATASETS: Record<DatasetId, Dataset> = {
  pbp: {
    id: "pbp",
    tag: "pbp",
    file: (season) => `play_by_play_${season}.parquet`,
    perSeason: true,
    required: cols(`
      game_id play_id season week season_type posteam defteam home_team away_team
      down ydstogo yardline_100 half_seconds_remaining game_seconds_remaining
      play_type pass rush qb_dropback qb_scramble sack yards_gained
      epa ep wp wpa success cpoe air_yards yards_after_catch complete_pass interception touchdown
      pass_location run_location run_gap passer_player_id rusher_player_id receiver_player_id
      qtr time home_wp_post two_point_attempt passer_player_name rusher_player_name receiver_player_name
      passer_id rusher_id receiver_id qb_epa pass_touchdown rush_touchdown td_player_id`),
  },
  // The weekly file. The old `player_stats` release is dead (last updated 2025-05).
  stats_player: {
    id: "stats_player",
    tag: "stats_player",
    file: (season) => `stats_player_week_${season}.parquet`,
    perSeason: true,
    required: cols(`
      player_id player_display_name position position_group headshot_url season week season_type team opponent_team
      completions attempts passing_yards passing_tds passing_interceptions sacks_suffered passing_epa
      carries rushing_yards rushing_tds rushing_epa
      receptions targets receiving_yards receiving_tds receiving_epa
      def_sacks def_interceptions
      game_id sack_yards_lost sack_fumbles_lost rushing_first_downs rushing_fumbles_lost
      receiving_first_downs receiving_fumbles_lost receiving_air_yards receiving_yards_after_catch`),
  },
  // Every game since 1999 with results, spreads and ESPN ids: the hub model's only input.
  games: {
    id: "games",
    tag: "schedules",
    file: () => "games.parquet",
    perSeason: false,
    required: cols(`
      game_id season game_type week gameday away_team away_score home_team home_score
      location result spread_line div_game espn`),
  },
  // Player ids across providers: gsis_id is canonical, espn_id joins ESPN and market data.
  players: {
    id: "players",
    tag: "players",
    file: () => "players.parquet",
    perSeason: false,
    required: cols(`gsis_id display_name espn_id pfr_id position position_group headshot latest_team`),
  },
};

// Files only the players stage reads (plan 10.1, pipeline/players/stage.ts). They are not
// in DATASET_IDS: the nflverse stage does not download or check them, so one of them failing
// can never stop the leaders, EP table or model. The players stage loads them with the same
// `loadDataset` and cache, and a season whose input fails keeps its previous files.
export const PLAYER_DATASET_IDS = ["ngs_passing", "ngs_receiving", "ngs_rushing", "pfr_pass", "pfr_rush", "pfr_rec", "ftn", "snaps"] as const;
export type PlayerDatasetId = (typeof PLAYER_DATASET_IDS)[number];

/** FTN charting starts with the 2022 season. */
export const FTN_FIRST_SEASON = 2022;

export const PLAYER_DATASETS: Record<PlayerDatasetId, Dataset> = {
  // Next Gen Stats: one file for all seasons; week 0 is the regular-season total (qualified players only).
  ngs_passing: {
    id: "ngs_passing",
    tag: "nextgen_stats",
    file: () => "ngs_passing.parquet",
    perSeason: false,
    required: cols(`season season_type week player_gsis_id attempts avg_time_to_throw aggressiveness avg_air_yards_to_sticks`),
  },
  ngs_receiving: {
    id: "ngs_receiving",
    tag: "nextgen_stats",
    file: () => "ngs_receiving.parquet",
    perSeason: false,
    required: cols(`season season_type week player_gsis_id targets receptions avg_separation avg_cushion avg_yac_above_expectation`),
  },
  ngs_rushing: {
    id: "ngs_rushing",
    tag: "nextgen_stats",
    file: () => "ngs_rushing.parquet",
    perSeason: false,
    required: cols(`season season_type week player_gsis_id rush_attempts rush_yards_over_expected rush_pct_over_expected percent_attempts_gte_eight_defenders avg_time_to_los`),
  },
  // Pro Football Reference advanced stats: one file for all seasons, regular-season totals,
  // keyed by PFR's own id (joined through players.parquet's pfr_id). A traded player has a
  // row per team.
  pfr_pass: {
    id: "pfr_pass",
    tag: "pfr_advstats",
    file: () => "advstats_season_pass.parquet",
    perSeason: false,
    required: cols(`season pfr_id team pass_attempts throwaways spikes drops bad_throws on_tgt_throws times_pressured pressure_pct pocket_time`),
  },
  pfr_rush: {
    id: "pfr_rush",
    tag: "pfr_advstats",
    file: () => "advstats_season_rush.parquet",
    perSeason: false,
    required: cols(`season pfr_id tm att ybc yac brk_tkl`),
  },
  pfr_rec: {
    id: "pfr_rec",
    tag: "pfr_advstats",
    file: () => "advstats_season_rec.parquet",
    perSeason: false,
    required: cols(`season pfr_id tm tgt drop brk_tkl rat`),
  },
  ftn: {
    id: "ftn",
    tag: "ftn_charting",
    file: (season) => `ftn_charting_${season}.parquet`,
    perSeason: true,
    required: cols(`nflverse_game_id nflverse_play_id is_play_action is_screen_pass is_qb_out_of_pocket is_interception_worthy is_catchable_ball is_contested_ball is_created_reception n_blitzers`),
  },
  // The "new" snap counts carry gsis_id (the older snap_counts_{season} files only have PFR ids).
  snaps: {
    id: "snaps",
    tag: "snap_counts",
    file: (season) => `snap_counts_new_${season}.parquet`,
    perSeason: true,
    required: cols(`game_id season game_type week gsis_id team offense_snaps offense_pct`),
  },
};
