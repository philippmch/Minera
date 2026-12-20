import type { MineraExport } from "../types";
import type { CsvOptions } from "../api";
import { loadedTraces, useTraces } from "../mine-traces";
import { textTimeExample, textTimesName, tracesCsv, unreadableTimeExample } from "../text-times";

/**
 * A log whose times are text the backend does not read: Timing, the map's
 * durations and the models' waits stay empty. One click opens the same events
 * as a CSV, whose reader parses the dates.
 */
export function TextTimesNotice({ data, onOpen, column }: { data: MineraExport; onOpen: (file: File, columns: CsvOptions) => void; /** The column the times were read from, when a table was opened. */ column?: string }) {
  const offered = data.performance?.timed_traces === 0 && data.event_count > 0;
  const traces = loadedTraces(useTraces(data, offered));
  const example = offered ? textTimeExample(data, traces) : null;
  // Round LM-C11: times in a format nobody reads used to open without a word,
  // durations empty and each case's events sorted by their text.
  const unreadable = offered && !example ? unreadableTimeExample(data, traces) : null;
  if (unreadable) return (
    <div className="lifecycle-steps-notice" role="status">
      <p>
        <strong>The times of this log could not be read as dates</strong>{column ? <> (the “{column}” column, like “{unreadable}”)</> : <> (like “{unreadable}”)</>}, so
        there are no durations or waits{column ? ", and each case's events are in the order of that text rather than of when they happened" : ""}.
        Write the times as “2024-04-18 08:16:00” (with “+02:00” for a zone){column ? ", or open the log again and choose the column that holds them" : ""}.
      </p>
    </div>
  );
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
