import type { PlayerIndex, PositionGroup } from "../../../../shared/players.ts";

// Finding a player by name, the way people type it: "aj brown", "jamarr", "st brown".

export type IndexPlayer = PlayerIndex["players"][number];

/** Lower case, without accents, dots, apostrophes or hyphens: "Amon-Ra St. Brown" is "amonra st brown". */
export const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f.'’`-]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
/** "Kenneth Walker III" is "Kenneth Walker" to some. */
export const withoutSuffix = (name: string) => name.trim().replace(/\s+(Jr\.?|Sr\.?|I{2,3}|IV|V)$/, "");
const squash = (s: string) => plain(s).replaceAll(" ", "");

/**
 * How well a name answers what was typed: 0 is best, null is no match. Every word typed must
 * begin a word of the name; failing that, the letters typed must be in it in a row, so
 * "amon ra" and "de von" still find their man.
 */
export function rank(name: string, typed: string): number | null {
  const words = plain(name).split(" ");
  const asked = plain(typed).split(" ").filter(Boolean);
  if (!asked.length) return null;
  if (asked.every((a) => words.some((w) => w.startsWith(a)))) {
    // The last name first: "brown" is more likely A.J. Brown than Brown-somebody.
    return plain(name) === asked.join(" ") ? 0 : words.slice(1).some((w) => w === asked.at(-1)) ? 1 : words.slice(1).some((w) => w.startsWith(asked[0]!)) ? 2 : 3;
  }
  return squash(typed).length >= 3 && squash(name).includes(squash(typed)) ? 4 : null;
}

const latest = (p: IndexPlayer) => Math.max(...Object.keys(p.seasons).map(Number));
/** The best matches, then whoever played most recently, then by name. */
export function findPlayers(players: readonly IndexPlayer[], typed: string, limit = 8): IndexPlayer[] {
  return players
    .flatMap((p) => {
      const r = rank(p.name, typed);
      return r === null ? [] : [{ p, r }];
    })
    .sort((a, b) => a.r - b.r || latest(b.p) - latest(a.p) || a.p.name.localeCompare(b.p.name))
    .slice(0, limit)
    .map((x) => x.p);
}

/** Quarterbacks are compared with quarterbacks; the others all run and catch. */
export const comparable = (a: PositionGroup, b: PositionGroup) => (a === "QB") === (b === "QB");
