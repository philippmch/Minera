import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { HIDDEN, lookCountSlices, STRUCK } from "../row-looks";
import { helpedByCases } from "../finding-help";
import { SLICED_EVENTS } from "../slices";
import { useSliced } from "./useSliced";

/** Round LM-C122: steps whose rows are crossed out in the workbook, or hidden there by a filter; one click reads the log without them. */
export function RowLooksNotice({ data, onApply }: { data: MineraExport; onApply: (column: typeof STRUCK | typeof HIDDEN) => void }) {
  const traces = loadedTraces(useTraces(data, true)), found = useSliced(() => helpedByCases("looks", traces, () => lookCountSlices(traces)), [traces], data.event_count <= SLICED_EVENTS);
  if (!found || found.struck + found.hidden === 0) return null;
  const count = (value: number) => `${value.toLocaleString("en-US")} of ${found.events.toLocaleString("en-US")} steps`, be = (value: number) => value === 1 ? "is" : "are";
  return (
    <>
      {found.struck > 0 && <div className="lifecycle-steps-notice" role="status">
        <p><strong>{count(found.struck)} {be(found.struck)} struck through in the workbook.</strong> They count like the others here. If they were cancelled, or entered by mistake, leave them out.</p>
        <button type="button" className="lifecycle-steps-action" onClick={() => onApply(STRUCK)}>Leave them out</button>
      </div>}
      {found.hidden > 0 && <div className="lifecycle-steps-notice" role="status">
        <p><strong>{count(found.hidden)} {be(found.hidden)} hidden in the workbook</strong>, as a filter left on in Excel hides them. They are read here too.</p>
        <button type="button" className="lifecycle-steps-action" onClick={() => onApply(HIDDEN)}>Read only the rows shown there</button>
      </div>}
    </>
  );
}
