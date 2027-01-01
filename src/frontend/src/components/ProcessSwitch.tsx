import type { FilterOptions } from "../api";
import type { FlatCases } from "../flat-cases";
import { smallBeside } from "../flat-cases";
import { namedProcesses, nothingElse, processSlices, shownProcesses, WHY_ONE, withProcess } from "../process-switch";
import { useSliced } from "./useSliced";

/** Round SO: the processes a log holds, on every view: all of them together, or one of them by itself. */
export function ProcessSwitch({ whole, applied, view, busy, onFilters }: { /** The cases of the log as opened. */ whole: FlatCases; applied: FilterOptions | null; view: string; busy: boolean; onFilters: (filters: FilterOptions) => void }) {
  const found = useSliced(() => processSlices(whole), [whole], smallBeside(whole)), processes = found && namedProcesses(found, applied ?? {});
  if (!processes) return null;
  const shown = shownProcesses(applied, processes), counted = nothingElse(applied, processes.key), why = shown === null ? WHY_ONE[view] : undefined;
  const pick = (value: string | null, name: string, cases: number, on: boolean) => <button key={name} type="button" className={on ? "filters-chip picked" : "filters-chip unpicked"} aria-pressed={on} disabled={busy}
    title={value === null ? "The cases of all of them" : `Only the cases with ${processes.label} “${value}”, on every view; what else is filtered stays`}
    onClick={() => { if (!on || value !== null && shown!.size > 1) onFilters(withProcess(applied, processes, value)); }}>{name}{counted && <span className="filters-chip-count">{cases.toLocaleString("en-US")}</span>}</button>;
  return <section className="process-switch" aria-label="Processes in this log">
    <div className="filters-chips"><span className="process-switch-head">{processes.of.length} processes by {processes.label}</span>
      {pick(null, "All", processes.all, shown === null)}
      {processes.of.map(({ value, cases }) => pick(value, value, cases, shown?.has(value) ?? false))}</div>
    {why && <p className="filters-hint">{why}</p>}
  </section>;
}
