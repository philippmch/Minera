import { useMemo, type ReactNode } from "react";
import { amountKind, amountsOfLogSlices, useAmountPicks } from "../case-amounts";
import { mapWorthSlices, type MapWorth } from "../case-worth";
import { loadedTraces, useTraces } from "../mine-traces";
import { known, SLICED_EVENTS } from "../slices";
import type { MineraExport } from "../types";
import { AmountSelect, useChosenAmount } from "./AmountSelect";
import { useSliced } from "./useSliced";

/** Round LM-C95: the Process map by what the cases are worth instead of how many they are. */
export interface MapAmount {
  /** Which of the log's amounts it is, to pick another. */
  control: ReactNode;
  /** The amount by name, and what the cases on each path and at each step are worth; null until they are added up. */
  label: string | null;
  worth: MapWorth | null;
  note?: ReactNode;
}

/** The cases are loaded once the view is asked for (`shown`); undefined for a log without an amount among its columns. */
export function useMapAmount(data: MineraExport | null, hidden: ReadonlySet<number> | undefined, shown: boolean): MapAmount | undefined {
  const picks = useAmountPicks();
  const offered = useMemo(() => [...data?.event_attributes ?? [], ...data?.case_attributes ?? []].some(({ key }) => (amountKind(key) ?? 0) > 0 || picks.some((pick) => pick.how !== null && pick.ids[0]?.replace(/^\w+:/u, "") === key)), [data, picks]);
  const load = useTraces(data ?? EMPTY, Boolean(data) && offered && shown), traces = loadedTraces(load);
  const names = useMemo(() => (data?.activities ?? []).map((activity) => activity.name), [data]);
  const small = !((data?.event_count ?? 0) >= SLICED_EVENTS);
  const amounts = useSliced(() => traces.length ? amountsOfLogSlices(traces, names) : known(null), [traces, names], small), amount = useChosenAmount(amounts), values = amount?.values ?? null;
  const worth = useSliced(() => values ? mapWorthSlices(traces, values, hidden) : known(null), [traces, values, hidden], small);
  if (!data || !offered) return undefined;
  return {
    control: <AmountSelect amounts={amounts} amount={amount} />, label: amount?.label ?? null, worth,
    note: load.status === "loading" || load.status === "idle" ? "Loading the cases to add up what they are worth…"
      : load.status === "error" ? `${load.error} The map shows how often each path is taken.`
      : load.status === "unavailable" || !traces.length ? "The cases of this log are not at hand, so the map shows how often each path is taken."
      : !amounts || (values && !worth) ? "Adding up what the cases are worth…"
      : !amount ? amounts.columns.length ? "Pick what to add up; until then the map shows how often each path is taken." : "None of this log's columns can be added up, so the map shows how often each path is taken."
      : `The ${amount.label} of the cases on each path and at each step; a case counts once however often it takes a path.`,
  };
}

const EMPTY = { activities: [], edges: [], variants: [] } as unknown as MineraExport;
