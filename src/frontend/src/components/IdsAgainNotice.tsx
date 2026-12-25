import { useState } from "react";
import type { MineraExport } from "../types";
import { cutName } from "../display-label";
import { idsAgainSlices, type IdsAgain } from "../ids-again";
import { casesKeptWhole, keepCasesWhole } from "../log-pauses";
import { loadedTraces, useTraces } from "../mine-traces";
import { known, SLICED_EVENTS } from "../slices";
import { longDuration } from "../timing-overview";
import { useSliced } from "./useSliced";

/** Round LM-C180: a bag's tag or an invoice's number given out again reads as one case with months of nothing in the middle. */
export function IdsAgainNotice({ data, log, onApply }: { data: MineraExport; log: string; onApply: (found: IdsAgain) => void }) {
  const [kept, setKept] = useState(() => casesKeptWhole(log)), traces = loadedTraces(useTraces(data, !kept));
  const found = useSliced(() => kept || !traces.length ? known(null) : idsAgainSlices(traces, data.activities), [traces, kept], data.event_count <= SLICED_EVENTS);
  if (kept || !found) return null;
  const { cases, example: { id, ended, begins, wait } } = found;
  return (
    <div className="lifecycle-steps-notice" role="status">
      <p>
        <strong>{cases === 1 ? "1 case number seems" : `${cases.toLocaleString("en-US")} case numbers seem`} to have been used again later.</strong> “{id}” is over with “{cutName(ended)}” and begins anew
        with “{cutName(begins)}” {longDuration(wait / 1000)} later. Read as one case, the time between them counts as a wait.
      </p>
      <div className="query-actions">
        <button type="button" className="lifecycle-steps-action" onClick={() => onApply(found)}>Read them as cases of their own</button>
        <button type="button" className="btn-ghost" onClick={() => { keepCasesWhole(log); setKept(true); }}>Keep them whole</button>
      </div>
    </div>
  );
}
