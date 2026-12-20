import { useMemo, useState } from "react";
import { addedColumnBytes, addedColumnsFit, type AddedTable } from "../added-columns";
import { type MineLimitEstimate } from "../log-sample";

const count = (value: number) => value.toLocaleString("en-US");
const mib = (bytes: number) => `${count(Math.max(1, Math.round(bytes / (1 << 20))))} MiB`;

/**
 * Round LM-C30: which columns the tables beside an event table add to it. A
 * wide order or case table (an ERP's dozens of columns) on a million events
 * needs more memory than the server has, and a sample of the cases was the
 * only way to open such a log; now the columns can be chosen, and when the
 * server refused the log, the chooser says what each column costs and starts
 * with the columns that fit.
 */
export function AddedColumnsChooser({ tables, estimate, onOpen, onCancel }: {
  tables: readonly AddedTable[];
  /** The server's refusal of the log with the columns it had, when there was one. */
  estimate?: MineLimitEstimate;
  onOpen: (columns: string[]) => void;
  onCancel: () => void;
}) {
  const fit = useMemo(() => addedColumnsFit(tables, estimate), [tables, estimate]);
  const [keep, setKeep] = useState<ReadonlySet<string>>(() => fit?.initial ?? new Set(tables.flatMap(table => table.columns)));
  const all = tables.flatMap(table => table.choices.map(choice => choice.name));
  const needed = fit ? fit.base + tables.flatMap(table => table.choices).filter(choice => keep.has(choice.name)).reduce((sum, choice) => sum + addedColumnBytes(choice.chars, fit.events), 0) : 0;
  const over = !!fit && needed > fit.budget;
  const toggle = (name: string) => setKeep(current => { const next = new Set(current); if (next.has(name)) next.delete(name); else next.add(name); return next; });
  return <div className="sample-frame added-columns-chooser" role="group" aria-label="Columns added to the events">
    <p>{fit
      ? `With ${fit.refused === all.length ? `all ${count(all.length)}` : `${count(fit.refused)} of the ${count(all.length)}`} added columns this log needs about ${mib(fit.refusedBytes)} for its ${count(fit.events)} events, more than the server's ${mib(fit.budget)}. Choose the columns to add; the log without them needs about ${mib(fit.base)}.`
      : "Choose the columns the other tables add to each event."}</p>
    {tables.map(table => (
      <fieldset key={table.name} className="added-columns-table">
        <legend>{table.name} <span className="added-columns-by">by “{table.column}”</span></legend>
        {table.choices.map(choice => (
          <label key={choice.name} className="added-columns-choice">
            <input type="checkbox" checked={keep.has(choice.name)} onChange={() => toggle(choice.name)} /> {choice.name}
            {choice.single !== undefined && <span className="added-columns-cost"> (always “{choice.single.length > 24 ? `${choice.single.slice(0, 23)}…` : choice.single}”)</span>}
            {fit && <span className="added-columns-cost"> {mib(addedColumnBytes(choice.chars, fit.events))}</span>}
          </label>
        ))}
      </fieldset>
    ))}
    <p className={over ? "sample-frame-count sample-frame-over" : "sample-frame-count"} role="status">
      {fit ? `${count(keep.size)} of ${count(all.length)} columns: about ${mib(needed)} of the server's ${mib(fit.budget)}${over ? "; leave out more columns, or open a sample of the cases." : "."}` : `${count(keep.size)} of ${count(all.length)} columns.`}
    </p>
    <button type="button" className="btn-open" disabled={over} onClick={() => onOpen(all.filter(name => keep.has(name)))}>
      {keep.size ? `Open with ${keep.size === 1 ? "this column" : `these ${count(keep.size)} columns`}` : "Open without added columns"}
    </button>
    {" "}<button type="button" className="btn-ghost" onClick={onCancel}>Cancel</button>
  </div>;
}
