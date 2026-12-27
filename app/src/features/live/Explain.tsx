import { createContext, useContext, useId, type ReactNode } from "react";
import type { GameView } from "../../lib/espn/timeshift.ts";
import type { Analysis } from "./analysis.ts";
import { explain, type StatId } from "./explainers.ts";
import css from "../../ui/Term.module.css";

// A stat's name drawn as a button; tapping it opens its explainer (M2-7). The game page
// provides the delayed view and its analysis, so examples come from plays already seen.

const GameContext = createContext<{ view: GameView | null; analysis: Analysis | null }>({ view: null, analysis: null });

export function ExplainProvider({ view, analysis, children }: { view: GameView | null; analysis: Analysis | null; children: ReactNode }) {
  return <GameContext.Provider value={{ view, analysis }}>{children}</GameContext.Provider>;
}

export function Explain({ stat, children }: { stat: StatId; children: ReactNode }) {
  const id = useId();
  const { view, analysis } = useContext(GameContext);
  return (
    <>
      <button type="button" className={css.term} popoverTarget={id} data-explain={stat}>
        {children}
      </button>
      <ExplainPopover id={id} stat={stat} view={view} analysis={analysis} />
    </>
  );
}

function ExplainPopover({ id, stat, view, analysis }: { id: string; stat: StatId; view: GameView | null; analysis: Analysis | null }) {
  const e = explain(stat, view, analysis);
  return (
    <div id={id} popover="auto" className={css.popover} role="dialog" aria-label={e.title}>
      <h3>{e.title}</h3>
      <p>{e.what}</p>
      <h4>How it is worked out</h4>
      <p>{e.how}</p>
      <h4>What is good</h4>
      <p>{e.good}</p>
      {e.example && (
        <>
          <h4>In this game</h4>
          <p data-example>{e.example}</p>
        </>
      )}
      <button type="button" className={css.close} popoverTarget={id} popoverTargetAction="hide">
        Close
      </button>
    </div>
  );
}
