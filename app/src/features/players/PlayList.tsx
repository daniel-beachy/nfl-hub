import { memo, useEffect, useId, useMemo, useRef, type KeyboardEvent } from "react";
import type { PassResult } from "../../../../shared/players.ts";
import type { PlayText } from "../../ui/field/model.ts";
import { Mark, type AnyPlay, type PlayState } from "../../ui/field/parts.tsx";
import { Segmented } from "../../ui/primitives.tsx";
import css from "./Players.module.css";

// The plays on the field as a list. Choosing one here rings it on the field, and the other
// way round: both read and set the same choice.

export const SORTS = ["order", "best", "worst"] as const;
export type Sort = (typeof SORTS)[number];
const SORT_OPTIONS = [{ value: "order", label: "In order" }, { value: "best", label: "Best" }, { value: "worst", label: "Worst" }] as const;

/** `key` stays with its play whatever the filters, so a row is not drawn again when others come and go. */
export interface ListedPlay { key: string; play: AnyPlay; text: PlayText; result: PassResult }

const Row = memo(function Row({ id, item, chosen, onPick }: { id: string; item: ListedPlay; chosen: boolean; onPick: (p: AnyPlay) => void }) {
  const t = item.text;
  return (
    <li id={id} role="option" aria-selected={chosen} onClick={() => onPick(item.play)}>
      <Mark result={item.result} />
      <span>
        <b>{t.title}</b>
        {t.who && <span>{t.who}</span>}
        {chosen && t.where && <span>{t.where}</span>}
        <small>{t.when}</small>
      </span>
      <span className={css.epa}>{t.epa}</span>
    </li>
  );
});

export function PlayList({ noun, plays, state, sort, onSort }: { noun: string; plays: readonly ListedPlay[]; state: PlayState; sort: Sort; onSort: (s: Sort) => void }) {
  const id = useId();
  const box = useRef<HTMLUListElement>(null);
  const list = useMemo(() => (sort === "order" ? plays : [...plays].sort((a, b) => (sort === "best" ? b.play.epa - a.play.epa : a.play.epa - b.play.epa))), [plays, sort]);
  const at = state.selected === null ? -1 : list.findIndex((x) => x.play === state.selected);
  const { select } = state;

  // Bring the chosen play into view inside the list, without moving the page.
  useEffect(() => {
    const ul = box.current;
    const li = ul?.children[at] as HTMLElement | undefined;
    if (!ul || !li) return;
    if (li.offsetTop < ul.scrollTop) ul.scrollTop = li.offsetTop;
    else if (li.offsetTop + li.offsetHeight > ul.scrollTop + ul.clientHeight) ul.scrollTop = li.offsetTop + li.offsetHeight - ul.clientHeight;
  }, [at, list]);

  const onKey = (e: KeyboardEvent) => {
    const to = { ArrowDown: Math.min(list.length - 1, at + 1), ArrowUp: Math.max(0, at - 1), Home: 0, End: list.length - 1 }[e.key];
    if (to === undefined || !list.length) return;
    e.preventDefault();
    select(list[to]!.play);
  };
  return (
    <section className={css.plays} aria-label={`List of ${noun}s`}>
      <div className={css.playsHead}>
        <h3>
          {list.length.toLocaleString("en-US")} {noun}
          {list.length === 1 ? "" : "s"}
        </h3>
        <Segmented label="Order" options={SORT_OPTIONS} value={sort} onChange={onSort} />
      </div>
      <ul ref={box} role="listbox" aria-label={`${noun[0]!.toUpperCase()}${noun.slice(1)}s`} tabIndex={0} aria-activedescendant={at < 0 ? undefined : `${id}${list[at]!.key}`} onKeyDown={onKey}>
        {list.map((x) => (
          <Row key={x.key} id={`${id}${x.key}`} item={x} chosen={x.play === state.selected} onPick={select} />
        ))}
      </ul>
      {!list.length && <p className={css.note}>No {noun}s with these filters.</p>}
    </section>
  );
}
