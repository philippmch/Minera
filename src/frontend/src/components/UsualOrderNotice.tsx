import { useMemo } from "react";
import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { unorderedStepsSlices } from "../csv-usual-order";
import { FoldingNote } from "./FoldingNote";
import { atMidnight } from "./EventLogView";
import { helpedByCases } from "../finding-help";
import { SLICED_EVENTS } from "../slices";
import { useSliced } from "./useSliced";

/** Round LM-C89: steps of one day that stand in the order of the file's rows, which is none; one click puts them in their usual one. */
export function UsualOrderNotice({ data, onApply }: { data: MineraExport; onApply: () => void }) {
  const traces = loadedTraces(useTraces(data, true)), days = useMemo(() => traces.length > 0 && traces.slice(0, 200).every((trace) => trace.events.every((event) => !event.timestamp || atMidnight(event.timestamp))), [traces]);
  const found = useSliced(() => helpedByCases("unordered", traces, () => unorderedStepsSlices(traces)), [traces], data.event_count <= SLICED_EVENTS);
  if (!found) return null;
  const head = <strong>{found.cases.toLocaleString("en-US")} of {found.of.toLocaleString("en-US")} cases have steps {days ? "on one day" : "at one time"} that stand in no order.</strong>;
  return (
    <FoldingNote role="status" short={head} actions={<button type="button" className="lifecycle-steps-action" onClick={onApply}>Put them in their usual order</button>}>
        {head} Nothing in the file says which came first,
        so they are in the order of its rows, which makes variants and paths that may never have happened. Other cases show which step usually comes first.
    </FoldingNote>
  );
}
