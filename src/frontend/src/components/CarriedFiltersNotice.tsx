import { useMemo, type ReactNode } from "react";
import { withUnits } from "../unit-words";
import { carriedFiltersOffer, type CarriedFilters } from "../carry-filters";
import { setupPhrases } from "../log-setups";
import type { HeldBeside } from "../held-beside";
import type { LogClock } from "../log-clock";
import { timeFrameWords } from "../filter-summary";

/**
 * Round LM-C14: the filters of the log open before, offered on this one
 * ("orders_nov.csv was filtered: ... Apply the same filters"), with what in
 * them this log does not have. Round LM-C76: also those of an earlier export
 * of the same process, with its targets and what was compared on it.
 */
export function CarriedFiltersNotice({ carried, dataset, activities, resources, columns, span, clock, caseIds, onApply, gone, held, onKeep, onHold, onCompare, onTogether, onDismiss, brought }: {
  carried: CarriedFilters;
  dataset: string;
  activities: readonly string[];
  resources: readonly string[];
  /** Round LM-C235: the names of this log's own columns. */
  columns?: readonly string[];
  span?: readonly [number, number] | null;
  clock?: LogClock;
  /** Round LM-C254: the ids of this log's cases, once they are loaded. */
  caseIds?: readonly string[] | null;
  onApply: (filters: CarriedFilters["filters"]) => void;
  /** Round LM-C358: both are lists of open cases, and so many of the earlier one's `cases` are not in this one any more. */
  gone?: { gone: number; cases: number } | null;
  /** Round QW: what was found of this log's cases when they were held against the earlier export; `onKeep` filters it to the unusual ones. */
  held?: Pick<HeldBeside, "ids" | "against"> | null;
  onKeep?: () => void;
  /** Round LM-C377: whether what was proposed with the earlier export has come about, in words. */
  brought?: ReactNode;
  /** Round QU: holds the cases of the later export against the earlier one's: which do what none did there, which take far longer. */
  onHold?: { later: string; earlier: string; go: () => void };
  /** Puts the two logs side by side, while the earlier one is still held by the page. */
  onCompare?: () => void;
  /** Round LM-C153: opens the two as one log, while the browser still has the earlier one's file. */
  onTogether?: () => void;
  onDismiss: () => void;
}) {
  const offer = useMemo(() => carriedFiltersOffer(carried, { activities, resources, columns, span, dataset, clock, caseIds }), [carried, activities, resources, columns, span, dataset, clock, caseIds]);
  const same = carried.from === dataset, more = !!carried.setup && (carried.setup.targets.length > 0 || (carried.setup.rules?.length ?? 0) > 0 || (carried.setup.tables?.length ?? 0) > 0 || (carried.setup.remedies?.length ?? 0) > 0 || (carried.setup.phases?.length ?? 0) > 0 || (carried.setup.notes ?? 0) > 0 || (carried.setup.reviewed ?? 0) > 0 || carried.setup.compare !== null);
  // Round LM-C76: nothing to take over, only a log to compare this one with.
  const nothing = !!carried.setup && !more && !offer.phrases.length;
  // Round LM-C235: nothing but columns that were added.
  const added = offer.filters.addedColumns, onlyColumns = !more && !!added && Object.values(offer.filters).filter((value) => value !== undefined).length === 1;
  // Round LM-C371: or nothing but the notes written on its cases.
  // Round LM-C373: and who looks into which of them.
  const notes = carried.setup?.notes ?? 0, reviewed = carried.setup?.reviewed ?? 0, onlyNotes = notes + reviewed > 0 && offer.phrases.length === (notes ? 1 : 0) + (reviewed ? 1 : 0) && setupPhrases(carried.setup!).length === offer.phrases.length;
  const did = more ? "set up" : onlyColumns ? "given columns" : "filtered";
  const button = (label: string, filters: CarriedFilters["filters"], title: string) => (
    <button type="button" className="lifecycle-steps-action" onClick={() => onApply(filters)} title={title}>{label}</button>
  );
  const as = `${more ? "Set up" : "Filter"} ${dataset} as ${carried.from} was`;
  const shown = "; the Filters panel shows the filters and can change them";
  const moved = offer.moved && button(more ? `Set this log up the same way, ${offer.moved.words}` : `Apply them ${offer.moved.words}`, offer.moved.filters, `${as}, with its time frame moved on to this log's${shown}`);
  // Round LM-C372: beside the button that moves the time frame on, which one this leaves.
  const still = moved && !offer.keepsNothing ? `, still ${timeFrameWords(offer.filters.timeFrom, offer.filters.timeTo) ?? ""}` : "";
  return (
    <div className="lifecycle-steps-notice carried-filters-notice" role="status">
      <p>
        {nothing ? gone ? <>This is a later list of open cases than <strong>{carried.from}</strong>.</> : <><strong>{carried.from}</strong> has the same columns and steps: another export of this process.</> : <><strong>{onlyNotes ? `${carried.from} ${!reviewed ? "has" : notes ? "was gone through:" : "says"}` : same ? `${carried.from} was ${did} before it was opened again:` : `${carried.from} was ${did}:`}</strong>{" "}
        {onlyColumns ? added.map(({ name }) => `“${name}”`).join(", ") : offer.phrases.length ? offer.phrases.map(withUnits).join(" · ") : "its settings were changed"}.</>}
        {offer.missing.length > 0 && <> This log {offer.missing.join(" and ")}{offer.keepsNothing ? ", so the same filters would keep no case" : onlyColumns ? ", so cases may have nothing in them" : ""}.</>}
        {gone && <> {gone.gone ? <><strong>{gone.gone.toLocaleString("en-US")}</strong> of the {gone.cases.toLocaleString("en-US")} cases open then {gone.gone === 1 ? "is" : "are"} no longer in it.</> : <>All {gone.cases.toLocaleString("en-US")} cases open then are still in it.</>}</>}
        {held && held.against === carried.from && <> {held.ids.length ? <><strong>{held.ids.length.toLocaleString("en-US")} {held.ids.length === 1 ? "case" : "cases"}</strong> of {dataset} {held.ids.length === 1 ? "is" : "are"} unusual beside it; the <a href="#/view/report">report</a> says why.</> : <>No case of {dataset} is unusual beside it.</>}</>}{brought}
      </p>
      <span className="carried-filters-actions">
        {gone && onCompare && <button type="button" className="lifecycle-steps-action" onClick={onCompare} title={`Which cases of ${carried.from} are closed, which moved on and which stand where they stood`}>What happened since?</button>}
        {!nothing && moved}
        {nothing ? null : offer.withoutTimeFrame
          ? button(moved ? "Leave out the time frame" : "Apply them without the time frame", offer.withoutTimeFrame, `${as}, leaving out its time frame${shown}`)
          : !(offer.keepsNothing && moved) && button(onlyNotes ? notes + reviewed === 1 ? "Bring it along" : "Bring them along" : more ? `Set this log up the same way${still}` : onlyColumns ? added.length === 1 ? "Add the same column" : "Add the same columns" : `Apply the same filters${still}`, offer.filters, onlyNotes ? `Show ${[notes && "your notes on", reviewed && "who looks into"].filter(Boolean).join(" and ")} the cases ${dataset} has as well` : `${as}${shown}`)}
        {onKeep && held && held.against === carried.from && held.ids.length > 0 && <button type="button" className="lifecycle-steps-action" onClick={onKeep} title="Filter the log to these cases, on every view">Keep only {held.ids.length === 1 ? "this case" : "these cases"}</button>}
        {onHold && <button type="button" className="lifecycle-steps-action" onClick={onHold.go} title={`Which cases of ${onHold.later} do what no case of ${onHold.earlier} does, take far longer, or go against the rules and targets set on it`}>What is unusual in {onHold.later === dataset ? "this one" : onHold.later}?</button>}
        {onCompare && !gone && <button type="button" className="lifecycle-steps-action" onClick={onCompare} title={`Put ${dataset} and ${carried.from} side by side: their times, steps and targets`}>Compare the two</button>}
        {onTogether && !gone && <button type="button" className="lifecycle-steps-action" onClick={onTogether} title={`Put ${carried.from} and ${dataset} together in one log. A case that is in both is read once, as the later one has it`}>Open both as one log</button>}
        <button type="button" className="btn-ghost" onClick={onDismiss}>Not now</button>
      </span>
    </div>
  );
}
