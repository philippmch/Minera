import { useState } from "react";
import type { MineraExport } from "../types";
import { cutName } from "../display-label";
import { casePartSlices, partFrom, type CaseParts } from "../case-parts";
import { casesKeptWhole, keepCasesWhole } from "../log-pauses";
import { loadedTraces, useTraces } from "../mine-traces";
import { shareText } from "../share-words";
import { known, SLICED_EVENTS } from "../slices";
import { useSliced } from "./useSliced";

/** Kept apart from what is said of pauses in the cases, which has the same store. */
const keptAs = (log: string) => `${log} (parts)`;

/** Round LM-C220: an order with several items or tests that each go their own way reads as one case that does every step again and again. */
export function CasePartsNotice({ data, log, onApply }: { data: MineraExport; log: string; onApply: (found: CaseParts) => void }) {
  const [kept, setKept] = useState(() => casesKeptWhole(keptAs(log))), traces = loadedTraces(useTraces(data, !kept));
  const found = useSliced(() => kept || !traces.length ? known(null) : casePartSlices(traces), [traces, kept], data.event_count <= SLICED_EVENTS);
  if (kept || !found) return null;
  const { column, several, example: { id, parts } } = found, named = parts.slice(0, 3).map((part) => `“${cutName(part)}”`), more = parts.length - named.length;
  const from = partFrom(column);
  return (
    <div className="lifecycle-steps-notice" role="status">
      {from ? <p>
        <strong>{shareText(several, 1)} of the cases have rows in several {from}s.</strong> “{cutName(id)}” is in {named.join(", ")}{more > 0 ? ` and ${more} more` : ""}.
        If each {from} numbers its cases from the start, these are different cases read as one.
      </p> : <p>
        <strong>{shareText(several, 1)} of the cases hold several “{cutName(column)}” that go side by side.</strong> “{cutName(id)}” has {named.join(", ")}{more > 0 ? ` and ${more} more` : ""}.
        Their steps mix, so paths look more varied and waits between steps shorter than they are.
      </p>}
      <div className="query-actions">
        <button type="button" className="lifecycle-steps-action" onClick={() => onApply(found)}>{from ? `Keep each ${from}’s cases apart` : `Read each “${cutName(column)}” as a case`}</button>
        <button type="button" className="btn-ghost" onClick={() => { keepCasesWhole(keptAs(log)); setKept(true); }}>Keep the cases whole</button>
      </div>
    </div>
  );
}
