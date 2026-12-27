import { METRIC_BY_ID, type PlayerSeasonType, type PositionGroup } from "../../../../shared/players.ts";
import { formatMetric } from "../../lib/metrics.ts";
import { Term } from "../../ui/Term.tsx";
import { everything, headline, type Figure } from "./headline.ts";
import css from "./Players.module.css";

/** Where he stands among qualified players of his position, as a bar and in words. A metric that is neither good nor bad gets a plain marker. */
function Percentile({ f }: { f: Figure }) {
  if (f.percentile === null) return null;
  const neutral = METRIC_BY_ID[f.id].higherIsBetter === null;
  return (
    <div className={css.percentile} data-neutral={neutral}>
      <span className={css.bar} aria-hidden="true">
        <span style={{ width: `${f.percentile}%` }} />
      </span>
      <small>
        {neutral ? "Higher" : "Better"} than {f.percentile}%
      </small>
    </div>
  );
}

export function Headline({ group, season }: { group: PositionGroup; season: PlayerSeasonType }) {
  return (
    <dl className={css.figures}>
      {headline(group, season).map((f) => {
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

export function EveryNumber({ group, season }: { group: PositionGroup; season: PlayerSeasonType }) {
  return (
    <details className={css.every}>
      <summary>Every number</summary>
      <div className={css.groups}>
        {everything(group, season).map((g) => (
          <section key={g.label}>
            <h3>{g.label}</h3>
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
