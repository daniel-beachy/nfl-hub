import { expect, test } from "vitest";
import { playerLinks } from "./links.ts";
import type { IndexPlayer } from "./search.ts";

const player = (id: string, name: string, espnId: string | null, seasons: IndexPlayer["seasons"]): IndexPlayer => ({ id, name, positionGroup: "WR", position: "WR", headshot: null, espnId, seasons });
const links = playerLinks(
  [
    player("00-1", "A.J. Brown", "11", { "2025": ["PHI"], "2026": ["NE"] }),
    player("00-2", "Mike Williams", "12", { "2025": ["LAC"] }),
    player("00-3", "Mike Williams", null, { "2025": ["NYJ", "PIT"] }),
    player("00-5", "Kenneth Walker III", "15", { "2025": ["SEA"] }),
    player("00-4", "Old Hand", "14", { "2021": ["KC"] }),
  ],
  2025,
);

test("by either id, in the season asked for, and nobody who did not play in it", () => {
  expect(links.byId("00-1")).toBe("/players/00-1?season=2025");
  expect(links.byEspn("12")).toBe("/players/00-2?season=2025");
  expect(links.byId("00-4")).toBeNull();
  expect(links.byEspn("14")).toBeNull();
  expect(links.byEspn("99")).toBeNull();
});

test("by name: spelled either way, two of one name by their team, and no guess", () => {
  expect(links.byName("AJ Brown", null)).toBe("/players/00-1?season=2025");
  expect(links.byName("Mike Williams", "PIT")).toBe("/players/00-3?season=2025");
  expect(links.byName("Mike Williams", null)).toBeNull();
  expect(links.byName("Mike Williams", "KC")).toBeNull();
  expect(links.byName("Kenneth Walker", null)).toBe("/players/00-5?season=2025");
  // Somebody else of that name.
  expect(links.byName("Kenneth Walker III", "KC")).toBeNull();
  expect(links.byName("Andy Reid", "KC")).toBeNull();
});
