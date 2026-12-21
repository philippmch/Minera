import { useEffect, useMemo, useState } from "react";
import { type MineLimitEstimate } from "../log-sample";
import { XES_HEAD_CHARS, columnGroups, columnsFit, columnsPlan, isXesName, logHead, roleColumns, tableColumns, xesColumns, type ColumnStat, type TableColumns } from "../own-columns";
import { csvHeaderNames, csvRecords } from "../app-logic";
import { type LookupInfo } from "../lookup-join";

const count = (value: number) => value.toLocaleString("en-US");
const mib = (bytes: number) => `${count(Math.max(1, Math.round(bytes / (1 << 20))))} MiB`;
const short = (text: string, most = 24) => text.length > most ? `${text.slice(0, most - 1)}…` : text;

/** Bytes of the head read for the columns' statistics (about 20,000 rows of most exports). */
const HEAD_BYTES = 8 << 20;

/** What a column holds, in a few words. */
function holds(column: ColumnStat): string {
  if (column.kind === "empty") return "empty";
  if (column.single !== undefined) return `always “${short(column.single)}”`;
  if (column.same) return `one value for each ${column.same}`;
  if (column.level === "case" && column.kind !== "date" && column.kind !== "number") return `${column.distinct > 2000 ? "many" : count(column.distinct)} values, one a case`;
  const part = column.fill < 0.95 ? `, ${Math.round(column.fill * 100)}% filled` : "";
  if (column.kind === "date") return `dates${part}`;
  if (column.kind === "number") return `numbers${part}`;
  if (column.kind === "id") return `a new value nearly every row${part}`;
  if (column.kind === "text") return `text of about ${count(Math.round(column.chars))} characters${part}`;
  return `${column.distinct > 2000 ? "many" : count(column.distinct)} values${part}`;
}

/**
 * Round LM-C31: which columns of a wide table (an ERP or ticket export opened
 * alone) the log keeps. On the server's refusal of the whole table the chooser
 * says what each column costs for the log's events and starts with the columns
 * that tell cases apart (dates, categories, amounts) while they fit; the
 * columns the log is read by are kept. Opened again from the Event log it
 * starts with the columns kept then.
 */
