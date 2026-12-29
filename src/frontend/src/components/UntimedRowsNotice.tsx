// The rows of a file left out for their time, and which of them are tasks past their day (overdue-rows.ts).
import { useEffect, useState } from "react";
import type { CsvRoleColumns } from "../app-logic";
import type { LogClock } from "../log-clock";
import { overdueRows, type OverdueRows } from "../overdue-rows";
import { taskStepsText } from "../overdue-tasks";
import { longDuration } from "../timing-overview";
import type { UntimedRows } from "../types";
import { untimedRowsText } from "../untimed-rows";

/** " 52 of them are overdue as the log ends: their “Due date” has passed, typically 41 days ago, and nobody has done them yet." */
export const overdueRowsText = (found: OverdueRows): string =>
  ` ${found.tasks.toLocaleString("en-US")} of them are overdue as the log ends: their “${found.label}” has passed, typically ${longDuration(found.typical)} ago, and nobody has done them yet.${taskStepsText(found)}`;

export function UntimedRowsNotice({ untimed, file, delimiter, roles, clock, end, onFilterCases }: { untimed: UntimedRows | undefined; file: File; delimiter: string; roles: CsvRoleColumns; clock?: LogClock; end?: number; onFilterCases: (ids: string[], keep: boolean, text: string) => void }) {
  const [found, setFound] = useState<{ file: File; rows: OverdueRows | null } | null>(null), { caseColumn, activityColumn, timestampColumn } = roles, text = untimedRowsText(untimed);
  const asked = !!untimed && !untimed.events && untimed.missing > 0 && !!clock && end !== undefined;
  useEffect(() => {
    if (!asked) return;
    let gone = false;
    overdueRows(file, delimiter, { caseColumn, activityColumn, timestampColumn }, clock!, end!).then((rows) => { if (!gone) setFound({ file, rows }); }, () => {});
    return () => { gone = true; };
  }, [asked, file, delimiter, caseColumn, activityColumn, timestampColumn, clock, end]);
  if (!text) return null;
  const rows = asked && found?.file === file ? found.rows : null;
  return <div className="lifecycle-steps-notice" role="status">
    <p>{text}{rows ? overdueRowsText(rows) : " The other events opened; correct those times in the file to include them."}</p>
    {rows && <div className="query-actions"><button type="button" className="lifecycle-steps-action" onClick={() => onFilterCases(rows.cases, true, `cases with a row left out though its “${rows.label}” has passed`)}>Keep only {rows.cases.length === 1 ? "that case" : `those ${rows.cases.length.toLocaleString("en-US")} cases`}</button></div>}
  </div>;
}
