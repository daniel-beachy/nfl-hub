import { METRIC_BY_ID, type MetricId, type PlayerSeasonType, type PositionGroup } from "../../../../shared/players.ts";
import { formatMetric } from "../../lib/metrics.ts";
import { Term } from "../../ui/Term.tsx";
import { everything, headline, sharedHeadline, type Figure } from "./headline.ts";
import css from "./Players.module.css";

/** Where he stands among qualified players of his position, as a bar and in words. A metric that is neither good nor bad gets a plain marker. */
function Percentile({ f, side = 0 }: { f: Figure; side?: number }) {
  if (f.percentile === null) return null;
  const neutral = METRIC_BY_ID[f.id].higherIsBetter === null;
  const word = neutral ? "Higher" : "Better";
  return (
    <div className={css.percentile} data-neutral={neutral} data-side={side}>
      <span className={css.bar} aria-hidden="true">
        <span style={{ width: `${f.percentile}%` }} />
      </span>
      <small>
        {f.percentile === 100 ? (neutral ? "The highest" : "The best") : `${word} than ${f.percentile === 0 ? "nobody" : `${f.percentile}%`}`}
      </small>
    </div>
  );
}

export const Headline = ({ group, season }: { group: PositionGroup; season: PlayerSeasonType }) => <Figures figures={headline(group, season)} />;
export function Figures({ figures }: { figures: readonly Figure[] }) {
  return (
    <dl className={css.figures}>
      {figures.map((f) => {
        const m = METRIC_BY_ID[f.id];
        return (
          <div key={f.id} data-metric={f.id}>
            <dt>
              <Term title={m.label} text={m.description}>
                {m.label}
              </Term>
            </dt>
            <dd>
              <b>{formatMetric(f.id, f.value)}</b>
              <Percentile f={f} />
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export interface NumbersSide { id: string; name: string; group: PositionGroup; season: PlayerSeasonType }
function CompareTable({ sides, ids }: { sides: readonly NumbersSide[]; ids: readonly MetricId[] }) {
  return (
    <table className={css.compare}>
      <thead>
        <tr>
          <th scope="col">
            <span className="visually-hidden">Number</span>
          </th>
          {sides.map((s, k) => (
            <th key={s.id} scope="col">
              <span className={css.key} data-side={k} aria-hidden="true" />
              {s.name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {ids.map((id) => (
          <tr key={id} data-metric={id}>
            <th scope="row">
              <Term title={METRIC_BY_ID[id].label} text={METRIC_BY_ID[id].description}>
                {METRIC_BY_ID[id].label}
              </Term>
            </th>
            {sides.map((s, k) => (
              <td key={s.id}>
                <b>{formatMetric(id, s.season.metrics[id]!)}</b>
                <Percentile f={{ id, value: s.season.metrics[id]!, percentile: s.season.percentiles?.[id] ?? null }} side={k} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Two players' numbers in two columns. Only what both have: a number one of them lacks has nothing to stand against. */
export function CompareNumbers({ sides }: { sides: readonly [NumbersSide, NumbersSide] }) {
  const [a, b] = sides;
  const head = sharedHeadline(a, b);
  const rest = everything(a.group, a.season).flatMap((g) => {
    const ids = g.figures.map((f) => f.id).filter((id) => b.season.metrics[id] !== undefined);
    return ids.length ? [{ label: g.label, ids }] : [];
  });
  if (!rest.length) return null;
  return (
    <>
      {head.length > 0 && <CompareTable sides={sides} ids={head} />}
      <details className={css.every}>
        <summary>Every number they share</summary>
        {rest.map((g) => (
          <section key={g.label}>
            <h2>{g.label}</h2>
            <CompareTable sides={sides} ids={g.ids} />
          </section>
        ))}
      </details>
    </>
  );
}

export function EveryNumber({ group, season }: { group: PositionGroup; season: PlayerSeasonType }) {
  return (
    <details className={css.every}>
      <summary>Every number</summary>
      <div className={css.groups}>
        {everything(group, season).map((g) => (
          <section key={g.label}>
            <h2>{g.label}</h2>
            <dl>
              {g.figures.map((f) => {
                const m = METRIC_BY_ID[f.id];
                return (
                  <div key={f.id} data-metric={f.id}>
                    <dt>
                      <Term title={m.label} text={m.description}>
                        {m.label}
                      </Term>
                    </dt>
                    <dd>
                      <b>{formatMetric(f.id, f.value)}</b>
                      <Percentile f={f} />
                    </dd>
                  </div>
                );
              })}
            </dl>
          </section>
        ))}
      </div>
    </details>
  );
}
