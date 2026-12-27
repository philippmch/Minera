// Round LM-C235: what the reader's own columns come to on the whole log, as the server counts them (POST /api/own-columns).
import { mineFormEntries, throwIfBackendError, type FilterOptions } from "./api";
import { backendFetch } from "./backend-fetch";
import { useEffect, useState } from "react";
import type { CaseAttributeStat, EventAttributeStat } from "./types";

export interface AddedColumnStat {
  name: string;
  /** Round LM-C238: the log's steps, of a column that has a value for each of them; `filled` and the values count steps then. */
  steps?: number;
  /** The log's cases, those of them with a value, and how many different ones there are. */
  cases: number;
  filled: number;
  distinct: number;
  /** The most frequent values with their cases. */
  values: [string, number][];
  numbers?: { min: number; median: number; mean: number; max: number; sum: number };
}

/** The columns of `filters` in their order; of the rest only the renames matter. */
export async function askAddedColumns({ addedColumns, renameActivities, renameResources, renameValues, activityWithLifecycle }: FilterOptions, signal?: AbortSignal): Promise<AddedColumnStat[]> {
  if (!addedColumns?.length) return [];
  const form = new FormData();
  form.append("include_traces", "false");
  for (const [name, value] of mineFormEntries({ addedColumns, renameActivities, renameResources, renameValues, activityWithLifecycle })) form.append(name, value);
  const response = await backendFetch("/api/own-columns", { method: "POST", body: form, signal });
  await throwIfBackendError(response);
  const { cases, columns } = await response.json() as { cases: number; columns: Omit<AddedColumnStat, "cases">[] };
  return columns.map((column) => ({ ...column, cases }));
}

/** The same as the log's own case attributes are told of. */
export const asCaseAttributes = (stats: readonly AddedColumnStat[]): CaseAttributeStat[] =>
  stats.filter(({ steps }) => steps === undefined).map(({ name, filled, distinct, values }) => ({ key: name, cases: filled, distinct_values: distinct, values: values.map(([value, count]) => ({ value, count })) }));

/** Round LM-C238: and those of the steps as its columns of steps are. */
export const asEventAttributes = (stats: readonly AddedColumnStat[]): EventAttributeStat[] =>
  stats.filter(({ steps }) => steps !== undefined).map(({ name, filled, distinct, values }) => ({ key: name, events: filled, distinct_values: distinct, values: values.map(([value, count]) => ({ value, count })) }));

const NONE: readonly AddedColumnStat[] = [];
/** The columns added to the open log as its own attributes are told of, for the lists that pick one; `log` changes with every answer. */
export function useAddedColumnStats(filters: FilterOptions | null, log: number): readonly AddedColumnStat[] {
  const asked = filters?.addedColumns?.length ? { addedColumns: filters.addedColumns, renameActivities: filters.renameActivities, renameResources: filters.renameResources, renameValues: filters.renameValues, activityWithLifecycle: filters.activityWithLifecycle } : null;
  const key = asked && JSON.stringify(asked), [known, setKnown] = useState<{ key: string; log: number; stats: readonly AddedColumnStat[] } | null>(null);
  useEffect(() => {
    if (!key || known?.key === key) return;
    const stop = new AbortController();
    // Without them the columns are still there: only the lists of the Filters panel do not name them.
    askAddedColumns(JSON.parse(key) as FilterOptions, stop.signal).then((stats) => setKnown({ key, log, stats }), () => undefined);
    return () => stop.abort();
  }, [key, log]); // eslint-disable-line react-hooks/exhaustive-deps
  return key && known ? known.stats : NONE;
}
