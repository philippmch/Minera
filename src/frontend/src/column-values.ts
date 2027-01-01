// Round SL: every value of a column with the number of cases that have it, as the server counts them on the log as it was
// opened (POST /api/column-values). The answer of a mined log names the 25 most frequent ones: of 400 vendors 375 could
// only be picked by typing their name in full, and no chip said how many cases it would keep.
import { useEffect, useRef, useState } from "react";
import { mineFormEntries, throwIfBackendError, type FilterOptions } from "./api";
import { backendFetch } from "./backend-fetch";

export interface ColumnValues {
  /** How many different values there are; `values` may hold the most frequent only. */
  distinct: number;
  values: readonly (readonly [value: string, cases: number])[];
  /** Of a column of numbers the least and the largest. */
  numbers?: { min: number; max: number };
}
export type ColumnNames = Pick<FilterOptions, "renameResources" | "renameValues">;
export type AskColumnValues = (key: string, limit: number, names: ColumnNames, signal: AbortSignal) => Promise<ColumnValues>;

/** Of a column of numbers a range is asked for, not one of its 90,000 amounts. */
const ALL = 100_000, OF_NUMBERS = 1_000;

export const askColumnValues: AskColumnValues = async (key, limit, { renameResources, renameValues }, signal) => {
  const form = new FormData();
  form.append("key", key);
  form.append("limit", String(limit));
  for (const [name, value] of mineFormEntries({ renameResources, renameValues })) form.append(name, value);
  const response = await backendFetch("/api/column-values", { method: "POST", body: form, signal });
  await throwIfBackendError(response);
  return await response.json() as ColumnValues;
};

const NONE: ReadonlyMap<string, ColumnValues> = new Map();

/** The values of the columns `keys` that are known by now; each is asked for once, and anew when a value gets another name. */
export function useColumnValues(ask: AskColumnValues | undefined, keys: readonly string[], numeric: ReadonlySet<string>, names: ColumnNames): ReadonlyMap<string, ColumnValues> {
  const under = JSON.stringify([names.renameResources ?? [], names.renameValues ?? []]), wanted = JSON.stringify([...new Set(keys)]);
  const [known, setKnown] = useState<{ under: string; values: ReadonlyMap<string, ColumnValues> }>({ under, values: NONE });
  const tried = useRef(new Set<string>()), latest = useRef({ ask, names, numeric });
  latest.current = { ask, names, numeric };
  useEffect(() => {
    const { ask, names, numeric } = latest.current, missing = (JSON.parse(wanted) as string[]).filter((key) => !tried.current.has(`${under}\n${key}`));
    if (!ask || !missing.length) return;
    const stop = new AbortController(), asked: string[] = [];
    for (const key of missing) {
      const mark = `${under}\n${key}`;
      tried.current.add(mark);
      asked.push(mark);
      // Without them the most frequent values of the mined answer stand there, as before.
      ask(key, numeric.has(key) ? OF_NUMBERS : ALL, names, stop.signal).then((values) => {
        if (!stop.signal.aborted) { asked.splice(asked.indexOf(mark), 1); setKnown((last) => ({ under, values: new Map(last.under === under ? last.values : []).set(key, values) })); }
      }, () => undefined);
    }
    // What was given up before its answer came is asked for again when it is wanted again.
    return () => { stop.abort(); for (const mark of asked) tried.current.delete(mark); };
  }, [under, wanted]);
  return known.under === under ? known.values : NONE;
}
