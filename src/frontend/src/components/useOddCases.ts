import { useEffect, useMemo, useState } from "react";
import { useShownEndMarks } from "../end-marks";
import { dataClock } from "../log-clock";
import { MAIN_PATHS } from "../kept-checks";
import { modelPaths } from "../model-paths";
import { logCasesSlices } from "../over-time";
import { inSlices } from "../slices";
import { requestStepTimes, unusualTimesCsv } from "../temporal-overview";
import type { MineraExport, ProcessTreeNode, Trace, VariantStat } from "../types";
import { MOST_TIMES, unusualRows, unusualStepSlices, unusualTimeSlices } from "../unusual-times";
import { besideWaySlices, tablePathSlices, timeCaseSlices, wayCaseSlices, type OddCases } from "../usual-lines";
import { runningCaseSlices } from "../case-target";
import type { FlatCases } from "../flat-cases";
import type { SummaryItem } from "../report";

/** A log of more events has them on their own views alone: every case is read again for them, and the times of every two steps measured. */
const MOST_EVENTS = 2_000_000;
/** What was found of these cases: "In short" is left and come back to all the time. */
const kept = new WeakMap<readonly Trace[], { deps: readonly unknown[]; found: Promise<OddCases[]> }>();

/** Round QL: the cases that leave the usual way or take unusually long, where it can be said whose they are or since when; none until they are known, or where they cannot be. */
export function useOddCases({ data, traces, wanted, logEnd }: { data: MineraExport; traces: readonly Trace[]; wanted: boolean; logEnd: number | null }): readonly OddCases[] {
  const marks = useShownEndMarks(), [found, setFound] = useState<{ of: readonly Trace[]; marks: unknown; cases: OddCases[] } | null>(null);
  const on = wanted && data.event_count <= MOST_EVENTS;
  useEffect(() => {
    if (!on) return;
    const stop = new AbortController(), before = kept.get(traces), deps = [marks, logEnd];
    const work = before && before.deps.every((dep, index) => dep === deps[index]) ? before.found : findOddCases(data, traces, logEnd, stop.signal);
    let done = false;
    kept.set(traces, { deps, found: work });
    work.then((cases) => { done = true; if (!stop.signal.aborted) setFound({ of: traces, marks, cases }); }, () => { kept.delete(traces); });
    return () => { stop.abort(); if (!done) kept.delete(traces); };
  }, [on, data, traces, marks, logEnd]);
  return useMemo(() => found && found.of === traces && found.marks === marks ? found.cases : [], [found, traces, marks]);
}

/** Either is left out where the server or the page cannot say it: nobody asked for it, and its view says why. */
async function findOddCases(data: MineraExport, traces: readonly Trace[], logEnd: number | null, signal: AbortSignal): Promise<OddCases[]> {
  const names = data.activities.map(({ name }) => name), clock = dataClock(data, traces), read = () => logCasesSlices(traces, names, logEnd);
  const main = modelPaths(data).find(({ label }) => label === MAIN_PATHS), source = data.source_id;
  const way = async () => {
    if (!main) return null;
    const { tree } = await (await import("../common-paths")).pathsModel(names, main, signal);
    return inSlices(function* () { return yield* wayCaseSlices(tree, data.variants, traces, yield* read(), clock); }(), signal, undefined, true);
  };
  const times = async () => {
    if (!source) return null;
    const found = await requestStepTimes(source, "next", 3, signal);
    if (!found.flagged || unusualRows(found) > MOST_TIMES) return null;
    const csv = await unusualTimesCsv(source, "next", 3, signal);
    return inSlices(function* () { return yield* timeCaseSlices(yield* unusualStepSlices(yield* unusualTimeSlices(csv)), traces, yield* read(), clock); }(), signal, undefined, true);
  };
  const all = await Promise.allSettled([way(), times()]);
  signal.throwIfAborted();
  return all.flatMap((each) => each.status === "fulfilled" && each.value ? [each.value] : []);
}

/** The model of the main paths of a log as opened, and all its paths; found once for all that is filtered of it. */
const waysOf = new WeakMap<FlatCases, Promise<{ tree: ProcessTreeNode; variants: VariantStat[] } | null>>();
function wayOf(whole: FlatCases): Promise<{ tree: ProcessTreeNode; variants: VariantStat[] } | null> {
  let way = waysOf.get(whole);
  if (!way) {
    way = (async () => {
      const variants = await inSlices(tablePathSlices(whole), undefined, undefined, true), main = modelPaths({ variants, trace_count: whole.ids.length }).find(({ label }) => label === MAIN_PATHS);
      return main ? { tree: (await (await import("../common-paths")).pathsModel(whole.names, main)).tree, variants } : null;
    })();
    way.catch(() => waysOf.delete(whole));
    waysOf.set(whole, way);
  }
  return way;
}
const besides = new WeakMap<readonly Trace[], { whole: FlatCases; item: Promise<SummaryItem | null> }>();

/** Round QM: that the cases a filter keeps leave the usual way more or less often than those it leaves out; null until it is known, or where it is no news. `whole`: the log as opened. */
export function useWayBeside({ traces, whole, wanted }: { traces: readonly Trace[]; whole: FlatCases | null; wanted: boolean }): SummaryItem | null {
  const [found, setFound] = useState<{ of: readonly Trace[]; item: SummaryItem | null } | null>(null), on = wanted && whole !== null && whole.steps.length <= MOST_EVENTS;
  useEffect(() => {
    if (!on || !whole) return;
    const stop = new AbortController(), before = besides.get(traces);
    const item = before?.whole === whole ? before.item : wayOf(whole).then((way) => way && inSlices(function* () { return yield* besideWaySlices(way.tree, way.variants, whole, yield* runningCaseSlices(whole), traces); }(), stop.signal, undefined, true));
    let done = false;
    besides.set(traces, { whole, item });
    item.then((own) => { done = true; if (!stop.signal.aborted) setFound({ of: traces, item: own }); }, () => { besides.delete(traces); });
    return () => { stop.abort(); if (!done) besides.delete(traces); };
  }, [on, traces, whole]);
  return found && found.of === traces ? found.item : null;
}