export function OwnColumnsChooser({ file, name, delimiter, options, estimate, kept, lookups, events, onOpen, onCancel }: {
  /** The whole table (as posted: a CSV, also for a workbook, JSON or Parquet file). */
  file: File;
  /** Its name as shown. */
  name: string;
  delimiter: string;
  /** The options the log was opened with (its case, activity and time columns …). */
  options: Record<string, unknown>;
  /** The server's refusal of the whole table, when there was one. */
  estimate?: MineLimitEstimate;
  /** The column names kept the last time, when the log is open with some of them. */
  kept?: readonly string[];
  /** Round LM-C32: the tables whose columns were added to a joined log's events, to list them by table. */
  lookups?: LookupInfo;
  /** Round LM-C32: the events of a log that opened (no refusal), to say what the columns cost it. */
  events?: number;
  /** The chosen columns by index; `whole` when none is left out (the table opens as it is). */
  onOpen: (indices: number[], whole: boolean) => void;
  onCancel: () => void;
}) {
  const [table, setTable] = useState<TableColumns | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    // Round LM-C31: an XES log's attributes, from its first traces.
    const xes = isXesName(file.name);
    (xes ? logHead(file, XES_HEAD_CHARS) : file.slice(0, HEAD_BYTES).text().then(text => ({ text, truncated: file.size > HEAD_BYTES }))).then(({ text, truncated }) => {
      if (!live) return;
      const header = xes ? "" : csvRecords(text, truncated, 1)[0] ?? "";
      const read = xes ? xesColumns(text, options) : tableColumns(text, delimiter, roleColumns(options, csvHeaderNames(header, delimiter)), truncated);
      if (read) setTable(read); else setFailed(xes ? "its traces could not be read" : "its rows could not be read column by column");
    }).catch((cause: unknown) => { if (live) setFailed(cause instanceof Error ? cause.message : String(cause)); });
    return () => { live = false; };
    // Once per file.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);
  const fit = useMemo(() => table ? columnsFit(table, estimate) : null, [table, estimate]);
  // Without a refusal, the server's plan for the log's events with a choice of columns.
  const plan = useMemo(() => fit?.planned ?? (table && events ? columnsPlan(table, events) : null), [fit, table, events]);
  const [keep, setKeep] = useState<ReadonlySet<number> | null>(null);
  useEffect(() => {
    if (!table) return;
    const earlier = kept ? new Set(table.columns.filter(column => kept.includes(column.name)).map(column => column.index)) : null;
    // Round LM-C32: without a refusal, every column but those that tell nothing (empty, one value, a copy of another).
    setKeep(earlier ?? fit?.initial ?? new Set(table.columns.filter(column => column.kind !== "empty" && column.single === undefined && !column.same).map(column => column.index)));
  }, [table, fit, kept]);
  if (failed) return <div className="sample-frame" role="alert">Could not read the columns of {name}: {failed} <button type="button" className="btn-ghost" onClick={onCancel}>Close</button></div>;
  if (!table || !keep) return <div className="sample-frame" role="status">Reading the columns of {name}…</div>;
  const roles = table.columns.filter(column => column.role);
  const choices = table.columns.filter(column => !column.role);
  const chosen = choices.filter(column => keep.has(column.index));
  const needed = plan ? plan(keep) : 0;
  const over = !!fit && needed > fit.budget;
  // Round LM-C33: an XES log's are attributes (its own and its traces').
  const noun = table.xes ? "attributes" : "columns";
  // Round LM-C33: a log open with all its columns has nothing to open again until one is left out.
  const unchanged = !fit && !kept && chosen.length === choices.length;
  // What one column adds to the current choice (or saves when left out).
  const cost = (column: ColumnStat) => {
    if (!plan) return 0;
    const without = new Set(keep); without.delete(column.index);
    const withIt = new Set(keep); withIt.add(column.index);
    return plan(withIt) - plan(without);
  };
  const toggle = (index: number) => setKeep(current => { const next = new Set(current ?? []); if (next.has(index)) next.delete(index); else next.add(index); return next; });
  const setAll = (on: boolean) => setKeep(new Set(on ? choices.map(column => column.index) : []));
  return <div className="sample-frame added-columns-chooser own-columns-chooser" role="group" aria-label="Columns of the log">
    <p>{fit
      ? `With all its ${count(table.columns.length)} columns ${name} needs about ${mib(fit.refusedBytes)} for its ${count(fit.events)} events, more than the server's ${mib(fit.budget)}. Choose the columns to keep; every case and event stays in the log. With only the columns it is read by it needs about ${mib(fit.base)}.`
      : `Choose the ${noun} of ${name} to keep; every case and event stays in the log.`}</p>
    <p className="added-columns-by">Always kept: {roles.map(column => `“${column.name}” (${column.role})`).join(", ")}.</p>
    {columnGroups(choices, lookups, noun).map((group, at) => (
      <fieldset key={group.title} className="added-columns-table">
        <legend>{group.title}{group.by && <span className="added-columns-by"> {group.by}</span>}{!at && <> <button type="button" className="btn-ghost own-columns-all" onClick={() => setAll(true)}>All</button> <button type="button" className="btn-ghost own-columns-all" onClick={() => setAll(false)}>None</button></>}</legend>
        {group.columns.map(column => (
          <label key={column.index} className="added-columns-choice">
            <input type="checkbox" checked={keep.has(column.index)} onChange={() => toggle(column.index)} /> {column.name}
            <span className="added-columns-cost"> ({holds(column)}){plan ? ` ${mib(cost(column))}` : ""}</span>
          </label>
        ))}
      </fieldset>
    ))}
    <p className={over ? "sample-frame-count sample-frame-over" : "sample-frame-count"} role="status">
      {fit ? `${count(chosen.length)} of ${count(choices.length)} further columns: about ${mib(needed)} of the server's ${mib(fit.budget)}${over ? "; leave out more columns, or open them and take a sample of the cases the server offers then." : "."}` : plan && events ? `${count(chosen.length)} of ${count(choices.length)} further ${noun}: the server plans about ${mib(needed)} for its ${count(events)} events (${mib(plan(new Set(choices.map(column => column.index))))} with all of them).` : `${count(chosen.length)} of ${count(choices.length)} further columns.`}
    </p>
    <button type="button" className="btn-open" disabled={unchanged} title={unchanged ? `The log is open with all its ${noun}: untick those you do not need` : undefined}
      onClick={() => onOpen(table.columns.filter(column => column.role || keep.has(column.index)).map(column => column.index), chosen.length === choices.length)}>
      {chosen.length === choices.length ? `Open with all ${noun}` : chosen.length ? `Open with ${chosen.length === 1 ? `this ${noun.slice(0, -1)}` : `these ${count(chosen.length)} ${noun}`}` : `Open without further ${noun}`}
    </button>
    {" "}<button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
  </div>;
}
