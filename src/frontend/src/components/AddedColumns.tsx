// Round LM-C235: where the reader's own columns (added-columns.ts) are added, changed and taken off.
import { createContext, Fragment, useContext } from "react";
import { addedColumnRows, columnWords, type AddedColumn } from "../added-columns";

export interface AddedColumnActions {
  columns: readonly AddedColumn[];
  busy: boolean;
  /** Opens the form, on a column to change it. */
  onForm: (column?: AddedColumn, /** Round LM-C347: as it opens, for a new one. */ suggested?: AddedColumn) => void;
  onRemove: (column: AddedColumn) => void;
}

/** None while the open data cannot be worked out anew (an export opened on its own). */
export const AddedColumnsContext = createContext<AddedColumnActions | null>(null);

export function AddColumnButton({ className = "btn-ghost" }: { className?: string }) {
  const actions = useContext(AddedColumnsContext);
  return actions && <button type="button" className={className} disabled={actions.busy} onClick={() => actions.onForm()}
    title="A column of your own, worked out for every case: late or not, a margin, a group, the time between two steps, who approved">Add a column…</button>;
}

/** Round LM-C347: a finding's own ("Appointment to Started (minutes)"), ready to be added. */
export function AsColumnButton({ column }: { column: AddedColumn | null }) {
  const actions = useContext(AddedColumnsContext);
  if (!actions || !column || actions.columns.some((own) => JSON.stringify(addedColumnRows([{ ...own, name: "" }])) === JSON.stringify(addedColumnRows([{ ...column, name: "" }])))) return null;
  return <button type="button" className="btn-ghost attribute-breakdown-standout-keep" disabled={actions.busy} onClick={() => actions.onForm(undefined, column)} title={`Add “${column.name}” as a column of every case, for tables, filters, Compare and the downloads`}>As a column…</button>;
}

/** The columns added, each with its way of being worked out, above the log. */
export function AddedColumnsLine() {
  const actions = useContext(AddedColumnsContext);
  if (!actions) return null;
  const { columns, busy, onForm, onRemove } = actions;
  if (!columns.length) return <p className="log-columns-line">Missing something, such as late or not, a margin or a region? <AddColumnButton className="link-button" /></p>;
  return <p className="log-columns-line added-columns-line">{columns.length === 1 ? "Your column" : "Your columns"}: {columns.map((column, at) => <Fragment key={column.name}>{at > 0 && " · "}
    <span className="added-column">{column.list ? <span title={columnWords(column)}>{column.name}</span> : <button type="button" className="link-button" disabled={busy} title={`${columnWords(column)}. Click to change it`} aria-label={`Change the column ${column.name}`} onClick={() => onForm(column)}>{column.name}</button>}
      <button type="button" className="case-condition-off" disabled={busy} aria-label={`Take off the column ${column.name}`} title="Take this column off, with the filters that ask about it" onClick={() => onRemove(column)}>×</button></span></Fragment>)} · <AddColumnButton className="link-button" /></p>;
}
