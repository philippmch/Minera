// Round LM-C233: how many cases the filters being set up in the panel would keep, before they are applied.
import { mineFormEntries, throwIfBackendError, type FilterOptions } from "./api";
import { backendFetch } from "./backend-fetch";
import { hasExactFilters, type ExactFilterControls } from "./exact-filter-controls";

export interface FilterCount {
  cases: number;
  events: number;
  totalCases: number;
  totalEvents: number;
  /** The cases that meet each condition by itself, in the order they are sent. */
  conditions: number[];
  /** Round LM-C240: the events that stay by each condition on steps alone. */
  steps?: number[];
}

/** Null where the server does not count them (a filter that changes the events of a very big log). */
export async function countFiltered(filters: FilterOptions & ExactFilterControls, signal?: AbortSignal): Promise<{ whole: FilterCount | null; conditions: number[]; steps?: number[] }> {
  // Settings given as exact JSON may travel as files of their own, which a count does not read.
  if (hasExactFilters(filters)) return { whole: null, conditions: [] };
  const form = new FormData();
  // A form without any field is no form to the server; a panel set back to nothing sends one all the same.
  form.append("include_traces", "false");
  for (const [name, value] of mineFormEntries(filters)) form.append(name, value);
  const response = await backendFetch("/api/filter-count", { method: "POST", body: form, signal });
  await throwIfBackendError(response);
  const body = await response.json() as { counted: boolean; cases?: number; events?: number; total_cases?: number; total_events?: number; conditions?: number[]; step_conditions?: number[] };
  const conditions = body.conditions ?? [], steps = body.step_conditions?.length ? { steps: body.step_conditions } : {};
  if (!body.counted) return { whole: null, conditions, ...steps };
  return { whole: { cases: body.cases ?? 0, events: body.events ?? 0, totalCases: body.total_cases ?? 0, totalEvents: body.total_events ?? 0, conditions, ...steps }, conditions, ...steps };
}

const count = (value: number) => value.toLocaleString("en-US");

/** "Would keep 312 of 1,434 cases". */
export function filterCountWords({ cases, events, totalCases, totalEvents }: FilterCount): string {
  if (!cases) return "Would keep no case";
  if (cases < totalCases) return `Would keep ${count(cases)} of ${count(totalCases)} cases`;
  return events < totalEvents ? `Would keep ${count(events)} of ${count(totalEvents)} events, of all ${count(totalCases)} cases` : `Would keep all ${count(totalCases)} cases`;
}
