import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { apart, colorDistance, contrast, MIN_CONTRAST } from "../../../shared/colors.ts";
import { TEAM_IDS } from "../../../shared/teams.ts";
import { matchupColors, playerColors, SURFACE, teamColor } from "./theme.ts";

const tokens = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");

describe("theme", () => {
  it("SURFACE mirrors the --surface tokens", () => {
    const surfaces = [...tokens.matchAll(/--surface:\s*#([0-9a-f]{6})/g)].map((m) => m[1]);
    expect(surfaces).toEqual([SURFACE.dark, SURFACE.light]);
  });
  it("every mark on the field stands out from both turf stripes, in both themes", () => {
    const values = (name: string) => [...tokens.matchAll(new RegExp(`--${name}:\\s*#([0-9a-f]{6})`, "g"))].map((m) => m[1]!);
    for (const mark of ["play-complete", "play-touchdown", "play-interception", "play-incomplete", "field-line-strong"])
      for (const turf of ["field-1", "field-2"]) {
        const [marks, turfs] = [values(mark), values(turf)];
        expect(marks).toHaveLength(2);
        marks.forEach((m, i) => expect(contrast(m, turfs[i]!), `${mark} on ${turf}, theme ${i}`).toBeGreaterThanOrEqual(MIN_CONTRAST));
      }
  });
  it("every team is readable on both themes", () => {
    for (const theme of ["dark", "light"] as const)
      for (const id of TEAM_IDS)
        expect(contrast(teamColor(id, theme).slice(1), SURFACE[theme]), `${id} on ${theme}`).toBeGreaterThanOrEqual(MIN_CONTRAST);
  });
});

// Rough "would Dan mix these two lines up": distance in RGB. Above 55 the hues differ plainly (the closest pair is the Colts' navy and the Jaguars' teal on light).
const distance = (a: string, b: string) => Math.hypot(...[1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)));

describe("division rivals", () => {
  it.each(["dark", "light"] as const)("are told apart on the %s theme", async (theme) => {
    const { DIVISION_IDS } = await import("../../../shared/ids.ts");
    const { teamsInDivision } = await import("../../../shared/teams.ts");
    for (const d of DIVISION_IDS) {
      const teams = teamsInDivision(d);
      for (const a of teams) for (const b of teams) if (a.id < b.id) expect(distance(teamColor(a.id, theme), teamColor(b.id, theme)), `${a.id} v ${b.id} on ${theme}`).toBeGreaterThan(55);
    }
  });
});

describe("the two teams of a game (L4)", () => {
  it.each(["dark", "light"] as const)("can be told apart in all 496 pairings, home or away, also by a color-blind reader, on %s", (theme) => {
    let n = 0;
    for (const away of TEAM_IDS)
      for (const home of TEAM_IDS) {
        if (away === home) continue;
        n++;
        const c = matchupColors(away, home, theme);
        const name = `${away} at ${home} on ${theme}: ${c.away} ${c.home}`;
        expect(apart(c.away, c.home), name).toBe(true);
        for (const x of [c.away, c.home]) expect(contrast(x, SURFACE[theme]), name).toBeGreaterThanOrEqual(MIN_CONTRAST);
        // The home team always keeps its color, and the away team when it can.
        expect(c.home).toBe(teamColor(home, theme));
        if (apart(teamColor(away, theme), teamColor(home, theme))) expect(c.away).toBe(teamColor(away, theme));
      }
    expect(n).toBe(2 * 496);
  });

  it("Kansas City goes gold in New England", () => {
    expect(apart(teamColor("KC", "dark"), teamColor("NE", "dark"))).toBe(false);
    expect(matchupColors("KC", "NE", "dark").away).toBe("#ffb612");
  });

  it("measures sight as expected: red and green are far apart until red and green look alike", () => {
    expect(colorDistance("000000", "ffffff").normal).toBeCloseTo(1, 2);
    expect(colorDistance("336699", "336699")).toEqual({ normal: 0, colorBlind: 0 });
    // Two colors a deuteranope mixes up.
    const d = colorDistance("a85a32", "6f7a2e");
    expect(d.normal).toBeGreaterThan(0.12);
    expect(d.colorBlind).toBeLessThan(d.normal / 2);
  });
});

describe("players on one chart (L5)", () => {
  it.each(["dark", "light"] as const)("teammates and teams in like colors get different lines, all readable, on %s", (theme) => {
    // The passing leaders of 2026, week 10, with a teammate added and someone without a team.
    const c = playerColors(["GB", "DAL", "LA", "MIN", "HOU", "LA", null], theme, theme === "dark" ? "#e8ebef" : "#14181d");
    expect(c[0]).toBe(teamColor("GB", theme));
    for (let i = 0; i < c.length; i++) {
      expect(contrast(c[i]!, SURFACE[theme])).toBeGreaterThanOrEqual(MIN_CONTRAST);
      for (let j = 0; j < i; j++) expect(colorDistance(c[i]!, c[j]!).normal, `${i} ${j}: ${c[i]} ${c[j]}`).toBeGreaterThanOrEqual(0.12);
    }
  });
});
