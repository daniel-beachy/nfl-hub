import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { getTeam, type TeamId } from "../../../../shared/teams.ts";
import { findPlayers, type IndexPlayer } from "./search.ts";
import css from "./Players.module.css";

/** Type a name, pick a player. Two men of one name are told apart by position, team and season. */
export function PlayerSearch({ label, placeholder = label, players, season, loading = false, failed = false, onPick }: { label: string; placeholder?: string; players: readonly IndexPlayer[]; /** Whose team to show; by default each one's latest. */ season?: number; /** The list of players is not here yet. */ loading?: boolean; /** It could not be loaded, so nobody can be found. */ failed?: boolean; onPick: (p: IndexPlayer) => void }) {
  const id = useId();
  const [typed, setTyped] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const found = useMemo(() => findPlayers(players, typed), [players, typed]);
  const showing = open && typed.trim() !== "";
  const pick = (p: IndexPlayer | undefined) => {
    if (!p) return;
    setTyped("");
    setOpen(false);
    onPick(p);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") return setOpen(false);
    if (!found.length || typed.trim() === "") return;
    if (e.key === "Enter") {
      e.preventDefault();
      pick(found[at]);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      setAt((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + found.length) % found.length);
    }
  };
  const detail = (p: IndexPlayer) => {
    const latest = String(season ?? Math.max(...Object.keys(p.seasons).map(Number)));
    const teams = (p.seasons[latest] ?? []).map((t) => getTeam(t as TeamId).name).join(", ");
    return `${p.position ?? p.positionGroup}, ${teams}${season === undefined ? ` ${latest}` : ""}`;
  };
  return (
    <div className={css.search}>
      <input
        type="search" role="combobox" aria-label={label} placeholder={placeholder} autoComplete="off" autoCorrect="off" spellCheck={false} enterKeyHint="go" value={typed}
        aria-expanded={showing} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={showing && found.length ? `${id}-${at}` : undefined}
        onChange={(e) => {
          setTyped(e.target.value);
          setAt(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKey}
      />
      {/* Pressing an option must not take the focus first, or the list would close under the finger. */}
      <ul id={`${id}-list`} role="listbox" aria-label={label} hidden={!showing || !found.length} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
        {found.map((p, i) => (
          <li key={p.id} id={`${id}-${i}`} role="option" aria-selected={i === at} onClick={() => pick(p)} onPointerMove={() => setAt(i)}>
            <b>{p.name}</b>
            <small>{detail(p)}</small>
          </li>
        ))}
      </ul>
      {showing && !found.length && <p role="status">{failed ? "The list of players could not be loaded" : loading ? "Loading the players…" : "Nobody by that name"}</p>}
    </div>
  );
}
