import type { MineraExport } from "../types";
import type { CsvOptions } from "../api";
import { loadedTraces, useTraces } from "../mine-traces";
import { textTimeExample, textTimesName, tracesCsv } from "../text-times";

/**
 * A log whose times are text the backend does not read: Timing, the map's
 * durations and the models' waits stay empty. One click opens the same events
 * as a CSV, whose reader parses the dates.
 */
export function TextTimesNotice({ data, onOpen }: { data: MineraExport; onOpen: (file: File, columns: CsvOptions) => void }) {
  const offered = data.performance?.timed_traces === 0 && data.event_count > 0;
  const traces = loadedTraces(useTraces(data, offered));
  const example = offered ? textTimeExample(data, traces) : null;
  if (!example) return null;
  const open = () => {
    const { csv, columns } = tracesCsv(data, traces);
    onOpen(new File([csv], textTimesName(data.dataset), { type: "text/csv" }), columns);
  };
  return (
    <div className="lifecycle-steps-notice" role="status">
      <p>
        <strong>This log stores its times as text</strong> (like “{example}”), not as dates, so Minera cannot
        measure durations or waits. Reading the times as dates opens the same events again with durations.
      </p>
      <button type="button" className="lifecycle-steps-action" onClick={open}>Read the times as dates</button>
    </div>
  );
}
