import type { SeasonType } from "../../../../shared/players.ts";
import type { RefObject } from "react";
import { useKeptFocus } from "../../lib/useKeptFocus.ts";
import { Segmented } from "../../ui/primitives.tsx";
import css from "./Players.module.css";

// The two choices at the top of a player's and a team's page.

export function SeasonSelect({ season, seasons, onChange, choseRef }: { season: number; seasons: readonly number[]; onChange: (s: number) => void; /** For a page that draws the box again when it is used: see useKeptFocus. */ choseRef?: RefObject<boolean> }) {
  const box = useKeptFocus<HTMLLabelElement>(choseRef, (l) => l.querySelector("select"));
  return (
    <label ref={box} className={css.pick}>
      <span>Season</span>
      <select value={season} onChange={(e) => {
        if (choseRef) choseRef.current = true;
        onChange(Number(e.target.value));
      }}>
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
