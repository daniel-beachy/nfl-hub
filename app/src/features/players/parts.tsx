import type { SeasonType } from "../../../../shared/players.ts";
import { Segmented } from "../../ui/primitives.tsx";
import css from "./Players.module.css";

// The two choices at the top of a player's and a team's page.

export function SeasonSelect({ season, seasons, onChange }: { season: number; seasons: readonly number[]; onChange: (s: number) => void }) {
  return (
    <label className={css.pick}>
      <span>Season</span>
      <select value={season} onChange={(e) => onChange(Number(e.target.value))}>
        {(seasons.includes(season) ? seasons : [season, ...seasons]).map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </label>
  );
}

export const TypeSwitch = ({ type, onChange }: { type: SeasonType; onChange: (t: SeasonType) => void }) => (
  <Segmented label="Part of the season" options={[{ value: "reg", label: "Regular season" }, { value: "post", label: "Playoffs" }]} value={type} onChange={onChange} />
);
