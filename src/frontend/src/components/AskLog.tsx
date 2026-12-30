import { useCallback, useMemo } from "react";
import { casesNamed, caseText, columnsText, followsText, promptText, questionsToAsk, type Asked } from "../ask-log";
import { tooManySteps } from "../finding-help";
import { eventsOf } from "../lean-cases";
import { exportBaseName, type LogColumnNames } from "../log-csv";
import { loadedTraces, useTraces } from "../mine-traces";
import { namesSaid, withoutNames } from "../names-apart";
import { shownLogName } from "../opened-log-file";
import type { OverdueRows } from "../overdue-rows";
import { firstSections, reportAbout, reportSections } from "../report";
import { aboutText, sectionText } from "../report-text";
import { copyProfileSlices } from "../share-copy";
import { inSlices, SLICED_EVENTS } from "../slices";
import { useSystemMarks } from "../system-work";
import type { MineraExport } from "../types";
import { AskPanel, type Told } from "./AskPanel";
import { TraceLoadNote } from "./TraceLoadNote";
import { useReportFindings } from "./useReportFindings";
import { useSliced } from "./useSliced";

/**
 * Round RF: a question about the log, with what Minera found in it. The page asked for a prompt to be built, then copied, out of
 * counts of steps and paths without a single time; everything of it is still there below, for who wants to set it all.
 */
export function AskLog({ data, filters, allCases, filtered = false, wholeId, logSpan, stoppedFiltered = false, rowsOverdue, names, busy = false }: {
  data: MineraExport; filters: readonly string[]; allCases: number | null; filtered?: boolean; wholeId?: string; logSpan?: readonly [number, number] | null;
  stoppedFiltered?: boolean; rowsOverdue?: OverdueRows | null; names?: LogColumnNames | null; busy?: boolean;
}) {
  const load = useTraces(data), traces = loadedTraces(load), ready = load.status === "ready";
  const small = useMemo(() => eventsOf(traces) < SLICED_EVENTS, [traces]);
  const { findings } = useReportFindings({ data, traces, ready, logSpan, filters, allCases, stoppedFiltered, filtered, wholeId, map: null, mapNote: null, small, rowsOverdue });
  const activities = useMemo(() => data.activities.map(({ name }) => name), [data.activities]);
  const profile = useSliced(function* () { return ready ? yield* copyProfileSlices(traces, activities, names) : null; }, [ready, traces, activities, names], small);
  const [marks] = useSystemMarks(shownLogName(data.dataset));

  /** What is known of the log, whatever is asked. */
  const known = useMemo(() => {
    if (!findings || !profile) return null;
    const sections = tooManySteps(data) ? firstSections(findings) : reportSections(findings);
    return { about: aboutText(reportAbout(findings, shownLogName(data.dataset), new Date())), parts: [...sections.map(sectionText), followsText(data), columnsText(profile)].filter((part) => part !== null) };
  }, [findings, profile, data]);

  const compose = useCallback(async (asked: string, { named, before }: { named: boolean; before: readonly Asked[] }, signal?: AbortSignal): Promise<Told> => {
    const { about, parts } = known!;
    return inSlices((function* () {
      const cases = yield* casesNamed(asked, traces), leave = new Set(named ? [] : profile!.columns.filter(({ kind }) => kind === "contact").map(({ key }) => key));
      const all = [...cases.map((place) => caseText(traces[place], activities, leave)), ...parts], write = (renamed: boolean) => promptText({ question: asked, about, parts: all, renamed, before });
      const plain = write(false);
      if (named) return { question: asked, text: plain, key: [], cases: cases.length };
      const key = yield* namesSaid([plain], traces, activities, profile!, marks);
      return { question: asked, text: withoutNames(write(key.length > 0), key), key, cases: cases.length };
    })(), signal);
  }, [known, traces, activities, profile, marks]);
  const people = (data.resources?.resources ?? []).length > 1, questions = questionsToAsk({ slow: Boolean(findings?.summary && findings.summary.max > 0), people, filtered });
  return <AskPanel name={shownLogName(data.dataset)} fileBase={exportBaseName(data.dataset, false)} known={known} compose={compose} questions={questions} thing={["case", "cases"]} busy={busy}
    tells="how long cases take, where they wait, what the slow ones have in common"
    waitingFor={ready ? <p className="empty-note" role="status">Looking for what stands out in the log…</p> : <TraceLoadNote load={load} cases={data.trace_count} />} />;
}
