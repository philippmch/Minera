import { useState } from "react";
import { cutName } from "../display-label";
import { casesKeptWhole, keepCasesWhole } from "../log-pauses";
import { loadedTraces, useTraces } from "../mine-traces";
import { known, SLICED_EVENTS } from "../slices";
import { stepDetailSlices, type StepDetails } from "../step-details";
import type { MineraExport } from "../types";
import { useSliced } from "./useSliced";

/** Kept apart from what is said of pauses in the cases, which has the same store. */
const keptAs = (log: string) => `${log} (step details)`;

/** Round OS: a step whose events differ by another column ("StatusNotification" by its "status"), or codes that mean several things. */
export function StepDetailsNotice({ data, log, onApply }: { data: MineraExport; log: string; onApply: (found: StepDetails) => void }) {
  const [kept, setKept] = useState(() => casesKeptWhole(keptAs(log))), traces = loadedTraces(useTraces(data, !kept));
  const found = useSliced(() => kept || !traces.length ? known(null) : stepDetailSlices(traces, data.activities.map(({ name }) => name)), [traces, kept], data.event_count <= SLICED_EVENTS);
  if (kept || !found) return null;
  const { column, steps, example: { step, says }, become } = found, told = says.slice(0, 4).map((text) => `“${cutName(text)}”`), more = says.length - told.length;
  const list = more > 0 ? `${told.join(", ")} and ${more} more` : told.length > 1 ? `${told.slice(0, -1).join(", ")} ${steps ? "and" : "or"} ${told.at(-1)}` : told[0];
  return (
    <div className="lifecycle-steps-notice" role="status">
      {steps ? <p>
        <strong>“{cutName(step)}” comes several times a case, each time with another “{cutName(column)}”</strong>: {list}.
        {steps.length > 1 && ` So do ${steps.length === 2 ? "one more step" : `${steps.length - 1} more steps`}.`} Read as one step, nothing tells which of them a case went through.
      </p> : <p>
        <strong>One code stands for different steps</strong>: by “{cutName(column)}”, “{cutName(step)}” is {list}. Read with it, {become.toLocaleString("en-US")} steps are told apart.
      </p>}
      <div className="query-actions">
        <button type="button" className="lifecycle-steps-action" onClick={() => onApply(found)}>{steps ? `Read ${steps.length === 1 ? "it with its" : "them with their"} “${cutName(column)}”` : `Read the steps with their “${cutName(column)}”`}</button>
        <button type="button" className="btn-ghost" onClick={() => { keepCasesWhole(keptAs(log)); setKept(true); }}>Keep the steps as they are</button>
      </div>
    </div>
  );
}
