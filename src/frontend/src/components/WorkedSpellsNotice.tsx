import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { workedSpellSlices } from "../csv-worked-spells";
import { SLICED_EVENTS } from "../slices";
import { useSliced } from "./useSliced";

/** Round LM-C267: job cards with a row for each clock-on and clock-off; one click reads the spells of a step as one step. */
export function WorkedSpellsNotice({ data, onApply }: { data: MineraExport; onApply: (begun: string) => void }) {
  const traces = loadedTraces(useTraces(data, true)), found = useSliced(() => workedSpellSlices(traces), [traces], data.event_count <= SLICED_EVENTS);
  if (!found) return null;
  return (
    <div className="lifecycle-steps-notice" role="status">
      <p>
        <strong>{found.again.toLocaleString("en-US")} of {found.rows.toLocaleString("en-US")} rows go on with a step the same person had stopped</strong>, after a break or a night, as job
        cards and time clocks record work. Each counts as a step, so steps seem to be done again. Read as one, a step runs from its first start to its last end, and the time between counts as on hold.
      </p>
      <button type="button" className="lifecycle-steps-action" onClick={() => onApply(found.begun)}>Read them as one step</button>
    </div>
  );
}
