import { useMemo } from "react";
import type { MineraExport } from "../types";
import { loadedTraces, useTraces } from "../mine-traces";
import { wrongColumn } from "../wrong-columns";
import { sharedOnce } from "../slices";

const wrongOf = sharedOnce<object, ReturnType<typeof wrongColumn>>();

/** Round LM-C80: every case has one event, or nearly every event is a step of its own: another column holds the cases (or steps). */
export function WrongColumnsNotice({ data, columns, onRead, onChoose }: {
  data: MineraExport;
  /** The table's own columns; those made while it was read cannot be chosen. */
  columns: readonly string[];
  onRead: (role: "case" | "step", column: string) => void; onChoose: () => void;
}) {
  const traces = loadedTraces(useTraces(data, true));
  const found = useMemo(() => wrongOf(traces, [data.activities.length], () => wrongColumn(traces, data.activities.length)), [traces, data]);
  if (!found) return null;
  const better = found.better.filter((name) => columns.includes(name));
  return (
    <div className="lifecycle-steps-notice wrong-columns-notice" role="status">
      <p>
        {found.role === "case"
          ? <><strong>Nearly every case has a single event,</strong> so there is no way from one step to the next to see. {better.length > 0
            ? <>The case is probably in another column: {better.length === 1 ? "this one holds" : "these hold"} several events under one value.</>
            // Round LM-C216: a list of accidents, bookings or complaints with one date each has no better column to offer.
            : <>No other column holds several events under one value, so this is probably a list with one row and one date for each case. Its cases can still be counted and told apart by their values. To see a process, open an export with a row for each step or change (often called history, activity or audit log), or a list with a date column for each step.</>}</>
          : <><strong>Nearly every event has a step name of its own</strong> ({data.activities.length.toLocaleString("en-US")} names), so no two cases go the same way. The step is probably in another column.</>}
      </p>
      <div className="query-actions">
        {better.map((name) => <button key={name} type="button" className="lifecycle-steps-action" onClick={() => onRead(found.role, name)}>Read “{name}” as the {found.role}</button>)}
        <button type="button" className="lifecycle-steps-action" onClick={onChoose}>Choose the columns…</button>
      </div>
    </div>
  );
}
