import css from "./Field.module.css";
import { signed, type GapNumbers, type ZoneNumbers } from "./model.ts";

// The text equivalent of each drawing: the same plays as numbers, zone by zone or gap by gap.

const pct = (v: number) => `${Math.round(v * 100)}%`;

export function ZoneTable({ zones, noun }: { zones: readonly ZoneNumbers[]; noun: "throw" | "target" }) {
  return (
    <details className={css.table}>
      <summary>The numbers by zone</summary>
      <div>
        <table>
          <thead>
            <tr>
              <th scope="col">Zone</th><th scope="col">{noun === "throw" ? "Throws" : "Targets"}</th><th scope="col">Complete</th><th scope="col">Yards</th><th scope="col">TD</th><th scope="col">INT</th><th scope="col">EPA each</th>
            </tr>
          </thead>
          <tbody>
            {zones.map((z) => (
              <tr key={z.label}>
                <th scope="row">{z.label}</th>
                <td>{z.throws}{z.league && <small>{pct(z.share)}, league {pct(z.league.share)}</small>}</td>
                <td>{z.compPct === null ? "–" : pct(z.compPct)}{z.league?.compPct != null && <small>league {pct(z.league.compPct)}</small>}</td>
                <td>{z.yards}</td>
                <td>{z.touchdowns}</td>
                <td>{z.interceptions}</td>
                <td>{z.epaEach === null ? "–" : signed(z.epaEach)}{z.league?.epaEach != null && <small>league {signed(z.league.epaEach)}</small>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function GapTable({ gaps }: { gaps: readonly GapNumbers[] }) {
  return (
    <details className={css.table}>
      <summary>The numbers by gap</summary>
      <div>
        <table>
          <thead>
            <tr>
              <th scope="col">Gap</th><th scope="col">Runs</th><th scope="col">Yards</th><th scope="col">Yards a run</th><th scope="col">TD</th><th scope="col">EPA each</th>
            </tr>
          </thead>
          <tbody>
            {gaps.map((z) => (
              <tr key={z.label}>
                <th scope="row">{z.label}</th>
                <td>{z.runs}</td>
                <td>{z.yards}</td>
                <td>{z.perRun === null ? "–" : z.perRun.toFixed(1)}{z.league?.perRun != null && <small>league {z.league.perRun.toFixed(1)}</small>}</td>
                <td>{z.touchdowns}</td>
                <td>{z.epaEach === null ? "–" : signed(z.epaEach)}{z.league?.epaEach != null && <small>league {signed(z.league.epaEach)}</small>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
