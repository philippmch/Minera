import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { noProcess } from "../booked-hours";
import { workedSpellSlices, type WorkedSpells } from "../csv-worked-spells";
import { SLICED_EVENTS } from "../slices";
import { useSliced } from "./useSliced";

/** Round LM-C267: job cards with a row for each clock-on and clock-off; one click reads the spells of a step as one step. Round LM-C268: also those of one shift after the other. Round LM-C272: and of several people at once. */
export function WorkedSpellsNotice({ data, onApply }: { data: MineraExport; onApply: (found: WorkedSpells) => void }) {
  const traces = loadedTraces(useTraces(data, true)), found = useSliced(() => workedSpellSlices(traces), [traces], data.event_count <= SLICED_EVENTS);
  // Round LM-C272: of a time sheet whose entries follow in no order no step goes on.
  if (!found || noProcess(traces)) return null;
  return (
    <div className="lifecycle-steps-notice" role="status">
      {!found.again ? <p>
        <strong>{found.beside.toLocaleString("en-US")} of {found.rows.toLocaleString("en-US")} rows are of somebody else at the same step at the same time.</strong>{" "}
        Each counts as a step, so steps that several people do together seem to be done again. Read as one, a step runs from its first start to its last end and is that of the one who did most of it, with the others beside it.
      </p> : <p>
        <strong>{found.again.toLocaleString("en-US")} of {found.rows.toLocaleString("en-US")} rows go on with a step {found.handed ? found.handed === found.again ? "the shift before had begun." : `that was already begun, ${found.handed.toLocaleString("en-US")} of them after a change of shift.` : "the same person had stopped"}</strong>
        {found.handed ? "" : ", after a break or a night, as job cards and time clocks record work."}{" "}
        Each counts as a step, so steps seem to be done again. Read as one, a step runs from its first start to its last end, and any time between counts as on hold.{found.beside ? ` So are the ${found.beside.toLocaleString("en-US")} rows of somebody else at the same step at the same time.` : ""}
      </p>}
      <button type="button" className="lifecycle-steps-action" onClick={() => onApply(found)}>Read them as one step</button>
    </div>
  );
}
