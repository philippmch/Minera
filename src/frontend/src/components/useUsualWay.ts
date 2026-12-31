import { useEffect, useMemo, useState } from "react";
import { calendarSeconds } from "../calendar-seconds";
import { durationWords } from "../duration-words";
import type { LogClock } from "../log-clock";
import { shownLogName } from "../opened-log-file";
import type { ReportSection } from "../report";
import type { SheetTable } from "../sheet-export";
import { known } from "../slices";
import { readStored, writeStored } from "../storage";
import type { MineraExport, Trace } from "../types";
import { checkUsualWay, usualWayChecked, usualWayDiagram, usualWaySlices, usualWayTitle, type CheckRequests, type UsualWay } from "../usual-way";
import { doerOf, useSystemMarks } from "../system-work";
import { useWorkingHours, workingSchedule } from "../working-hours";
import { modelFlow } from "./FlowDiagram";
import { useSliced } from "./useSliced";

const ASKED_KEY = "minera.reportUsualWay";

/** A section of the report that costs a question to the server: made where it is asked for. */
export interface AskedSection {
  /** What the section would be called; null where nothing can be checked. */
  title: string | null;
  wanted: boolean;
  onWanted: (wanted: boolean) => void;
  /** Asked for, and not there yet. */
  waiting: boolean;
  error: string | null;
  section: ReportSection | null;
  tables: SheetTable[];
}

/**
 * Round QK: the report's section on the cases that leave the usual way. It costs a check on the server, so it is there where one was
 * made on Conformance, and for who asks for it: then in every later report too, as the sections left out are.
 */
export function useUsualWay({ data, requests, traces, ready, logEnd, span, clock, small }: { span?: readonly [number, number] | null; data: MineraExport; requests: CheckRequests | null; traces: readonly Trace[]; ready: boolean; logEnd: number | null; clock: LogClock | null; small: boolean }): AskedSection {
  const title = useMemo(() => requests ? usualWayTitle(data) : null, [data, requests]);
  const [wanted, setWanted] = useState(() => { const asked = readStored(ASKED_KEY); return asked === "1" || asked !== "0" && usualWayChecked(data); });
  const [found, setFound] = useState<{ of: MineraExport; way?: UsualWay; error?: string } | null>(null), of = found?.of === data ? found : null;
  const wants = wanted && title !== null && ready && clock !== null;
  useEffect(() => {
    if (!wants || of || !requests) return;
    const stopped = new AbortController();
    checkUsualWay(data, requests, stopped.signal).then((way) => { if (!stopped.signal.aborted) setFound({ of: data, way }); },
      (cause: unknown) => { if (!stopped.signal.aborted) setFound({ of: data, error: cause instanceof Error ? cause.message : String(cause) }); });
    return () => stopped.abort();
  }, [wants, of, data, requests]);
  const names = useMemo(() => data.activities.map(({ name }) => name), [data.activities]);
  const way = wants ? of?.way ?? null : null;
  const diagram = useMemo(() => { const flow = way?.tree ? modelFlow(way.tree, data) : null, picture = flow && usualWayDiagram(flow.layout); return picture ? { picture, through: flow!.through } : null; }, [way, data]);
  const [marks] = useSystemMarks(shownLogName(data.dataset ?? "")), [working] = useWorkingHours(), drawn = !!way?.drawn;
  const read = useMemo(() => { if (!drawn || !clock) return undefined; const schedule = workingSchedule(working, clock); return { measure: schedule?.measure ?? calendarSeconds, duration: durationWords(traces, clock, schedule), person: (name: string) => doerOf(name, marks) === "person", counted: { clock, hours: working.text, ...(working.daysOff ? { daysOff: working.daysOff } : {}) }, calendar: durationWords(traces, clock, null) }; }, [drawn, clock, working, traces, marks]);
  const made = useSliced(() => way && clock ? usualWaySlices(way, { traces, names, logEnd, span, clock, diagram, read }) : known(null), [way, traces, names, logEnd, span?.[0], span?.[1], clock, diagram, read], small);
  const error = wants ? of?.error ?? null : null;
  return {
    title, wanted: wanted && title !== null, waiting: wanted && title !== null && !made && !error, error, section: way && made ? made.section : null, tables: way && made ? made.tables : [],
    onWanted: (next) => { writeStored(ASKED_KEY, next ? "1" : "0"); setWanted(next); if (next && of?.error) setFound(null); },
  };
}
