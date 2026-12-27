import { useId, type ReactNode } from "react";
import css from "./Term.module.css";

/** A word that explains itself: tapping it opens a short text. The Live pages have their own (Explain.tsx), with examples from the game. */
export function Term({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  const id = useId();
  return (
    <>
      <button type="button" className={css.term} popoverTarget={id}>
        {children}
      </button>
      <div id={id} popover="auto" className={css.popover} role="dialog" aria-label={title}>
        <h3>{title}</h3>
        <p>{text}</p>
        <button type="button" className={css.close} popoverTarget={id} popoverTargetAction="hide">
          Close
        </button>
      </div>
    </>
  );
}
