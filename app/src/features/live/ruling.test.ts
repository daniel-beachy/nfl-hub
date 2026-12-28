import { describe, expect, it } from "vitest";
import type { TeamId } from "../../../../shared/teams.ts";
import { gainOn, giveaways, ruling } from "./ruling.ts";

// The league's own descriptions, as ESPN sent them for real games.

const lost = (text: string, offense: TeamId, home: TeamId, away: TeamId, more: { type?: string; turnover?: boolean } = {}) =>
  giveaways({ text, type: more.type ?? "Play", turnover: more.turnover ?? false, start: { team: offense } }, home, away);
const gain = (text: string, offense: TeamId, yardsToEndzone: number, yards: number | null = null) => gainOn({ text, yards, start: { team: offense, yardsToEndzone } });

describe("giveaways", () => {
  it("counts interceptions and fumbles the other team recovered, not a team's own", () => {
    expect(lost("L.Jackson pass short right intended for C.Kolar INTERCEPTED by C.Schwesinger at CLV 14.", "BAL", "CLE", "BAL")).toEqual(["BAL"]);
    expect(lost("M.Ryan FUMBLES (Aborted) at HST 40, RECOVERED by HST-C.Kirksey at HST 42.", "IND", "HOU", "IND")).toEqual(["IND"]);
    expect(lost("M.Ryan FUMBLES (Aborted) at HST 47, and recovers at 50.", "IND", "HOU", "IND")).toEqual([]);
    expect(lost("J.Jacobs left guard to PHI 7 for 2 yards (R.Blankenship). FUMBLES (R.Blankenship), recovered by GB-T.Kraft at PHI 8.", "GB", "PHI", "GB")).toEqual([]);
  });

  it("does not count a blocked kick, whatever ESPN's flag says", () => {
    const flagged = { type: "Blocked Field Goal", turnover: true };
    expect(lost("C.Ryland 46 yard field goal is BLOCKED (B.Bresee), Center-A.Brewer, Holder-B.Gillikin.", "ARI", "NO", "ARI", flagged)).toEqual([]);
    expect(lost("T.Bass 49 yard field goal is BLOCKED (M.Adams), Center-R.Ferguson, Holder-S.Martin, RECOVERED by PIT-Ni.Herbig at BUF 34.", "BUF", "BUF", "PIT", flagged)).toEqual([]);
  });

  it("charges a fumbled return to the returning team", () => {
    expect(lost("J.Elliott kicks 66 yards from PHI 35 to GB -1. K.Nixon to GB 27 for 28 yards (O.Burks). FUMBLES (O.Burks), RECOVERED by PHI-J.Trotter at GB 28.", "PHI", "PHI", "GB", { type: "Kickoff" })).toEqual(["GB"]);
    expect(lost("C.Little punts 40 yards to BLT 12. T.Wallace MUFFS catch, RECOVERED by JAX-D.Clark at BLT 11.", "JAX", "JAX", "BAL", { type: "Punt" })).toEqual(["BAL"]);
  });

  it("counts each change of hands on a play with several", () => {
    const text = "J.Hurts pass short middle intended for A.Brown INTERCEPTED by D.Hand at LAC 17. D.Hand to LAC 24 for 7 yards (W.Shipley). FUMBLES (W.Shipley), RECOVERED by PHI-J.Hurts at LAC 32. J.Hurts to LAC 33 for -1 yards (J.Caldwell). FUMBLES (J.Caldwell), touched at LAC 32, RECOVERED by LAC-T.Dye at LAC 32.";
    expect(lost(text, "PHI", "LAC", "PHI", { turnover: true })).toEqual(["PHI", "LAC", "PHI"]);
  });

  it("goes by the ruling that stood", () => {
    expect(lost("J.Hurts pass INTERCEPTED by R.Mickens at PHI 40.The Replay Official reviewed the interception ruling, and the play was REVERSED.J.Hurts pass incomplete deep middle.", "PHI", "LAC", "PHI")).toEqual([]);
    expect(lost("C.Wentz pass INTERCEPTED by D.Williams at JAX 27. PENALTY on JAX-R.Robertson-Harris, Defensive Offside, 5 yards, enforced at WAS 25 - No Play.", "WAS", "WAS", "JAX", { turnover: true })).toEqual([]);
    expect(ruling("a run, and the play was REVERSED.a pass, TOUCHDOWN. TWO-POINT CONVERSION ATTEMPT. D.Mills pass to J.Higgins is intercepted.")).toBe("a pass, TOUCHDOWN.");
  });

  it("a ball fumbled out of the end zone is lost; ESPN's flag counts where the text is a short form", () => {
    expect(lost("P.Mahomes pass short left to M.Hardman to BUF 1 for 2 yards. FUMBLES (J.Poyer), ball out of bounds in End Zone, Touchback.", "KC", "BUF", "KC")).toEqual(["KC"]);
    expect(lost("Geno Stone 32 Yd Interception Return (Evan McPherson Kick)", "NE", "CIN", "NE", { type: "Interception Return Touchdown", turnover: true })).toEqual(["NE"]);
  });
});

