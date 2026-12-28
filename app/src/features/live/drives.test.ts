import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { DriveRow } from "./analysis.ts";
import { driveKind, resultText } from "./drives.ts";

const drive = (result: string | null, over = true) => ({ id: "1", team: "KC", result, description: null, isScore: false, over, plays: [] }) as DriveRow["drive"];

describe("driveKind", () => {
  it("sorts every result ESPN gives; the other team's touchdown is no touchdown drive", () => {
    const kinds = { Touchdown: "touchdown", "Field Goal": "fieldGoal", Interception: "lost", "Interception Touchdown": "lost", Fumble: "lost", "Fumble Return Touchdown": "lost", "Fumble Touchdown": "lost", Downs: "lost", Safety: "lost", "Blocked Punt, Downs": "lost", Punt: "none", "Punt Touchdown": "none", "Missed FG": "none", "Blocked FG": "none", "End of Half": "none", "End of Game": "none" };
    for (const [result, kind] of Object.entries(kinds)) expect(driveKind(drive(result)), result).toBe(kind);
  });
  it("gives nothing away about a drive the viewer is still in", () => {
    expect(driveKind(drive("Touchdown", false))).toBe("open");
  });
  it("matches ESPN's own score flag on every fixture drive", () => {
    const dir = join(import.meta.dirname, "../../lib/espn/fixtures");
    let n = 0;
    for (const f of readdirSync(dir).filter((x) => x.startsWith("summary-"))) {
      const game = JSON.parse(readFileSync(join(dir, f), "utf8")) as { drives?: { previous: { displayResult?: string; isScore?: boolean }[] } };
      for (const d of game.drives?.previous ?? []) {
        n++;
        const kind = driveKind(drive(d.displayResult ?? null));
        if (kind === "touchdown" || kind === "fieldGoal") expect(d.isScore).toBe(true);
      }
    }
    expect(n).toBeGreaterThan(100);
  });
});

describe("resultText", () => {
  it("stops shouting", () => {
    expect(["END OF HALF", "MISSED FG", "Punt", null].map(resultText)).toEqual(["End of Half", "Missed FG", "Punt", "—"]);
  });
});
