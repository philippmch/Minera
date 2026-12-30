// The rows of a file left out for their time, and which of them are tasks past their day (overdue-rows.ts).
import { useEffect, useState } from "react";
import type { CsvRoleColumns } from "../app-logic";
import type { LogClock } from "../log-clock";
import { leftOutRows, overdueRows, type OverdueRows, type UndoneRows } from "../overdue-rows";
import { shownStillOpen, type StillOpen } from "../still-open";
import { taskStepsText } from "../overdue-tasks";
import { longDuration } from "../timing-overview";
import type { UntimedRows } from "../types";
import { untimedRowsText } from "../untimed-rows";

/** Round LM-C299: " Nobody has done these steps yet: their 48 cases count as still running.": there is no time to correct. */
export function undoneRowsText(missing: number, open: StillOpen | null): string | null {
  if (!open?.rows) return null;
  const all = open.rows >= missing, one = open.ids.length === 1;
  return ` ${all ? `Nobody has done ${missing === 1 ? "this step" : "these steps"} yet` : `Nobody has done ${open.rows.toLocaleString("en-US")} of them yet`}: ${all && missing > 1 ? "their" : "the"} ${one ? "case counts" : `${open.ids.length.toLocaleString("en-US")} cases count`} as still running.${all ? "" : " Correct the times of the others in the file to include them."}`;
}

/** " 52 of them are overdue as the log ends: their “Due date” has passed, typically 41 days ago, and nobody has done them yet." */
export const overdueRowsText = (found: OverdueRows): string =>
  ` ${found.tasks.toLocaleString("en-US")} of them are overdue as the log ends: their “${found.label}” has passed, typically ${longDuration(found.typical)} ago, and nobody has done them yet.${taskStepsText(found)}`;

/** Round LM-C307: " They were called off: their “Ausfall” is “ja”.", or how many of them were. */
export function calledOffRowsText({ label, value, rows }: NonNullable<UndoneRows["off"]>, missing: number): string {
  if (rows < missing) return ` ${rows.toLocaleString("en-US")} of them ${rows === 1 ? "was" : "were"} called off: “${label}” is “${value}”.`;
  return ` ${missing === 1 ? "It was called off: its" : "They were called off: their"} “${label}” is “${value}”. There is nothing to correct in the file.`;
}

/** What the rows left out are, for this note and (the overdue ones) for the report. */
export interface LeftOutRows { overdue: OverdueRows | null; off?: UndoneRows["off"] }
const NOTHING: LeftOutRows = { overdue: null };

/** Round LM-C298: those rows of the open log, for this note and for the report; null until they are read, and where there are none. */
export function useLeftOutRows({ untimed, file, delimiter, roles, clock, end }: { untimed: UntimedRows | undefined; file: File | undefined; delimiter: string; roles: CsvRoleColumns; clock?: LogClock; end?: number }): LeftOutRows {
  const [found, setFound] = useState<{ file: File; rows: LeftOutRows } | null>(null), { caseColumn, activityColumn, timestampColumn } = roles;
  const asked = !!file && !!untimed && !untimed.events && untimed.missing > 0 && !!clock && end !== undefined;
  useEffect(() => {
    if (!asked) return;
    let gone = false;
    const roles = { caseColumn, activityColumn, timestampColumn };
    overdueRows(file!, delimiter, roles, clock!, end!).then(async (overdue) => { const off = (await leftOutRows(file!, delimiter, roles, clock!))?.off; return { overdue, ...(off && { off }) }; }).then((rows) => { if (!gone) setFound({ file: file!, rows }); }, () => {});
    return () => { gone = true; };
  }, [asked, file, delimiter, caseColumn, activityColumn, timestampColumn, clock, end]);
  return asked && found?.file === file ? found.rows : NOTHING;
}

export function UntimedRowsNotice({ untimed, left: { overdue: rows, off }, onFilterCases }: { untimed: UntimedRows | undefined; left: LeftOutRows; onFilterCases: (ids: string[], keep: boolean, text: string) => void }) {
  const text = untimedRowsText(untimed);
  if (!text) return null;
  return <div className="lifecycle-steps-notice" role="status">
    <p>{text}{off ? calledOffRowsText(off, untimed!.missing + untimed!.unreadable) : ""}{off && off.rows >= untimed!.missing + untimed!.unreadable ? "" : rows ? overdueRowsText(rows) : undoneRowsText(untimed!.missing + untimed!.unreadable, untimed!.events ? null : shownStillOpen()) ?? " The other events opened; correct those times in the file to include them."}</p>
    {rows && <div className="query-actions"><button type="button" className="lifecycle-steps-action" onClick={() => onFilterCases(rows.cases, true, `cases with a row left out though its “${rows.label}” has passed`)}>Keep only {rows.cases.length === 1 ? "that case" : `those ${rows.cases.length.toLocaleString("en-US")} cases`}</button></div>}
  </div>;
}
