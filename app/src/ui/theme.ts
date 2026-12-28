import { useEffect } from "react";
import { apart, colorDistance, readableColor, shades } from "../../../shared/colors.ts";
import { getTeam, type TeamId } from "../../../shared/teams.ts";
import { usePrefs, type Prefs } from "../lib/prefs.ts";

export type Theme = Prefs["theme"];

/** The --surface token of each theme (tokens.css); team colors are made readable on it. */
export const SURFACE: Record<Theme, string> = { dark: "14181e", light: "ffffff" };

/**
 * Teams drawn in a color other than their primary, so that no two division rivals look
 * alike on a chart (QA S17). Mostly the team's own alternate. Still passed through
 * `readableColor`, so each is adjusted for the theme.
 */
const CHART_COLOR: Partial<Record<TeamId, string>> = {
  NE: "c60c30", // navy like Buffalo's blue
  DAL: "b0b7bc", // navy like the Giants' blue
  SEA: "69be28", // navy like the Rams' blue
  PHI: "046a38", // midnight green reads as the Giants' blue on light; this is their kelly green
  SF: "b3995d", // red like Arizona
  TB: "ff7900", // red like Atlanta
  CHI: "e64100", // navy like Detroit's blue
  DEN: "fc4c02", // navy like the Chargers' blue
};

const cache = new Map<string, string>();

/**
 * The color to draw a team in: its own color where that is readable on the theme's
 * surface, otherwise its alternate or a lightened or darkened version. Always use this,
 * never `team.color` directly (several teams are black or navy).
 */
export function teamColor(id: TeamId, theme: Theme): string {
  const key = `${id}:${theme}`;
  let color = cache.get(key);
  if (!color) {
    const team = getTeam(id);
    color = `#${readableColor(CHART_COLOR[id] ?? team.color, team.altColor, SURFACE[theme])}`;
    cache.set(key, color);
  }
  return color;
}

/** White as it can be drawn on each surface: the text color on dark, a grey on light. */
const ROAD_WHITE: Record<Theme, string> = { dark: "e8ebef", light: "7d8794" };
const pairs = new Map<string, { away: string; home: string }>();

/**
 * The two colors of one game. The home team keeps its own; the away team too, unless they
 * are too close to tell apart (Kansas City and New England are both red), also for a
 * color-blind reader. Then it takes its second color, and if that is no better, as in a
 * meeting of two teams in black and gold, a lighter or darker shade of its own.
 */
export function matchupColors(away: TeamId, home: TeamId, theme: Theme): { away: string; home: string } {
  const key = `${away}:${home}:${theme}`;
  let pair = pairs.get(key);
  if (!pair) {
    const h = teamColor(home, theme).slice(1);
    const own = teamColor(away, theme).slice(1);
    const { color, altColor } = getTeam(away);
    const readable = (c: string, other: string) => readableColor(c, other, SURFACE[theme]);
    const plain = (c: string) => /^(ffffff|000000)$/.test(c);
    const second = [readable(altColor, color), readable(color, altColor)].filter((c) => !plain(c));
    // A dark primary the team is not drawn in (Houston's navy), lit up; and for a team whose second color is white, its road white.
    const hidden = colorDistance(own, color).normal > 0.25 ? shades(color, SURFACE[theme]) : [];
    const options = [own, ...second, ...hidden, ...(plain(altColor) ? [ROAD_WHITE[theme]] : []), ...shades(own, SURFACE[theme]), ...second.flatMap((c) => shades(c, SURFACE[theme]))];
    const score = (c: string) => Math.min(colorDistance(c, h).normal / 1.5, colorDistance(c, h).colorBlind);
    const chosen = options.find((c) => apart(c, h)) ?? options.reduce((best, c) => (score(c) > score(best) ? c : best));
    pair = { away: `#${chosen}`, home: `#${h}` };
    pairs.set(key, pair);
  }
  return pair;
}

/** Far enough that two lines crossing on a chart are not taken for one. */
const LINE_APART = 0.12;

/**
 * Colors for players on one chart, in the order given: each his team's, unless that is
 * taken by someone before him (a teammate, or another team in navy); then his team's
 * second color or a shade. `neutral` is for someone without a team.
 */
export function playerColors(teams: readonly (TeamId | null)[], theme: Theme, neutral: string): string[] {
  const taken: string[] = [];
  for (const id of teams) {
    const own = (id ? teamColor(id, theme) : neutral).slice(1);
    const surface = SURFACE[theme];
    const second = id ? [readableColor(getTeam(id).altColor, getTeam(id).color, surface), readableColor(getTeam(id).color, getTeam(id).altColor, surface)] : [];
    const options = [own, ...second, ...shades(own, surface), ...second.flatMap((c) => shades(c, surface))];
    const room = (c: string) => Math.min(1, ...taken.map((t) => colorDistance(c, t).normal));
    taken.push(options.find((c) => room(c) >= LINE_APART) ?? options.reduce((best, c) => (room(c) > room(best) ? c : best)));
  }
  return taken.map((c) => `#${c}`);
}

/** Keeps <html> in step with the preferences: the theme and the favorite team's color. */
export function useApplyTheme(): void {
  const { theme, favoriteTeam } = usePrefs();
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    if (favoriteTeam) root.style.setProperty("--team", teamColor(favoriteTeam, theme));
    else root.style.removeProperty("--team");
  }, [theme, favoriteTeam]);
}

/** The current theme and a team-color lookup bound to it, for charts. */
export function useTeamColors(): { theme: Theme; colorOf: (id: TeamId) => string } {
  const { theme } = usePrefs();
  return { theme, colorOf: (id) => teamColor(id, theme) };
}
