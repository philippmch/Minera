// Round RW: the steps counted once where they come in batches (once-steps.ts), in the Filters form.
import { useContext } from "react";
import { cutName } from "../display-label";
import { comesInBatches, countedEachTime, countedOnce, ONCE_WITHIN, onceOf, stepsCountedOnce } from "../once-steps";
import type { CaseCondition } from "../case-conditions";
import { plainDuration } from "../filter-summary";
import { numberFormat } from "../types";
import { KeepCommonStepsContext } from "./CommonStepsOffer";
import { NamePicker } from "./NamePicker";
import { WHOLE_LIST } from "./useRowsShown";

export function OnceStepsField({ steps, lines, onChange }: { /** As they read after the renames. */ steps: readonly string[]; lines: CaseCondition[][]; onChange: (lines: CaseCondition[][]) => void }) {
  const once = stepsCountedOnce({ stepConditions: lines }), free = steps.filter((name) => !once.includes(name));
  if (!steps.length) return null;
  return <div className="filters-activities" data-place="batches">
    <span className="filters-field-label">Count a step once where it comes in batches <small>(again within {plainDuration(onceOf(lines[0] ?? [])?.within ?? ONCE_WITHIN)}, with nothing else between: the first of them counts)</small></span>
    <div className="filters-chips">
      {once.map((name) => <button key={name} type="button" className="filters-chip picked" title="Count it every time again" aria-label={`Count ${name} every time`} onClick={() => onChange(countedEachTime(lines, [name]) ?? [])}>{cutName(name)} ×</button>)}
      {free.length > 0 && (free.length <= WHOLE_LIST ? <select aria-label="Step to count once" value="" onChange={(event) => { if (event.target.value) onChange(countedOnce(lines, [event.target.value])); }}>
        <option value="">Choose a step</option>
        {free.map((name) => <option key={name} value={name}>{cutName(name)}</option>)}
      </select> : <NamePicker names={free} label="Step to count once" action="Pick a step" onPick={(name) => onChange(countedOnce(lines, [name]))} />)}
    </div>
  </div>;
}

/** On the card of a step that comes in batches (`times` of its `events` right after itself, typically `wait` seconds later): counts a batch once, or each time again. */
export function BatchOnce({ name, times, events, wait }: { name: string; times: number; events: number; wait?: number }) {
  const offer = useContext(KeepCommonStepsContext), once = offer?.once?.includes(name) ?? false;
  if (!offer?.countOnce || !once && !(comesInBatches({ again: times, events }) && wait !== undefined && wait <= ONCE_WITHIN)) return null;
  return <div className="map-batch">
    <p>{once ? <>Counted once where it comes again within {plainDuration(ONCE_WITHIN)}.</> : <>Comes in batches: {numberFormat.format(times)} times right after itself.</>}</p>
    <button type="button" className="btn-ghost" disabled={offer.busy} title={once ? "Each time it is done counts, on every view" : `Again within ${plainDuration(ONCE_WITHIN)} is the same step still, on every view. Undo brings each one back.`} onClick={() => offer.countOnce!(name, !once)}>{once ? "Count every time" : "Count a batch once"}</button>
  </div>;
}
