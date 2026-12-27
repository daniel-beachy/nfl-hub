import { useMemo } from "react";
import type { LeftOut, PassPlay, PassZones } from "../../../../shared/players.ts";
import type { FieldView } from "../../lib/prefs.ts";
import { Segmented } from "../primitives.tsx";
import { Field } from "./Field.tsx";
import { passExtent, type Extent } from "./geometry.ts";
import type { PlayState } from "./parts.tsx";
import { passPeak, PassSideView } from "./SideView.tsx";

// Throws in any of the three views, with the switch between them. The page keeps the
// choice (prefs.ts remembers one for a single field and one for comparing).

const VIEWS = [{ value: "broadcast", label: "Broadcast" }, { value: "side", label: "Side" }, { value: "overhead", label: "Overhead" }] as const;

export interface PassFieldProps {
  label: string;
  /** Every throw that could be shown; `show` narrows them, and nothing moves or changes scale when it does. */
  plays: readonly PassPlay[];
  show?: (p: PassPlay) => boolean;
  focus?: ((p: PassPlay) => boolean) | null;
  view: FieldView;
  /** Leave out when the page draws the switch itself (`ViewSwitch`), once for two fields. */
  onView?: (v: FieldView) => void;
  /** Leave out when `show` narrows the plays: the league's numbers cover everything. */
  league?: PassZones | null;
  leftOut?: LeftOut;
  /** For two fields that are compared, the same for both: far enough and high enough for either. */
  extent?: Extent;
  peak?: number;
  state?: PlayState;
}

export const ViewSwitch = ({ view, onView }: { view: FieldView; onView: (v: FieldView) => void }) => <Segmented label="View" options={VIEWS} value={view} onChange={onView} />;

export function PassField({ label, plays, show, focus, view, onView, league, leftOut, extent: wide, peak: high, state }: PassFieldProps) {
  const extent = useMemo(() => wide ?? passExtent(plays.flatMap((p) => p.airYards ?? [])), [wide, plays]);
  const peak = useMemo(() => high ?? passPeak(plays), [high, plays]);
  const shown = useMemo(() => plays.filter((p) => (!show || show(p)) && (!focus || focus(p))), [plays, show, focus]);
  const controls = onView && <ViewSwitch view={view} onView={onView} />;
  if (view === "side") return <PassSideView label={label} plays={shown} controls={controls} extent={extent} peak={peak} league={league} leftOut={leftOut} state={state} />;
  return <Field label={label} plays={plays} show={show} focus={focus} camera={view} controls={controls} extent={extent} league={league} leftOut={leftOut} state={state} />;
}
