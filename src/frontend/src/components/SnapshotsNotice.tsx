import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { everyText, snapshotSlices } from "../csv-snapshots";
import { helpedByCases } from "../finding-help";
import { SLICED_EVENTS } from "../slices";
import { useSliced } from "./useSliced";

/** Round LM-C90: a table that repeats each case's state every day; one click keeps the rows in which it changes. */
export function SnapshotsNotice({ data, step, onApply }: { data: MineraExport; step?: string; onApply: () => void }) {
  const traces = loadedTraces(useTraces(data, true));
  const found = useSliced(() => helpedByCases("snapshots", traces, () => snapshotSlices(traces)), [traces], data.event_count <= SLICED_EVENTS);
  if (!found) return null;
  return (
    <div className="lifecycle-steps-notice" role="status">
      <p>
        <strong>This table repeats {step ? `“${step}”` : "the state"} of each case {everyText(found.hours)}.</strong> {found.repeated.toLocaleString("en-US")} of its {found.of.toLocaleString("en-US")} rows
        say the same as the one before, so the map shows loops, and steps are counted by how long they last. Reading only the changes shows how cases really move.
      </p>
      <button type="button" className="lifecycle-steps-action" onClick={onApply}>Read only the changes</button>
    </div>
  );
}
