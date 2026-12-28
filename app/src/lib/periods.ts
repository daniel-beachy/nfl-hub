const ORDINAL = ["", "1st", "2nd", "3rd", "4th"];

/** "Q3", "OT", and "2OT" and on in the playoffs. */
export const periodLabel = (n: number): string => (n <= 4 ? `Q${n}` : n === 5 ? "OT" : `${n - 4}OT`);

/** "3rd and 7", or null when there is no down. */
export const downLabel = (down: number | null, distance: number | null): string | null => (down === null ? null : `${ORDINAL[down]}${distance === null ? "" : ` and ${distance}`}`);

/** A delay or a wait: "38 s", and over a minute "4:05". */
export const waitText = (seconds: number): string => (seconds <= 60 ? `${seconds} s` : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`);
