import type { DriveRow } from "./analysis.ts";

// What a drive came to, for its color and its mark on the field (L3).

export type DriveKind = "touchdown" | "fieldGoal" | "lost" | "none" | "open";

export const DRIVE_KINDS: Record<Exclude<DriveKind, "open">, { label: string; color: string }> = {
  touchdown: { label: "Touchdown", color: "var(--play-touchdown)" },
  fieldGoal: { label: "Field goal", color: "var(--play-complete)" },
  lost: { label: "Turnover, downs or safety", color: "var(--play-interception)" },
  none: { label: "Punt, missed kick or clock", color: "var(--play-incomplete)" },
};

/** By ESPN's word for the result. "Interception Touchdown" is the other team's touchdown. */
export function driveKind(d: DriveRow["drive"]): DriveKind {
  if (!d.over) return "open";
  const r = d.result ?? "";
  if (/^touchdown$/i.test(r)) return "touchdown";
  if (/^field goal$/i.test(r)) return "fieldGoal";
  if (/interception|fumble|downs|safety/i.test(r)) return "lost";
  return "none";
}

/** ESPN shouts now and then: "END OF HALF", "MISSED FG". */
export const resultText = (result: string | null): string => (result ? result.replace(/^TOUCHDOWN$/, "Touchdown").replace(/^DOWNS$/, "Downs").replace(/\bMISSED\b/, "Missed").replace(/^END OF (HALF|GAME)$/, (_, w: string) => `End of ${w[0]}${w.slice(1).toLowerCase()}`) : "—");