describe("gainOn", () => {
  it("leaves penalty yards out and stops at the offense's own foul", () => {
    // ESPN's statYardage for these: -19, -21, 23, 2.
    expect(gain("K.Murray left end to NO 22 for 8 yards (C.Granderson).\nPENALTY on ARZ-H.Froholdt, Offensive Holding, 10 yards, enforced at NO 29.", "ARI", 30, -19)).toBe(1);
    expect(gain("D.Prescott pass short left to G.Pickens pushed ob at SF 19 for 9 yards (D.Lenoir).\nPENALTY on DAL-G.Pickens, Taunting, 15 yards, enforced at SF 19.", "DAL", 28, -21)).toBe(9);
    expect(gain("L.Jackson to HST 40 for 8 yards. PENALTY on HST-A.Man, Face Mask, 15 yards, enforced at HST 40.", "BAL", 48, 23)).toBe(8);
    expect(gain("J.Jacobs up the middle to 50 for 7 yards (M.Hooker).PENALTY on GB-J.Morgan, Offensive Holding, 10 yards, enforced at GB 45.", "GB", 57, -18)).toBe(2);
  });

  it("reads sacks, laterals, bad snaps and plays that gain nothing", () => {
    expect(gain("J.Love sacked at GB 16 for -11 yards (J.Houston). FUMBLES (J.Houston), RECOVERED by DAL-J.Houston at GB 15. J.Houston to GB 12 for 3 yards.", "GB", 73, 0)).toBe(-11);
    expect(gain("S.Darnold pass short left to T.Marshall to CAR 38 for 1 yard. Lateral to C.Hubbard to TB 33 for 29 yards.", "CAR", 63)).toBe(30);
    expect(gain("C.Stroud to HST 13 for -4 yards. FUMBLES, and recovers at HST 5. C.Stroud pass deep right to X.Hutchinson to LAC 49 for 34 yards (E.Jackson).", "HOU", 83)).toBe(34);
    expect(gain("J.Burrow pass deep middle INTERCEPTED by C.Sutton at PIT 15. C.Sutton pushed ob at PIT 21 for 6 yards.", "CIN", 43, -7)).toBe(0);
    expect(gain("Geno Stone 32 Yd Interception Return (Evan McPherson Kick)", "NE", 60, 32)).toBe(0);
    // The box score of 401873139 counts nothing for this one; 24 is the defense's return (Z1-3).
    expect(gain("T.DeVito FUMBLES (Aborted) at NE 34, touched at NE 34, RECOVERED by KC-D.Tranquill at NE 35. D.Tranquill to NE 11 for 24 yards (J.Wilson).", "NE", 62, 24)).toBe(0);
    expect(gain("K.Black left end to DAL 47 for no gain (Q.Williams).", "SF", 47, 1)).toBe(0);
    expect(gain("Romeo Doubs 15 Yd pass from Jordan Love (Brandon McManus Kick)", "GB", 15, 15)).toBe(15);
  });
});
