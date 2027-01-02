import type { OnFilterSteps } from "./StepsOnly";
import { AttributeBreakdownPanel } from "./AttributeBreakdownPanel";
import { InShort } from "./InShort";
import { caseSpan, eventTimes, logStartSource, type BreakdownFilterRequest } from "../attribute-breakdown";
import type { StartSource } from "../step-durations";
import { type CSSProperties, Fragment, type ReactNode, useCallback, useContext, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { readStored, writeStored } from "../storage";
import { csvBlob, csvBlobInTurns, downloadBlob, fileSafe } from "../download";
import { caseRowEntries, caseSearchIndex } from "../app-logic";
import { besideName, columnValues, findCases, latestWall, parseCaseQuery, queryColumnNames, queryReading, searchFilters } from "../case-search";
import type { FilterOptions, TimeFilterMode } from "../api";
import { farDateSlices } from "../far-dates";
import { describeFilters } from "../filter-summary";
import { type MineraExport, type Trace, numberFormat } from "../types";
import { namedWithUnit } from "../unit-words";
import { amountFigures, amountHeader, amountReading, amountsOfLogSlices, amountTextOf } from "../case-amounts";
import { useChosenAmount } from "./AmountSelect";
import { amountOrders, CASE_ORDERS, type CaseOrder, caseDurationSeconds, orderCaseSlices } from "../case-order";
import { gapsBefore, sameThroughout } from "../case-events";
import { loadedTraces, useCasesComing, useTraces } from "../mine-traces";
import { clockCaption, clockDay, dataClock, logClock, sentenceTime, severalZones, timeLike, type LogClock } from "../log-clock";
import { caseSpanSlices, dayWords } from "../case-groups";
import { carriedOverSlices } from "../carried-over";
import { calendarSeconds } from "../calendar-seconds";
import { caseStays } from "../case-phases";
import { usePhases } from "../phases";
import { phaseColor } from "./Phases";
import { casesOfLogSlices } from "../flat-cases";
import { caseEndingSlices, mostStop } from "../open-cases";
import { inChunks, inSlices, known, sharedOnce, sharedSlices, SLICED_EVENTS, SlicesStopped, wholly, type Slices } from "../slices";
import { takeCaseAsk, useCaseAsk } from "../table-asks";
import { CaseWordsLine, useCaseWords } from "./useCaseWords";
import { useSliced, useSlicedKept } from "./useSliced";
import { useWhoElse } from "./useWhoElse";
import { xesStartRewrite } from "../xes-starts";
import { AllAtOnceNote } from "./AllAtOnceNote";
import { allAtOnceSlices } from "../all-at-once";
import { FarDatesNote } from "./FarDatesNote";
import { unsaidDueSlices } from "../open-ages";
import { CarriedCasesNote, CaseEndNotes } from "./OpenCasesNote";
import { useManyRounds } from "./PauseNotice";
import { CodedStepsNote, LookalikeStepsNote, OtherWordsNote, RenamedStepsNote } from "./StepRenameFields";
import { otherWordsSlices } from "../other-words";
import { renamedMidwaySlices } from "../renamed-midway";
import type { LookalikeSteps } from "../step-names";
import { stepDetailSlices } from "../step-details";
import { stepWordSlices } from "../step-words";
import { dayDuration, longDuration, workingDuration } from "../timing-overview";
import { businessHoursText, parseBusinessHours } from "../business-hours";
import { WorkingHoursControl } from "./WorkingHoursControl";
import { useWorkingHours, workingHours, workingSchedule, type WorkingSchedule } from "../working-hours";
import { tableCoverSlices } from "../workbook-cover";
import { filteredFile, keepFilteredFile } from "../filtered-files";
import { withXesPart } from "../xes-part";
import { LogShownContext } from "./LogShown";
import { TraceLoadNote } from "./TraceLoadNote";
import { downloadColumns, EXCEL_EVENT_LIMIT, exportBaseName, logCsvSlices, logSheetSlices, type LogColumnNames } from "../log-csv";
import { keepDownload, type Download } from "../log-setups";
import { shownLogName } from "../opened-log-file";
import { xlsxBlob, type SheetTable } from "../sheet-export";
import { noteAuthors, noteHead, useCaseNotes, useNoteMarks } from "../case-notes";
import { myName } from "../handover";
import { CaseNote } from "./CaseNote";
import { CaseReviewControl, CaseReviewLine, ShareOutDialog } from "./CaseReview";
import { useReview } from "../case-review";
import { caseTableHeaders, caseTableSlices, spanHeader, stepHeaders } from "../case-table";
import { TableExport } from "./TableExport";
import { CaseBeside } from "./CaseBeside";
import { type CaseRequest, CasesLikeContext, ShowCaseOnChartContext, useCaseName } from "./CaseLink";
import { isAddress } from "../case-names";
import {
  type DfgExportOptions,
  type XesExportOptions,
  fetchDfg,
  fetchXes,
} from "../api";
import { eventsOf, leanLog } from "../lean-cases";
import { toNewRows } from "../page-focus";

const PAGE_SIZE = 50;

// "2011-01-01T10:00:00.000Z" reads "2011-01-01 10:00:00 UTC": all-zero
// fractions go, the zone stays (as " UTC" or " +01:00").
// Round LM-C36: `dateOnly` (every time of the log at midnight, see
// atMidnight) shows the date alone: "2005-11-21", not "2005-11-21 00:00:00".
// Round LM-C38: `wholeMinutes` (every time of the log on the minute, see
// onTheMinute: an export of "HH:MM" cells) leaves out the seconds: "2024-03-01
// 13:45", not "2024-03-01 13:45:00".
// Round LM-C163: `unnamed` (the file names no zone, no-zone.ts): "2024-03-01 13:45" alone.
// Round RF: "said": the zone stands above the list, and not in each of its rows.
export function formatTimestamp(value: string, dateOnly = false, wholeMinutes = false, unnamed: boolean | "said" = false): string {
  if (!value) return "—";
  const match = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d(?::\d\d)?)(\.\d+)?(Z|[+-]\d\d:?\d\d)?$/.exec(value);
  // Only the date-time separator: "... CET" kept its T and lost its zone (round LM-C4).
  if (!match) return value.replace(/^(\d{4}-\d\d-\d\d)T/, "$1 ");
  const [, date, time, fraction = "", zone = ""] = match;
  if (dateOnly && /^00:00(?::00)?$/.test(time) && /^(\.0+)?$/.test(fraction)) return date;
  const keptFraction = /^\.0+$/.test(fraction) ? "" : fraction.replace(/0+$/, "");
  const zoneLabel = unnamed === "said" || zone === "Z" && unnamed ? "" : zone === "Z" ? " UTC" : zone ? ` ${zone}` : "";
  const shownTime = wholeMinutes && !keptFraction ? time.replace(/^(\d\d:\d\d):00$/, "$1") : time;
  return `${date} ${shownTime}${keptFraction}${zoneLabel}`;
}

/**
 * Round LM-C78: one end of a span from `value` to `other`: without its fraction of a second where the two are in
 * different minutes ("2025-09-03 13:06:41 → 2025-09-03 15:15:24"; a workbook's times all carry one). The events of an
 * opened case keep theirs.
 */
export function spanTime(value: string, other: string, dateOnly = false, wholeMinutes = false, unnamed: boolean | "said" = false): string {
  return formatTimestamp(value !== other && value.slice(0, 16) === other.slice(0, 16) ? value : value.replace(/^(\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d)\.\d+/, "$1"), dateOnly, wholeMinutes, unnamed);
}

/**
 * Round RF: "+01:00" stood twice in every row of the case list. A log written on one clock, winter and summer time of one place
 * included, says its zone once above its cases; one written on the clocks of several places keeps it at every time.
 */
export const zoneSaid = (clock: LogClock, above: boolean): boolean | "said" => clock.unnamed === true || (above && !severalZones(clock) ? "said" : false);

/** Round LM-C258: a case's first and last time, the zone they share written once: "2011-10-01 00:38:44 → 2011-10-13 10:37:37 +02:00". Round LM-C259: and so the day: "2011-10-01 08:15:39 → 08:16:21 +02:00". */
export function spanWords(first: string, last: string, dateOnly = false, wholeMinutes = false, unnamed: boolean | "said" = false): string {
  const from = spanTime(first, last, dateOnly, wholeMinutes, unnamed);
  if (!last || last === first) return from;
  const to = spanTime(last, first, dateOnly, wholeMinutes, unnamed), zone = / (?:UTC|[+-]\d\d:?\d\d)$/.exec(to)?.[0];
  const same = !zone || from.endsWith(zone), day = to.slice(0, 11);
  return `${zone && same ? from.slice(0, -zone.length) : from} → ${same && /^\d{4}-\d\d-\d\d $/.test(day) && from.startsWith(day) ? to.slice(11) : to}`;
}

/**
 * Round LM-C36: a time written at midnight on its own clock ("2005-11-21",
 * "2005-11-21 00:00:00", "2006-07-24T00:00:00.000+02:00"). A log whose every
 * time is one records dates only (fines, hospital and ERP extracts), so the
 * Event log shows its dates without a row of "00:00:00".
 */
export function atMidnight(value: string): boolean {
  if (value.length === 10) return /^\d{4}-\d\d-\d\d$/.test(value);
  return /^\d{4}-\d\d-\d\d[T ]00:00(?::00(?:\.0+)?)?(?:Z|[+-]\d\d:?\d\d)?$/.test(value);
}

/** Round LM-C38: a time written on the minute ("2024-03-01 13:45", "2024-03-01T13:45:00.000+01:00", a date alone). */
export function onTheMinute(value: string): boolean {
  if (value.length === 10) return /^\d{4}-\d\d-\d\d$/.test(value);
  return /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::00(?:\.0+)?)?(?:Z|[+-]\d\d:?\d\d)?$/.test(value);
}

/** Round NU: which columns the cases have at all, looked up once for the same cases. */
const columnsShown = (traces: readonly Trace[]) => shownOf(traces, [], () => {
  const said = leanLog(traces)?.says();
  if (said) return { showResource: said.resource, showLifecycle: said.lifecycle, showAttributes: said.attributes };
  const has = (test: (event: Trace["events"][number]) => unknown) => traces.some((trace) => trace.events.some(test));
  return { showResource: has((event) => event.resource), showLifecycle: has((event) => event.lifecycle), showAttributes: has((event) => event.attributes) };
});
const shownOf = sharedOnce<object, { showResource: boolean; showLifecycle: boolean; showAttributes: boolean }>(), latestOf = sharedOnce<object, number | undefined>();

/** The first and the last time of the log as written, and whether all of its times are days alone, or whole minutes. */
interface LogTimes { min: string; max: string; dateOnly: boolean; wholeMinutes: boolean; }
const logTimesSlices = (traces: readonly Trace[], startSource: StartSource | null, clock: LogClock): Slices<LogTimes | null> => logTimesOf(traces, [startSource, clock], () => readLogTimes(traces, startSource, clock));
const logTimesOf = sharedSlices<LogTimes | null>();

function* readLogTimes(traces: readonly Trace[], startSource: StartSource | null, clock: LogClock): Slices<LogTimes | null> {
  let min = "", max = "", first = Infinity, last = -Infinity, dateOnly = true, wholeMinutes = true;
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      const at = eventTimes(traces[index]);
      let events: Trace["events"] | null = null;
      for (let position = 0; position < at.length; position++) {
        const time = at[position];
        // Round NU: a time's text is only asked for where it tells something new.
        if (Number.isNaN(time) || !(wholeMinutes || time < first || time > last)) continue;
        const text = (events ??= traces[index].events)[position].timestamp;
        if (!text) continue;
        if (dateOnly && !atMidnight(text)) dateOnly = false;
        if (wholeMinutes && !dateOnly && !onTheMinute(text)) wholeMinutes = false;
        if (time < first) { first = time; min = text; }
        if (time > last) { last = time; max = text; }
      }
      // Round LM-C39: the log begins with its first step's start when a start column gives one.
      const started = startSource?.kind === "column" ? caseSpan(traces[index], startSource) : null;
      if (started && started.first < first && min) { first = started.first; min = timeLike(first, min, clock); }
    }
  });
  return min ? { min, max, dateOnly, wholeMinutes } : null;
}

/** Round MU: the squares of a case's strip; it is a third of the row at most and clips what does not fit (20 cases of 13,000 events drew 273,000). */
const CASE_STRIP_STEPS = 240;
/** Round MU: the events an opened case shows at first, and with each "Show more events". */
const CASE_EVENTS_PAGE = 1_000;
/** Round LM-C238: and the phases named above them. */
const CASE_PHASES = 12;

export function CaseRow({
  trace,
  data,
  showResource,
  showLifecycle,
  showAttributes,
  working,
  running,
  dateOnly = false,
  wholeMinutes = false,
  unnamed = false,
  startSource,
  clock,
  initiallyOpen = false,
  worth,
  among,
}: {
  /** Round QP: the cases shown, for an opened one to be held against those that went as it did, and when the log ends. */
  among?: { traces: readonly Trace[]; logEnd: number | null };
  /** Round LM-C95: what the case is worth, and what that is ("Order value"). */
  worth?: { value: number | null; label: string; text: (value: number) => string };
  trace: Trace;
  data: MineraExport;
  showResource: boolean;
  showLifecycle: boolean;
  showAttributes: boolean;
  /** Round LM-C11: durations in working hours (the Timing view's setting), with the schedule in words. */
  working?: { schedule: WorkingSchedule; words: string };
  /** Round LM-C23: probably still running at the log's end, or already running at its start; LM-C24: stopped early. */
  running?: "end" | "start" | "stopped";
  /** Round LM-C36: every time of the log is at midnight, so only dates are shown. */
  dateOnly?: boolean;
  /** Round LM-C38: every time of the log is on the minute, so no seconds are shown. */
  wholeMinutes?: boolean;
  /** The log's times name no zone. */
  unnamed?: boolean | "said";
  /** Round LM-C39: the log's step starts, from a start column: the case then runs from its first step's start, as in Timing. */
  startSource?: StartSource | null;
  clock?: LogClock;
  /** Round LM-C49: a case opened from another view shows its events at once. */
  initiallyOpen?: boolean;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const [shownEvents, setShownEvents] = useState(CASE_EVENTS_PAGE);
  const showOnChart = useContext(ShowCaseOnChartContext), showAlike = useContext(CasesLikeContext);
  const shown = useCaseName()(trace.case_id), address = isAddress(trace.case_id);
  const last = trace.events[trace.events.length - 1]?.timestamp;
  const started = startSource?.kind === "column" && clock ? caseSpan(trace, startSource) : null;
  const firstEnd = trace.events[0]?.timestamp;
  const first = started && firstEnd && started.first < (eventTimes(trace)[0] ?? NaN) ? timeLike(started.first, firstEnd, clock!) : firstEnd;
  const duration = caseDurationSeconds(trace, working?.schedule.measure, startSource);
  const calendar = working ? caseDurationSeconds(trace, undefined, startSource) : duration;
  const spanTitle = startSource?.kind === "column" ? "first step start to last event" : "first to last event";

  const measure = working?.schedule.measure;
  const same = useMemo(() => open && showAttributes ? sameThroughout(trace) : [], [open, showAttributes, trace]), once = new Set(same.map(([key]) => key));
  const { gaps, longest } = useMemo(() => open ? gapsBefore(trace, measure ?? calendarSeconds) : { gaps: null, longest: -1 }, [open, trace, measure]);
  const details = open && showAttributes && trace.events.some((event) => event.attributes && Object.keys(event.attributes).some((key) => !once.has(key)));
  const gapWords = (gap: number) => Number.isNaN(gap) ? "" : gap <= 0 ? dateOnly ? "same day" : "at once" : working ? workingDuration(gap, working.schedule.dayHours) : dateOnly ? dayDuration(gap) : longDuration(gap);
  // Round LM-C238: the phases of the process this case went through.
  const logName = shownLogName(data.dataset ?? ""), note = useCaseNotes(logName).get(trace.case_id), noteMark = useNoteMarks(logName).get(trace.case_id), review = useReview(logName).get(trace.case_id);
  const phases = usePhases(logName), walked = useMemo(() => open && phases.length ? caseStays(trace, data.activities.map(({ name }) => name), phases, measure ?? calendarSeconds, startSource) : null, [open, phases, trace, data, measure, startSource]);
  const stayWords = (seconds: number) => seconds <= 0 ? "" : ` ${working ? workingDuration(seconds, working.schedule.dayHours) : dateOnly ? dayDuration(seconds) : longDuration(seconds)}`;
  const inWords = (entries: readonly (readonly [string, unknown])[]) => entries.map(([key, value]) => `${key}: ${value}`).join(" · ");

  return (
    <li className={open ? "case open" : "case"}>
      <div className="case-row" onClick={() => setOpen(!open)}>
        {/* Round LM-C256: a case opened by the mouse alone; the row takes the button's click as its own. */}
        <button type="button" className="case-toggle" aria-expanded={open} aria-label={`Events of case ${shown}`}>{open ? "−" : "+"}</button>
        <span className="case-id" title={shown === trace.case_id ? undefined : trace.case_id}>{shown}</span>
        <span className="case-events">
          {numberFormat.format(trace.events.length)} {trace.events.length === 1 ? "event" : "events"}
        </span>
        {worth && <span className="case-worth" title={worth.label}>{worth.value === null ? "" : worth.text(worth.value)}</span>}
        <span className="case-span">
          {spanWords(first, last, dateOnly, wholeMinutes, unnamed)}
        </span>
        {working ? calendar !== undefined && calendar > 0 && duration !== undefined && (
          <span className="case-duration" title={`${spanTitle} in working hours (${working.words}); ${longDuration(calendar)} on the calendar`}>{workingDuration(duration, working.schedule.dayHours)}</span>
        ) : duration !== undefined && duration > 0 && <span className="case-duration" title={spanTitle}>{dateOnly ? dayDuration(duration) : longDuration(duration)}</span>}
        {running && <span className={running === "stopped" ? "case-running case-stopped" : "case-running"} title={running === "end"
          ? "Probably still running when the log ends: its last step has not ended, or it stopped at one most cases go on from, less than its usual wait before the end, so its duration is cut short"
          : running === "start" ? "Probably already running when the log begins: it starts at a step most cases come to from an earlier one, less than its usual wait after the start, so its duration is cut short"
          : "Stops early: it ends at a step most cases go on from, long before the log ends (closed outside the log, cancelled or left unfinished)"}>{running === "end" ? "running at the end" : running === "start" ? "running at the start" : "stopped early"}</span>}
        {review?.who && !review.done && <span className="case-for" title={`Given to ${review.who} to look into`}>for {review.who}</span>}
        {review?.done && <span className="case-running case-settled" title={review.who ? `Settled; it was given to ${review.who}` : "Somebody looked into it and marked it as settled"}>settled</span>}
        <span className="case-seq">
          {trace.events.slice(0, CASE_STRIP_STEPS).map((event, i) => (
            <i
              key={i}
              className="case-seq-dot"
              title={data.activities[event.activity].name}
            />
          ))}
        </span>
      </div>
      {!open && note && <p className="case-noted" onClick={() => setOpen(true)}>{noteHead(noteMark)}: {note}</p>}
      {open && (trace.attributes || same.length > 0) && (
        <div className="case-attrs">{inWords([...Object.entries(trace.attributes ?? {}), ...same.filter(([key]) => !trace.attributes || !(key in trace.attributes))])}</div>
      )}
      {open && among && <CaseBeside data={data} traces={among.traces} id={trace.case_id} logEnd={among.logEnd} />}
      {open && data.dataset && <CaseNote log={logName} id={trace.case_id} />}
      {open && data.dataset && <CaseReviewControl log={logName} id={trace.case_id} />}
      {open && (showOnChart || showAlike || address) && (
        <div className="case-actions">
          {showOnChart && <button type="button" className="btn-ghost" onClick={() => showOnChart(trace.case_id)} title="Mark this case on the dotted chart, among the other cases">Show on the dotted chart</button>}
          {showAlike && <button type="button" className="btn-ghost" onClick={() => showAlike(trace.case_id)} title="The cases that went most like this one: how long they took and how they ended">Cases like this one</button>}
          {address && <a className="btn-ghost" href={trace.case_id} target="_blank" rel="noopener noreferrer" title={trace.case_id}>Open its page</a>}
        </div>
      )}
      {walked && walked.stays.length > 0 && <p className="case-phases">{walked.stays.length === 1 ? "Phase" : "Phases"}: {walked.stays.slice(0, CASE_PHASES).map(({ phase, seconds }, at) => <Fragment key={at}>{at > 0 && " → "}
        <span className="phases-tag"><i style={{ background: phaseColor(phase) }} />{phases[phase].name}{stayWords(seconds)}</span></Fragment>)}{walked.stays.length > CASE_PHASES && ` → … (${numberFormat.format(walked.stays.length)} in all)`}</p>}
      {open && (
        <table className="case-events-table">
          {trace.events.length > 1 && <thead><tr><th aria-label="Number" /><th>Step</th>{walked && <th>Phase</th>}{showLifecycle && <th>Status</th>}{showResource && <th>Who</th>}{details && <th>Details</th>}<th className="case-event-time">Time</th>
            <th className="case-event-gap" title={working ? `How long after the event before, in working hours (${working.words})` : "How long after the event before"}>After</th></tr></thead>}
          <tbody>
            {trace.events.slice(0, shownEvents).map((event, i) => (
              <tr key={i}>
                <td className="num">{i + 1}</td>
                <td>{data.activities[event.activity].name}</td>
                {walked && <td className="case-event-phase">{walked.of[i] < 0 ? "" : <span className={i > 0 && walked.of[i] === walked.of[i - 1] ? "phases-tag phases-again" : "phases-tag"}><i style={{ background: phaseColor(walked.of[i]) }} />{phases[walked.of[i]].name}</span>}</td>}
                {showLifecycle && (
                  <td className="case-event-lifecycle">
                    {event.lifecycle ?? "—"}
                  </td>
                )}
                {showResource && (
                  <td className="case-event-resource">{event.resource ?? "—"}</td>
                )}
                {details && <td className="case-event-attrs">{inWords(Object.entries(event.attributes ?? {}).filter(([key]) => !once.has(key))) || <span className="case-event-none">—</span>}</td>}
                <td className="case-event-time">{formatTimestamp(event.timestamp, dateOnly, wholeMinutes, unnamed)}</td>
                {trace.events.length > 1 && <td className={i === longest ? "case-event-gap case-event-longest" : "case-event-gap"} title={i === longest ? "The longest pause of this case" : undefined}>{gapWords(gaps?.[i] ?? NaN)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {open && trace.events.length > shownEvents && (
        <button type="button" className="btn-ghost case-more" onClick={() => setShownEvents(shownEvents + CASE_EVENTS_PAGE)}>
          Show more events · {numberFormat.format(trace.events.length - shownEvents)} remaining
        </button>
      )}
    </li>
  );
}

// Downloads the mined log — after any filters applied at mine time — as
// standard XES, the interchange format read by process-mining tools. The
// file is serialized server-side from the cached session, so it matches what
// Minera actually analyzed.
export function buildXesExportOptions(
  variant: XesExportOptions["variant"],
  compress: boolean,
  inferMetadata: boolean,
  preserveNulls = false,
): XesExportOptions {
  return { variant, compress, inferMetadata, preserveNulls };
}

// Round LM-C35: a log this big downloads as .xes.gz unless unticked (a
// million events: 580 MB of XES, 21 MB compressed, in the same time).
export const XES_GZIP_DEFAULT_EVENTS = 100_000;

/** Round LM-C41: the browser's choice of the XES download's "start + complete events". */
export const XES_STEP_EVENTS_KEY = "minera.xesStepEvents";

export function XesButton({ dataset, available = true, filtered = false, events = 0, startSource = null }: { dataset: string; available?: boolean; filtered?: boolean; events?: number; startSource?: StartSource | null }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [variant, setVariant] = useState<"line_by_line" | "etree">("line_by_line");
  const [compress, setCompress] = useState(() => events >= XES_GZIP_DEFAULT_EVENTS);
  const [inferMetadata, setInferMetadata] = useState(false);
  const [preserveNulls, setPreserveNulls] = useState(false);
  // Round LM-C40: a start column goes out as a date, or each step as a start and a complete event.
  // Round LM-C41: remembered in this browser, as one who imports into ProM or Disco wants it each time.
  const [stepEvents, setStepEvents] = useState(() => readStored(XES_STEP_EVENTS_KEY) === "true");
  const chooseStepEvents = (on: boolean) => { setStepEvents(on); writeStored(XES_STEP_EVENTS_KEY, String(on)); };
  const startColumn = startSource?.kind === "column" ? startSource.key : null, log = useContext(LogShownContext);

  const download = () => {
    setBusy(true);
    setError(null);
    // The log's own offsets, as the app shows its times (round LM-C3).
    // Round LM-C12: and who did each step under org:resource, where ProM, Disco and pm4py look for it.
    // Round LM-C35: and compressed on several threads (Python's level 9 took 7 s more on a million events).
    fetchXes({ ...buildXesExportOptions(variant, compress, inferMetadata, preserveNulls), keepOffsets: true, standardRoles: true, compressFast: true },
      xesStartRewrite(startSource, stepEvents))
      .then(async (made) => {
        const part = filteredFile(log, shownLogName(dataset));
        downloadBlob(await withXesPart(made, part), `${exportBaseName(dataset, filtered)}.xes${compress ? ".gz" : ""}`);
        keepFilteredFile(part);
      })
      .catch((cause: Error) => setError(cause.message))
      .finally(() => setBusy(false));
  };

  return (
    <span className="pnml-export">
      {/* Round LM-C85: the button first, what it can be set to after it. */}
      <button className="btn-ghost" onClick={download} disabled={busy || !available} title={available ? "The standard format of process mining tools (ProM, Disco, pm4py)" : UNAVAILABLE_EXPORT} aria-label={busy ? undefined : "Download log as XES"} aria-describedby={available ? undefined : EXPORT_NOTE_ID}>
        {busy ? "Exporting…" : "XES"}
      </button>
      {startColumn !== null && <label title={`Each step as a start event at “${startColumn}” and a complete event at its timestamp, the form ProM and Disco measure how long a step took from. Unticked, each event carries “${startColumn}” as a date.`}><input type="checkbox" checked={stepEvents} onChange={(event) => chooseStepEvents(event.target.checked)} /> start + complete events</label>}
      {/* The writer's own settings rarely matter; they stay folded beside the download. */}
      <details className="dfg-options">
        <summary>XES options</summary>
        <div className="dfg-options-grid">
          <label title="Download a .xes.gz: ProM, Disco and pm4py read it as it is, at a 20th of the size"><input type="checkbox" checked={compress} onChange={(event) => setCompress(event.target.checked)} /> compressed (.xes.gz)</label>
          <label>
            Writer
            <select aria-label="XES export variant" value={variant} onChange={(event) => setVariant(event.target.value as "line_by_line" | "etree")}>
              <option value="line_by_line">Line by line</option>
              <option value="etree">Element tree</option>
            </select>
          </label>
          <label><input aria-label="Infer XES metadata" type="checkbox" checked={inferMetadata} onChange={(event) => setInferMetadata(event.target.checked)} /> infer metadata</label>
          <label><input aria-label="Preserve null markers" type="checkbox" checked={preserveNulls} onChange={(event) => setPreserveNulls(event.target.checked)} /> preserve null markers</label>
        </div>
      </details>
      {error && <span className="pnml-error" role="alert">{error}</span>}
    </span>
  );
}

// The open log (after its filters) as CSV, built from the cases this view
// loaded: spreadsheets and most process-mining tools read it.
function CsvButton({ dataset, traces, activities, ready, filtered, names }: {
  dataset: string; traces: readonly Trace[]; activities: readonly string[]; ready: boolean; filtered: boolean; names?: LogColumnNames | null;
}) {
  const log = useContext(LogShownContext);
  // Round LM-C34: a big log's CSV is written in slices, the page answering meanwhile (a share from 0 to 1, null when idle).
  const [progress, setProgress] = useState<number | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const save = (blob: Blob) => { downloadBlob(blob, `${exportBaseName(dataset, filtered)}.csv`); rememberDownload(dataset, traces, names); keepFilteredFile(filteredFile(log, shownLogName(dataset))); };
  const download = () => {
    if (eventsOf(traces) < SLICED_EVENTS) return save(csvBlob(wholly(logCsvSlices(traces, activities, undefined, names))));
    const controller = new AbortController();
    stop.current = controller;
    setProgress(0);
    inSlices(logCsvSlices(traces, activities, setProgress, names), controller.signal)
      .then((parts) => csvBlobInTurns(parts, controller.signal)).then(save)
      .catch((cause: unknown) => { if (!(cause instanceof SlicesStopped) && !controller.signal.aborted) throw cause; })
      .finally(() => { if (stop.current === controller) { stop.current = null; setProgress(null); } });
  };
  return (
    <button className="btn-ghost" onClick={download} disabled={!ready || progress !== null} aria-label={progress === null ? "Download log as CSV" : undefined} title={ready ? `One row per event: ${exportColumnsText(names)} and the other columns` : "The cases are still loading"}>
      {progress !== null ? `Writing… ${Math.floor(progress * 100)} %` : "CSV"}
    </button>
  );
}

/** Round LM-C104: a download by the log's own names is read, when it is opened again here, as it was written. */
function rememberDownload(dataset: string, traces: readonly Trace[], names?: LogColumnNames | null): void {
  const own = downloadOf(dataset, traces, names);
  if (own) keepDownload(own.log, own.columns, own.roles);
}
function downloadOf(dataset: string, traces: readonly Trace[], names?: LogColumnNames | null): Download | null {
  if (!names?.case_id && !names?.activity || !traces.some((trace) => trace.events[0]?.timestamp)) return null;
  const { header, roles } = downloadColumns(traces, names);
  return { log: shownLogName(dataset), columns: header, roles };
}

/** Round LM-C53: the fixed columns a download writes, by the log's own names where it had them. */
function exportColumnsText(names?: LogColumnNames | null): string {
  return [names?.case_id ?? "case_id", names?.activity ?? "activity", names?.timestamp ?? "timestamp", names?.resource ?? "resource"].join(", ");
}

// Round LM-C13: the open log as an Excel workbook. Opening the CSV in Excel
// splits it on semicolons in German, French or Dutch settings (one column of
// text) and reads ids like "00123" as numbers; the workbook has its columns,
// dates and numbers already typed.
function ExcelButton({ dataset, traces, activities, ready, filtered, events, names }: {
  dataset: string; traces: readonly Trace[]; activities: readonly string[]; ready: boolean; filtered: boolean; events: number; names?: LogColumnNames | null;
}) {
  // Round LM-C14: how far the workbook is (a share from 0 to 1), null when idle.
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const log = useContext(LogShownContext);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const busy = progress !== null;
  const tooMany = events > EXCEL_EVENT_LIMIT;
  const download = () => {
    const controller = new AbortController();
    stop.current = controller;
    setProgress(0);
    setError(null);
    // Round LM-C105: a workbook is sent on: it says itself which of its columns are which, in whatever browser it is opened.
    const own = downloadOf(dataset, traces, names), title = exportBaseName(dataset, filtered), part = filteredFile(log, shownLogName(dataset));
    // Round LM-C293: and what the filters leave out of it, on a page behind it; the whole log needs no such word.
    const written = function* () {
      const sheet = yield* logSheetSlices(traces, activities, names);
      return { sheet: { ...sheet, about: "Every event: its case, step and time, and the log's other columns" }, cover: filtered && log ? yield* tableCoverSlices([sheet], title, log, traces, workingHours()) : undefined };
    };
    inSlices(written(), controller.signal).then(({ sheet, cover }) => xlsxBlob([sheet], {
      ...(own || part ? { about: JSON.stringify({ ...own, ...(part ? { part } : {}) }) } : {}), ...(cover ? { cover } : {}),
      signal: controller.signal,
      onProgress: ({ rows, total }) => setProgress(total ? Math.min(1, rows / total) : 0),
    }))
      .then((blob) => { downloadBlob(blob, `${title}.xlsx`); rememberDownload(dataset, traces, names); keepFilteredFile(part); })
      .catch((cause: Error) => { if (!controller.signal.aborted) setError(`Could not write the workbook: ${cause.message}`); })
      .finally(() => { if (stop.current === controller) { stop.current = null; setProgress(null); } });
  };
  const title = tooMany ? `An Excel sheet holds ${EXCEL_EVENT_LIMIT.toLocaleString("en-US")} rows and this log has ${events.toLocaleString("en-US")} events: download it as CSV or XES instead.`
    : ready ? `One row per event, as the CSV: times ${severalZones(logClock(traces)) ? "with their time zone, as text (Excel's dates have none)" : "as dates on the log's own clock"}, amounts as numbers, ids as text` : "The cases are still loading";
  return (
    <span className="pnml-export">
      <button className="btn-ghost" onClick={download} disabled={!ready || busy || tooMany} aria-label={busy ? undefined : "Download log as Excel"} title={title}>
        {busy ? (progress ?? 0) < 1 ? `Writing… ${Math.floor((progress ?? 0) * 100)} %` : "Packing…" : "Excel"}
      </button>
      {busy && <button className="btn-ghost" onClick={() => { stop.current?.abort(); stop.current = null; setProgress(null); }}>Stop</button>}
      {error && <span className="pnml-error" role="alert">{error}</span>}
    </span>
  );
}

// The DFG filter controls as the panel labels them; an error that names a
// control by its wire name reads with the label instead.
const DFG_CONTROL_LABELS: ReadonlyArray<[string, string]> = [
  ["keep_all_activities", "Keep all activities"], ["activities_percentage", "Activities percentage"],
  ["paths_percentage", "Paths percentage"], ["most_common_paths", "Most common paths"],
  ["noise_threshold", "Noise threshold"], ["keep_connected", "Connected threshold"],
  ["to_activity", "To activity"], ["from_activity", "From activity"], ["contain_activity", "Contain activity"],
];
/** A DFG export error as the panel words it: controls by their labels, and a missing activity (the reference's
 * KeyError, kept verbatim in parentheses) named as such. */
export function dfgErrorText(message: string): string {
  const missing = /^KeyError: (['"])(.*)\1$/s.exec(message);
  if (missing) return `No activity “${missing[2]}” in this log (${message}).`;
  let text = message;
  for (const [wire, label] of DFG_CONTROL_LABELS) text = text.split(wire).join(`“${label}”`);
  return text;
}

function DfgButton({ dataset, available = true, filtered = false }: { dataset: string; available?: boolean; filtered?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [options, setOptions] = useState<DfgExportOptions>({});

  const setNumber = (name: keyof DfgExportOptions, value: string) => {
    setError(null);
    setOptions((current) => ({
      ...current,
      [name]: value.trim() ? Number(value) : undefined,
    }));
  };
  const setText = (name: keyof DfgExportOptions, value: string) => {
    // An emptied text field means "not set", as it does for the numeric fields.
    setError(null);
    setOptions((current) => ({ ...current, [name]: value === "" ? undefined : value }));
  };

  const download = () => {
    setBusy(true);
    setError(null);
    fetchDfg(options)
      .then((text) => {
        const blob = new Blob([text], { type: "text/plain" });
        downloadBlob(blob, `${exportBaseName(dataset, filtered)}.dfg`);
      })
      .catch((cause: Error) => setError(dfgErrorText(cause.message)))
      .finally(() => setBusy(false));
  };

  return (
    <span className="pnml-export">
      {/* Round LM-C85: few people want the graph as a file; it is folded away from the three downloads of the log. */}
      <details className="dfg-options">
        <summary>Follows graph (.dfg)</summary>
        <div className="dfg-options-grid">
          <label>
            Noise threshold
            <input
              type="number"
              min="0"
              step="any"
              value={options.noise_threshold ?? ""}
              onChange={(event) => setNumber("noise_threshold", event.target.value)}
            />
          </label>
          <label>
            Most common paths
            <input
              type="text"
              placeholder="A -> B"
              value={options.most_common_paths ?? ""}
              onChange={(event) => setText("most_common_paths", event.target.value)}
            />
          </label>
          <label>
            Activities percentage
            <input
              type="number"
              min="0"
              max="1"
              step="any"
              value={options.activities_percentage ?? ""}
              onChange={(event) => setNumber("activities_percentage", event.target.value)}
            />
          </label>
          <label>
            Paths percentage
            <input
              type="number"
              min="0"
              max="1"
              step="any"
              value={options.paths_percentage ?? ""}
              onChange={(event) => setNumber("paths_percentage", event.target.value)}
            />
          </label>
          <label>
            Connected threshold
            <input
              type="number"
              step="any"
              value={options.keep_connected ?? ""}
              onChange={(event) => setNumber("keep_connected", event.target.value)}
            />
          </label>
          <label>
            To activity
            <input
              type="text"
              value={options.to_activity ?? ""}
              onChange={(event) => setText("to_activity", event.target.value)}
            />
          </label>
          <label>
            From activity
            <input
              type="text"
              value={options.from_activity ?? ""}
              onChange={(event) => setText("from_activity", event.target.value)}
            />
          </label>
          <label>
            Contain activity
            <input
              type="text"
              value={options.contain_activity ?? ""}
              onChange={(event) => setText("contain_activity", event.target.value)}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={options.keep_all_activities ?? false}
              onChange={(event) =>
                setOptions((current) => ({
                  ...current,
                  keep_all_activities: event.target.checked,
                }))
              }
            />
            Keep all activities
          </label>
        </div>
        <button className="btn-ghost" onClick={download} disabled={busy || !available} title={available ? undefined : UNAVAILABLE_EXPORT} aria-describedby={available ? undefined : EXPORT_NOTE_ID}>
          {busy ? "Exporting…" : "Download DFG"}
        </button>
      </details>
      {error && <span className="pnml-error" role="alert">{error}</span>}
    </span>
  );
}

/**
 * Round LM-C53: above the case list, the cases it shows as a table (Copy / Excel, one row per case), and with a
 * search, Keep the cases it found or Leave them out.
 */
function CaseTableLine({ shown, total, query, order, orders, worth, busy, tables, file, onFilter, picker, lasting, onShareOut }: {
  shown: readonly unknown[]; total: number; query: string; order: CaseOrder; busy: boolean;
  /** Round LM-C95: the orders the list offers, and what the cases a search found are worth, in words. */
  orders: ReadonlyArray<{ value: CaseOrder; label: string }>; worth?: string | null;
  tables: () => Slices<SheetTable[]>; file: string; onFilter?: (keep: boolean) => void; picker?: ReactNode;
  /** Round LM-C55: the filter Keep / Leave out set, in words, when the search is one the filters say themselves. */
  lasting?: { keep: string | null; leave: string | null };
  /** Round LM-C373: asks who looks into which of them. */
  onShareOut?: () => void;
}) {
  const how = (phrase: string | null | undefined) => phrase ? `the filter “${phrase}”, which you can change in Filters, save, or use on another log` : "a filter of these cases by their ID, which you can remove";
  const count = shown.length, all = !query || count === total;
  const ordered = order === "log" ? "" : ` (${(orders.find((entry) => entry.value === order)?.label ?? "").replace(/^\p{L}/u, (letter) => letter.toLowerCase())})`;
  const what = all ? `${count === 1 ? "The case" : `The ${numberFormat.format(count)} cases`}` : `${count === 1 ? "The case" : `The ${numberFormat.format(count)} cases`} found`;
  return (
    <div className="case-table-line">
      <span title="One row per case: start, end, duration, events, first and last step, path, resources and the columns with one value per case">{what}{ordered}{!all && worth ? `, ${worth}` : ""}{count === 1 ? " as a row" : ", a row per case"}:</span>
      <TableExport tables={tables} file={file} label={`${all ? "the cases" : `the ${numberFormat.format(count)} cases found`}, one row per case`} shows={all ? undefined : `${what} by a search for “${query}”.`}
        names={{ copy: "Copy cases", excel: "Cases as Excel" }} />
      {picker}
      {onShareOut && count > 1 && <button type="button" className="btn-ghost" title="Who looks into which of these cases: each gets a name, and can be marked as settled" onClick={onShareOut}>Share out…</button>}
      {!all && onFilter && (
        <>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(true)}
            title={`Keep only the ${numberFormat.format(count)} cases found by “${query}”: ${how(lasting?.keep)}`}>Keep these cases</button>
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => onFilter(false)}
            title={`Leave out the ${numberFormat.format(count)} cases found by “${query}”: ${how(lasting?.leave)}`}>Leave them out</button>
        </>
      )}
    </div>
  );
}

/** Round LM-C54: the case table's columns, as the reader chose them last (any log). */
export interface CaseTableChoice { hidden: string[]; steps: string[];
  /** Round LM-C55: pairs of steps whose time between is a column ("Hours from Triage to Resolved"). */
  spans?: Array<[string, string]> }
const CASE_TABLE_KEY = "minera.caseTableColumns";

export function readCaseTableChoice(): CaseTableChoice {
  try {
    const stored = JSON.parse(readStored(CASE_TABLE_KEY) ?? "null") as Partial<CaseTableChoice> | null;
    const strings = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
    const spans = Array.isArray(stored?.spans) ? stored.spans.filter((pair): pair is [string, string] =>
      Array.isArray(pair) && pair.length === 2 && typeof pair[0] === "string" && typeof pair[1] === "string") : [];
    return { hidden: strings(stored?.hidden), steps: strings(stored?.steps), spans };
  } catch {
    return { hidden: [], steps: [], spans: [] };
  }
}

/**
 * Round LM-C54: which columns the case table has (a tick each, Case ID always) and the steps whose time it adds as
 * two columns ("Resolved at", "Hours to Resolved"): when the case first reached the step and how long after its start.
 */
export function CaseColumnsPicker({ headers, activities, choice, onChoose, working, small = true }: {
  /** The table's columns with every column shown (step columns included). */
  headers: () => string[] | Slices<string[]>; /** Round NY: false where finding them takes a moment. */ small?: boolean; activities: readonly string[]; choice: CaseTableChoice; onChoose: (choice: CaseTableChoice) => void; working: boolean;
}) {
  const [open, setOpen] = useState(false);
  const all = useSlicedKept(function* () { const made = open ? headers() : []; return Array.isArray(made) ? made : yield* made; }, [open, headers], [open], small) ?? [];
  const present = new Set(activities);
  const steps = choice.steps.filter((step) => present.has(step));
  // Round LM-C55: the time between two steps.
  const spans = (choice.spans ?? []).filter(([from, to]) => present.has(from) && present.has(to) && from !== to);
  const [spanFrom, setSpanFrom] = useState(""), [spanTo, setSpanTo] = useState("");
  const stepColumns = new Set([...steps.flatMap((step) => stepHeaders(step, working)), ...spans.map(([from, to]) => spanHeader(from, to, working))]);
  const plain = all.filter((header) => !stepColumns.has(header));
  const hidden = new Set(choice.hidden);
  const shownCount = plain.filter((header) => header === "Case ID" || !hidden.has(header)).length + steps.length * 2 + spans.length;
  const toggle = (header: string, on: boolean) =>
    onChoose({ ...choice, hidden: on ? choice.hidden.filter((name) => name !== header) : [...choice.hidden, header] });
  return (
    <details className="case-columns" onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}>
      <summary title="Choose the table's columns and add the time each case reached a step">
        Columns{open && all.length ? ` (${shownCount} of ${plain.length + steps.length * 2 + spans.length})` : choice.hidden.length || steps.length || spans.length ? " (chosen)" : ""}
      </summary>
      {open && (
        <div className="case-columns-body">
          <div className="case-columns-list" role="group" aria-label="Columns of the case table">
            {!all.length && <small role="status">Reading the columns…</small>}
            {plain.map((header) => (
              <label key={header}>
                <input type="checkbox" checked={header === "Case ID" || !hidden.has(header)} disabled={header === "Case ID"}
                  onChange={(event) => toggle(header, event.target.checked)} />
                {header}
              </label>
            ))}
          </div>
          <div className="case-columns-steps">
            <span>Step times:</span>
            {steps.map((step) => (
              <span className="case-columns-step" key={step}>
                {step}
                <button type="button" className="btn-ghost" aria-label={`Remove the time of ${step}`}
                  onClick={() => onChoose({ ...choice, steps: choice.steps.filter((name) => name !== step) })}>×</button>
              </span>
            ))}
            <select aria-label="Add a step's time to the table" value=""
              onChange={(event) => { if (event.target.value) onChoose({ ...choice, steps: [...choice.steps.filter((name) => name !== event.target.value), event.target.value] }); }}>
              <option value="">Add a step's time…</option>
              {activities.filter((name) => !steps.includes(name)).map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
            <small>When each case first reached the step, and {working ? "the working hours" : "the hours"} from its start.</small>
          </div>
          <div className="case-columns-steps case-columns-spans">
            <span>Time between steps:</span>
            {spans.map(([from, to]) => (
              <span className="case-columns-step" key={`${from}\u0000${to}`}>
                {from} → {to}
                <button type="button" className="btn-ghost" aria-label={`Remove the time from ${from} to ${to}`}
                  onClick={() => onChoose({ ...choice, spans: (choice.spans ?? []).filter(([a, b]) => a !== from || b !== to) })}>×</button>
              </span>
            ))}
            <select aria-label="From step" value={spanFrom} onChange={(event) => setSpanFrom(event.target.value)}>
              <option value="">From…</option>
              {activities.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
            <select aria-label="To step" value={spanTo} onChange={(event) => setSpanTo(event.target.value)}>
              <option value="">To…</option>
              {activities.filter((name) => name !== spanFrom).map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
            <button type="button" className="btn-ghost" disabled={!spanFrom || !spanTo || spanFrom === spanTo}
              onClick={() => {
                onChoose({ ...choice, spans: [...(choice.spans ?? []).filter(([a, b]) => a !== spanFrom || b !== spanTo), [spanFrom, spanTo]] });
                setSpanFrom(""); setSpanTo("");
              }}>Add</button>
            <small>{working ? "The working hours" : "The hours"} from the first time each case reached the first step to the first time it reached the second after it (empty when it did not).</small>
          </div>
          {(choice.hidden.length > 0 || steps.length > 0 || spans.length > 0) && (
            <button type="button" className="btn-ghost" onClick={() => onChoose({ hidden: [], steps: [], spans: [] })}>All columns, no step times</button>
          )}
        </div>
      )}
    </details>
  );
}

// /api/xes and /api/dfg export the backend's cached log, which belongs to this analysis only while its source is live.
const UNAVAILABLE_EXPORT = "Open the original CSV or XES log to export it: this analysis is not the backend's active log.";
const EXPORT_NOTE_ID = "log-export-unavailable";

export function EventLogView({ data, onCaseList, onDropSteps, onFilterSteps, onKeepPeriod, onNearSpan, available = true, filtered: logFiltered = false, part = logFiltered, filterWords, onFilterAttribute, busy = false, fileBase, wholeId, logSpan, stoppedFiltered = false, allCases = null, onMergeSteps, onMergeResources, onMergeValues, onRenameValue, caseRequest = null, onCaseShown, onShowOverTime, columnNames, appliedFilters = null, onApplyFilters, onCompare }: {
  data: MineraExport; available?: boolean; filtered?: boolean; /** Round OC: the filters leave some of the log out; else they only give steps, people or values other names. */ part?: boolean;
  /** Round LM-C371: asks about a list of cases from elsewhere, such as one pasted into the search. */
  onCaseList?: (text?: string) => void;
  /** Round LM-C55: the filters applied now, and how to apply others (a search's Keep / Leave out as filters of its own). */
  appliedFilters?: FilterOptions | null;
  onApplyFilters?: (filters: FilterOptions) => void;
  /** Round LM-C53: the log's own names for its case, activity, time and resource columns, for its CSV and Excel downloads. */
  columnNames?: LogColumnNames | null;
  /** Round LM-C50: Work over time split by a column of Cases by attribute (one value alone when given). */
  onShowOverTime?: (level: "case" | "event", key: string, value?: string) => void;
  /** Round LM-C66: a value's cases against the others, on the Compare view. */
  onCompare?: (level: "case" | "event", key: string, value: string) => void;
  /** Round LM-C49: a case asked for from another view (a click on its id): shown alone and open, until "Show all cases". */
  caseRequest?: CaseRequest | null;
  /** Round LM-C49: the asked-for case is on show (the request can go). */
  onCaseShown?: () => void;
  /** Round LM-C43: merge steps written in more than one way ("Prüfung", "Pruefung"). */
  onMergeSteps?: (groups: LookalikeSteps[]) => void;
  /** Round LM-C211: leave steps out of every case. */
  onDropSteps?: (names: readonly string[]) => void;
  /** Round LM-C44: merge resources written in more than one way ("Huber", "huber"). */
  onMergeResources?: (groups: LookalikeSteps[]) => void;
  /** Round LM-C45: merge another column's values written in more than one way (Cases by attribute). */
  onMergeValues?: (key: string, groups: LookalikeSteps[]) => void;
  /** Round LM-C45: give another column's value another name, or merge it into another value. */
  onRenameValue?: (key: string, value: string, to: string) => void;
  /** Round LM-C23: the first and last time (ms) of the log as opened, for the cases its time frame cuts short in a filtered view. */
  logSpan?: readonly [number, number] | null;
  /** Round LM-C65: keep only the events of a time frame; and the log's time frame without its far dates, once known. */
  onKeepPeriod?: (from: string, to: string, mode: TimeFilterMode) => void;
  onNearSpan?: (within: readonly [number, number]) => void;
  /** Round LM-C24: the filters already keep or leave out the cases that stop early. */
  stoppedFiltered?: boolean;
  /** The cases of the log as opened, in a filtered view. */
  allCases?: number | null;
  /** The filters in words. */
  filterWords?: readonly string[];
  /** Round LM-C18: names the log as opened, so Cases by attribute compares a filtered view with it. */
  wholeId?: string;
  /** Round LM-C15: keep or leave out the cases of a value in "Cases by attribute". */
  onFilterAttribute?: (request: BreakdownFilterRequest) => void;
  /** Round LM-C241: only the steps with a value left out or kept. */
  onFilterSteps?: OnFilterSteps;
  busy?: boolean;
  fileBase?: string;
}) {
  const load = useTraces(data);
  const traces = loadedTraces(load);
  // "unavailable" with a summary: a file saved without its cases.
  const waiting = load.status === "loading" || load.status === "error" || (load.status === "unavailable" && !!data.trace_summary);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [order, setOrder] = useState<CaseOrder>("log");
  // Round LM-C49: the case opened from another view, shown alone until the reader asks for all cases or searches.
  const [pinned, setPinned] = useState<{ id: string; from: string } | null>(caseRequest ? { id: caseRequest.id, from: caseRequest.from } : null);
  const casesPanel = useRef<HTMLElement>(null);
  const [onPhone] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.("(max-width: 600px)").matches);
  useEffect(() => {
    if (!caseRequest) return;
    setPinned({ id: caseRequest.id, from: caseRequest.from });
    setQuery("");
    onCaseShown?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caseRequest?.serial]);
  useEffect(() => {
    if (!pinned) return;
    // Again once the panels above have filled in (Cases by attribute, the notes), which pushes the case down.
    const scroll = () => casesPanel.current?.scrollIntoView?.({ block: "start" });
    scroll();
    const later = setTimeout(scroll, 400);
    return () => clearTimeout(later);
  }, [pinned]);

  // Show the resource and attribute columns only when the log carries them.
  const { showResource, showLifecycle, showAttributes } = useMemo(() => columnsShown(traces), [traces]);

  const who = useWhoElse(data);
  // Sorted and indexed once; the search runs on a deferred copy of the query so typing stays quick on big logs.
  const activityNames = useMemo(() => data.activities.map((activity) => activity.name), [data.activities]);
  const index = useMemo(() => caseSearchIndex(traces, activityNames), [traces, activityNames]);
  const deferredQuery = useDeferredValue(query);
  // Round LM-C11: with "Count working hours only" on (Timing, Process map), durations and the longest-first order count working time.
  const [workingSetting, setWorkingSetting] = useWorkingHours();
  const clock = useMemo(() => dataClock(data, traces), [data, traces]);
  const working = useMemo(() => {
    const schedule = workingSchedule(workingSetting, clock);
    const parsed = parseBusinessHours(workingSetting.text);
    return schedule && !("error" in parsed) ? { schedule, words: businessHoursText(parsed.slots) } : undefined;
  }, [workingSetting, clock]);
  // Round LM-C39: a log with a start column (see findStartSource) measures its cases from the first step's start.
  const startSource = useMemo(() => load.status === "ready" ? logStartSource(traces) : null, [load.status, traces]);
  // Round LM-C54: several words, "a phrase", -word, and a column's value ("Category: VPN", "Duration > 5d").
  const queryColumns = useMemo(() => queryColumnNames(traces, columnNames, true), [traces, columnNames]);
  // Round LM-C371: what the reader wrote on cases.
  const notes = useCaseNotes(shownLogName(data.dataset)), reviews = useReview(shownLogName(data.dataset));
  // Round LM-C373: a case stays in what a search found while it is settled or written about there, until the next search.
  const [searched, setSearched] = useState(0), besideNow = useRef({ notes, reviews });
  besideNow.current = { notes, reviews };
  const beside = useMemo(() => besideNow.current, [deferredQuery, searched, traces]); // eslint-disable-line react-hooks/exhaustive-deps
  const search = (text: string) => { setQuery(text); setSearched((serial) => serial + 1); setPinned(null); setLimit(PAGE_SIZE); };
  // Round LM-C375: what was asked for in the search of commands.
  const askedCases = useCaseAsk(shownLogName(data.dataset));
  useEffect(() => { if (!askedCases) return; takeCaseAsk(shownLogName(data.dataset)); search(askedCases); requestAnimationFrame(() => casesPanel.current?.scrollIntoView?.({ block: "start" })); }, [askedCases]); // eslint-disable-line react-hooks/exhaustive-deps
  const [sharing, setSharing] = useState(false), shownIds = useMemo(() => traces.map(({ case_id }) => case_id), [traces]);
  const valuesOf = useMemo(() => columnValues(traces, activityNames, beside), [traces, activityNames, beside]);
  // Round LM-C57: "Started: February" reads the last February the log reached.
  const latest = useMemo(() => latestOf(traces, [clock, startSource], () => latestWall(traces, clock, startSource)), [traces, clock, startSource]);
  const writtenQuery = useMemo(() => parseCaseQuery(deferredQuery, queryColumns, valuesOf, { latest }), [deferredQuery, queryColumns, valuesOf, latest]);
  const foundAsWritten = useMemo(() => findCases(index, writtenQuery, { activities: activityNames, startSource, measure: working?.schedule.measure, clock, beside }),
    [index, writtenQuery, activityNames, startSource, working, clock, beside]);
  // Round LM-C375: or the cases its words say.
  const said = useCaseWords({ query: deferredQuery, written: writtenQuery, found: foundAsWritten.length, index, traces, names: activityNames, columnNames, latest, end: logSpan?.[1] ?? null, log: shownLogName(data.dataset), ready: load.status === "ready", small: eventsOf(traces) < SLICED_EVENTS, schedule: working?.schedule ?? null });
  const parsedQuery = said.parsed, { states } = said;
  const found = useMemo(() => parsedQuery === writtenQuery ? foundAsWritten : said.waiting ? [] : findCases(index, parsedQuery, { activities: activityNames, startSource, measure: working?.schedule.measure, clock, beside, states }),
    [index, parsedQuery, writtenQuery, foundAsWritten, said.waiting, states, activityNames, startSource, working, clock, beside]);
  const askedOrder = said.read?.order;
  // "The slowest" sorts the list as long as it is asked for.
  const orderBefore = useRef<CaseOrder | null>(null);
  useEffect(() => {
    if (askedOrder) { setOrder((own) => { orderBefore.current ??= own; return askedOrder; }); setLimit(PAGE_SIZE); }
    else if (orderBefore.current) { const before = orderBefore.current; orderBefore.current = null; setOrder(before); setLimit(PAGE_SIZE); }
  }, [askedOrder]);
  const reading = said.read ? "" : queryReading(parsedQuery);
  // Round LM-C55: a search of column terms kept or left out as the filters themselves ("Category: VPN"), not by id.
  const searchFilterFor = useCallback((keep: boolean) => onApplyFilters && deferredQuery.trim()
    ? searchFilters(appliedFilters, parsedQuery, keep, { traces, activities: activityNames, working: !!working, clock, startColumn: startSource?.kind === "column" }) : null,
  [onApplyFilters, deferredQuery, appliedFilters, parsedQuery, traces, activityNames, working, clock, startSource]);
  const lasting = useMemo(() => {
    if (!onApplyFilters || !deferredQuery.trim() || load.status !== "ready") return undefined;
    const before = new Set(describeFilters(appliedFilters ?? {}));
    const phrase = (filters: FilterOptions | null) => filters ? describeFilters(filters).filter((text) => !before.has(text)).join(", ") || null : null;
    return { keep: phrase(searchFilterFor(true)), leave: phrase(searchFilterFor(false)) };
  }, [onApplyFilters, deferredQuery, load.status, appliedFilters, searchFilterFor]);
  // Round LM-C95: what each case is worth, on its row, to sort by and in the table (the amount Cases by attribute adds up).
  const small = useMemo(() => eventsOf(traces) < SLICED_EVENTS, [traces]);
  const end = logSpan?.[1] ?? null, among = useMemo(() => load.status === "ready" && traces.length > 1 ? { traces, logEnd: end } : undefined, [load.status, traces, end]);
  const amounts = useSliced(() => load.status === "ready" ? amountsOfLogSlices(traces, activityNames) : known(null), [load.status, traces, activityNames], small), amount = useChosenAmount(amounts);
  const amountValues = amount?.values ?? null;
  const worths = useMemo(() => amountValues && new Map<unknown, number>(traces.map((trace, place) => [trace, amountValues[place]])), [amountValues, traces]);
  const orders = amount ? [...CASE_ORDERS, ...amountOrders(amount.label)] : CASE_ORDERS;
  const amountRead = amounts && amount ? amountReading(amounts, amount) : "";
  const amountHead = amounts && amount ? amountHeader(amounts, amount) : null;
  const tableAmount = useMemo(() => amountHead && worths ? { header: amountHead, of: worths } : null, [amountHead, worths]);
  // Round LM-C54: the case table's columns and step times, as chosen last.
  const [tableChoice, setTableChoice] = useState(readCaseTableChoice);
  const chooseTable = (choice: CaseTableChoice) => { setTableChoice(choice); writeStored(CASE_TABLE_KEY, JSON.stringify(choice)); };
  const noteMarks = useNoteMarks(shownLogName(data.dataset)), notesBy = useMemo(() => noteAuthors({ notes, marks: noteMarks }, myName()), [notes, noteMarks]), noted = useMemo(() => notes.size ? traces.filter(({ case_id }) => notes.has(case_id)).map(({ case_id }) => case_id) : [], [notes, traces]);
  const keepNoted = (ids: string[], text: string) => onFilterAttribute?.({ key: "", level: "case", keep: true, shown: traces, row: { label: text, value: "", picked: { ids, text }, cases: ids.length, events: 0, median: null, mean: null } });
  const writers = useMemo(() => {
    const found = new Map<string | undefined, string[]>();
    if (notesBy) for (const id of noted) { const by = noteMarks.get(id)?.by, ids = found.get(by); if (ids) ids.push(id); else found.set(by, [id]); }
    return found.size > 1 ? [...found].map(([by, ids]) => ({ by, ids })).sort((a, b) => b.ids.length - a.ids.length).slice(0, 4) : [];
  }, [noted, notesBy, noteMarks]);
  const tableHeaders = useCallback(() => caseTableHeaders(traces, { activities: activityNames, clock, startSource, measure: working?.schedule.measure,
    endings: runningIdsRef.current, steps: tableChoice.steps, spans: tableChoice.spans, amount: tableAmount, notes, notesBy, reviews }), [traces, activityNames, clock, startSource, working, tableChoice.steps, tableChoice.spans, tableAmount, notes, notesBy, reviews]);
  // Round QQ: every case put in order once, not again for each search; until a big log's are, they stay as they were.
  const inOrder = useSlicedKept(() => orderCaseSlices(index, order, working?.schedule.measure, startSource, worths), [index, order, working, startSource, worths], [index], small || order === "log");
  const ordered = useMemo(() => {
    if (order === "log" || !inOrder) return found;
    if (found.length === index.length) return inOrder;
    const among = new Set(found);
    return inOrder.filter((row) => among.has(row));
  }, [found, index, inOrder, order]);
  const foundWorth = useMemo(() => worths && deferredQuery.trim() ? amountFigures(found.map((row) => worths.get(row.trace) ?? NaN)) : null, [worths, found, deferredQuery]);
  const pinnedRows = useMemo(() => pinned ? index.filter((row) => row.trace.case_id === pinned.id) : null, [pinned, index]);
  const filtered = pinnedRows ?? ordered;
  // Round LM-C23: the cases the log's time frame cuts short (still running at its end, already running at its start).
  // Round LM-C24: and the cases that stop early, at a step most cases go on from, long before the end.
  // Round LM-C33: on a big log worked out in slices after the page shows (0.7 s on a million events).
  const endings = useSliced(() => load.status === "ready" ? caseEndingSlices(traces, activityNames, logSpan, working?.schedule.measure) : known(null), [load.status, traces, activityNames, logSpan, working], small);
  // Round LM-C360: a list of invoices that does not say which are paid.
  const unsaid = useSliced(function* () { return load.status === "ready" && logSpan && data.event_count === data.trace_count ? yield* unsaidDueSlices(yield* casesOfLogSlices(traces, activityNames), logSpan[1], clock) : null; }, [load.status, traces, activityNames, logSpan, clock, data.event_count, data.trace_count], small);
  // Round LM-C152: the times read once for all that asks for them.
  const otherWords = useSliced(function* () { return load.status === "ready" && onMergeSteps ? yield* otherWordsSlices(yield* casesOfLogSlices(traces, activityNames)) : null; }, [load.status, traces, activityNames, !onMergeSteps], small);
  const renamed = useSliced(function* () { return load.status === "ready" && onMergeSteps ? yield* renamedMidwaySlices(yield* casesOfLogSlices(traces, activityNames)) : null; }, [load.status, traces, activityNames, !onMergeSteps], small);
  const stepWords = useSliced(() => load.status === "ready" && onMergeSteps ? stepWordSlices(traces, activityNames) : known(null), [load.status, traces, activityNames, !onMergeSteps], small);
  // Round OS: codes that mean several things cannot be told by a list of words: StepDetailsNotice offers what helps there.
  const mixedCodes = useSliced(() => load.status === "ready" && onMergeSteps ? stepDetailSlices(traces, activityNames) : known(null), [load.status, traces, activityNames, !onMergeSteps], small)?.steps === null;
  // Round LM-C277: what was done to all cases on one day, a price rise or a move to a new system.
  const atOnce = useSliced(function* () { return load.status === "ready" && onDropSteps ? yield* allAtOnceSlices(yield* casesOfLogSlices(traces, activityNames), clock) : null; }, [load.status, traces, activityNames, clock, !onDropSteps], small);
  const carried = useSliced(function* () { if (load.status !== "ready") return null; const table = yield* casesOfLogSlices(traces, activityNames); return yield* carriedOverSlices(yield* caseSpanSlices(table, calendarSeconds), table); }, [load.status, traces, activityNames], small);
  const manyRounds = useManyRounds(traces, activityNames, shownLogName(data.dataset), small);
  // Round LM-C65: dates years away from all the others, said first: they stretch everything below.
  const far = useSliced(() => load.status === "ready" ? farDateSlices(traces) : known(null), [load.status, traces], small);
  const timedEvents = useMemo(() => far ? traces.reduce((sum, trace) => sum + eventTimes(trace).filter((time) => !Number.isNaN(time)).length, 0) : 0, [far, traces]);
  useEffect(() => { if (far && !logFiltered) onNearSpan?.(far.within); }, [far, logFiltered]); // eslint-disable-line react-hooks/exhaustive-deps
  const filterIds = onFilterAttribute ? (ids: string[], keep: boolean, text: string) => onFilterAttribute({ key: "", level: "case", keep, shown: traces, row: { label: text, value: "", picked: { ids, text }, cases: ids.length, events: 0, median: null, mean: null } }) : undefined;
  const runningIds = useMemo(() => {
    const kinds = new Map<string, "end" | "start" | "stopped">();
    for (const id of endings?.open?.start?.ids ?? []) kinds.set(id, "start");
    if (mostStop(endings?.stopped)) return kinds;
    if (!stoppedFiltered) for (const id of endings?.stopped?.ids ?? []) kinds.set(id, "stopped");
    for (const id of endings?.open?.end?.ids ?? []) kinds.set(id, "end");
    return kinds;
  }, [endings, stoppedFiltered]);
  const runningIdsRef = useRef(runningIds);
  runningIdsRef.current = runningIds;

  // Round LM-C4: the first and last time by instant, each shown as written
  // (as text, times written in different offsets or spellings, such as
  // "2011-01-01 09:00 -05:00" beside "2011-01-01T12:00Z", sorted apart from
  // their instants).
  // Round LM-C33: read off each case's times as Cases by attribute reads them (parsed once), in slices on a big log.
  const timeSpan = useSliced(() => logTimesSlices(traces, startSource, clock), [traces, startSource, clock], small, "next");
  const dateOnly = timeSpan?.dateOnly ?? false, wholeMinutes = timeSpan?.wholeMinutes ?? false;
  // Round NU: the first cases of a big log are shown while the others are on their way.
  const coming = useCasesComing(), first = load.status === "loading" && !pinned && !query.trim() ? coming?.first : undefined;
  const ahead = useMemo(() => {
    if (!first?.length) return null;
    const own = dataClock(data, first), schedule = workingSchedule(workingSetting, own), parsed = parseBusinessHours(workingSetting.text);
    const times = first.flatMap((trace) => trace.events.map((event) => event.timestamp)).filter((time) => !!time), has = (test: (event: Trace["events"][number]) => unknown) => first.some((trace) => trace.events.some(test));
    return {
      rows: caseRowEntries(first, ""), clock: own, startSource: logStartSource(first),
      working: schedule && !("error" in parsed) ? { schedule, words: businessHoursText(parsed.slots) } : undefined,
      dateOnly: times.length > 0 && times.every(atMidnight), wholeMinutes: times.every(onTheMinute),
      showResource: has((event) => event.resource), showLifecycle: has((event) => event.lifecycle), showAttributes: has((event) => event.attributes),
    };
  }, [first, data, workingSetting]);
  const nameOf = useCaseName(), nameWidth = (ahead?.rows ?? filtered.slice(0, limit)).reduce((most, { trace }) => Math.min(28, Math.max(most, nameOf(trace.case_id).length)), 11);
  const inWords = working ? (seconds: number) => workingDuration(seconds, working.schedule.dayHours) : dateOnly ? dayDuration : longDuration;

  return (
    <>
    {/* Round LM-C22: the switch is on this page too (it was only in Timing and on the Process map). */}
    {load.status === "ready" && timeSpan && (
      <div className="event-log-working reveal">
        <WorkingHoursControl working={workingSetting} setWorking={setWorkingSetting} schedule={working?.schedule ?? null} clock={clock} />
        {!workingSetting.on && <small className="business-hours-note">Durations and waits below run on the calendar, nights and weekends included.</small>}
      </div>
    )}
    {!mixedCodes && <CodedStepsNote activities={data.activities} column={columnNames?.activity} words={stepWords} onName={onMergeSteps} busy={busy} />}
    <LookalikeStepsNote activities={data.activities} onMerge={onMergeSteps} busy={busy} />
    {otherWords && <OtherWordsNote found={otherWords} names={activityNames} counts={new Map(data.activities.map(({ name, count }) => [name, count]))} onMerge={onMergeSteps} busy={busy} />}
    {renamed && <RenamedStepsNote renamed={renamed} names={activityNames} day={(time) => dayWords(clockDay(clock, time))} onMerge={onMergeSteps} busy={busy} />}
    {data.resources && <LookalikeStepsNote kind="resource" activities={data.resources.resources.map((resource) => ({ name: resource.name, count: resource.event_count }))} onMerge={onMergeResources} busy={busy} />}
    {far && <FarDatesNote far={far} clock={clock} dateOnly={dateOnly} events={timedEvents} onKeep={onKeepPeriod} busy={busy} onFilter={filterIds} />}
    {atOnce && onDropSteps && <AllAtOnceNote found={atOnce} name={activityNames[atOnce.step]} onDropSteps={onDropSteps} busy={busy} />}
    {/* Round LM-C158: of a filtered log the filters may have left those out that were over. */}
    {carried && !part && manyRounds === false && <CarriedCasesNote by={carried.by} mostly={carried.mostly} ids={Array.from(carried.cases, (index) => traces[index].case_id)} of={traces.length} day={dayWords(clockDay(clock, carried.at))} typical={[longDuration(carried.typical[0]), longDuration(carried.typical[1])]} onFilter={filterIds} busy={busy} />}
    {endings && manyRounds === false && <CaseEndNotes fileBase={fileBase} endings={endings} unsaid={part ? null : unsaid} stoppedFiltered={stoppedFiltered} timeText={(time) => sentenceTime(clock, time, dateOnly)} duration={(seconds) => inWords(seconds ?? NaN)} busy={busy}
      onFilter={filterIds} onDropSteps={onDropSteps} />}
    {load.status === "ready" && traces.length > 1 && <InShort data={data} traces={traces} logSpan={logSpan} allCases={allCases} filters={filterWords} filtered={part} wholeId={wholeId} stoppedFiltered={stoppedFiltered} onFilter={onFilterAttribute} busy={busy} />}
    {load.status === "ready" && <AttributeBreakdownPanel onFilterSteps={onFilterSteps} traces={traces} activities={activityNames} onFilter={onFilterAttribute} busy={busy} fileBase={fileBase} filtered={logFiltered} part={part} filterWords={filterWords} wholeId={wholeId} working={working} dateOnly={dateOnly} onMergeValues={onMergeValues} onRenameValue={onRenameValue} onShowOverTime={onShowOverTime} onCompare={onCompare} logSpan={logSpan} renames={appliedFilters} who={who} />}
    <section className="panel log-panel reveal" ref={casesPanel}>
      <div className="panel-head">
        <h2>Cases</h2>
        <span className="panel-meta">
          {numberFormat.format(waiting ? data.trace_count : filtered.length)}
          {(deferredQuery.trim() || pinned) && !waiting ? ` of ${numberFormat.format(traces.length)}` : ""} {(waiting ? data.trace_count : deferredQuery.trim() || pinned ? traces.length : filtered.length) === 1 ? "case" : "cases"}
          {timeSpan &&
            ` · ${spanTime(timeSpan.min, timeSpan.max, dateOnly, wholeMinutes, zoneSaid(clock, true))} — ${spanTime(timeSpan.max, timeSpan.min, dateOnly, wholeMinutes, zoneSaid(clock, true))}${!dateOnly && zoneSaid(clock, true) === "said" && /(?:Z|[+-]\d\d:?\d\d)$/.test(timeSpan.min.slice(10)) ? ` (${clockCaption(clock)})` : ""}`}
          {timeSpan && working && ` · durations in working hours ("wh", "wd" = ${Math.round(working.schedule.dayHours * 10) / 10} h)`}
        </span>
        <input
          className="case-search"
          type="search"
          placeholder="Find cases: a word, or “longer than 10 days, without …”"
          aria-label="Find cases by ID, activity, resource or a column's value"
          title={"Say which cases you mean, by the names of this log: in North or West, longer than 30 days, not cancelled, visited more than once, started in March, still open.\nOr a few words: every word must be found (in the ID, steps, resources or values). \"Two words\" is one phrase, -word leaves out cases with it.\nA column's name and a colon reads that column alone: Category: VPN, Priority: P1, Amount > 1000, Step: Reopened, Resource: Dan Evans.\nNote: phoned finds the word in the notes on cases; Settled: no the cases not settled yet; For: Ana those given to Ana.\nDuration > 5d (or 12h, 2w) and Events >= 10 compare each case; Started: 2025-02, Ended < 2025-03-01 its dates.\nTriage → Resolved > 2d: the time from one step to the next (also \"Triage to Resolved\").\nKeep these cases turns column searches into filters you can save and use on another log."}
          value={query}
          onPaste={(event) => {
            // A field of one line would run the lines of a list together, and then look for a case with all of them.
            const text = event.clipboardData.getData("text/plain");
            if (onCaseList && text.trim().split(/[\r\n]+/).length > 1) { event.preventDefault(); onCaseList(text); }
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setPinned(null);
            setLimit(PAGE_SIZE);
          }}
        />
        <select className="case-order" aria-label="Order of the cases" value={orders.some((entry) => entry.value === order) ? order : "log"}
          onChange={(event) => { orderBefore.current = null; setOrder(event.target.value as CaseOrder); setLimit(PAGE_SIZE); }}>
          {orders.map((entry) => <option key={entry.value} value={entry.value}>{entry.label}</option>)}
        </select>
        {onCaseList && load.status === "ready" && traces.length > 1 && <button type="button" className="link-button case-list-ask" title="Case numbers out of Excel, a mail or a file: keep these cases, leave them out, or compare them with the others" onClick={() => onCaseList()}>Have a list of cases?</button>}
      </div>
      {/* Round LM-C147: on a line of their own, as short as their names: between the heading and the search they broke over two lines. */}
      {/* Round LM-C117: on a phone the downloads took half the screen before the first case; they are a press away there. */}
      <details className="log-downloads" open={!onPhone}>
        <summary>Download the log</summary>
        <span className="log-downloads-what">{logFiltered ? "Download the filtered log, a row per event:" : "Download the log, a row per event:"}</span>
        <CsvButton dataset={data.dataset} traces={traces} activities={activityNames} ready={load.status === "ready"} filtered={logFiltered} names={columnNames} />
        <ExcelButton dataset={data.dataset} traces={traces} activities={activityNames} ready={load.status === "ready"} filtered={logFiltered} events={data.event_count} names={columnNames} />
        <XesButton dataset={data.dataset} available={available} filtered={logFiltered} events={data.event_count} startSource={startSource} />
        <DfgButton dataset={data.dataset} available={available} filtered={logFiltered} />
      </details>
      {!available && <p className="export-note" id={EXPORT_NOTE_ID}>Exports are unavailable: {UNAVAILABLE_EXPORT}</p>}
      {waiting && <TraceLoadNote load={load} cases={data.trace_count} />}
      {load.status === "ready" && !pinned && deferredQuery.trim() && <CaseWordsLine query={deferredQuery} search={said} found={filtered.length} written={foundAsWritten.length} order={askedOrder && orders.find(({ value }) => value === askedOrder)?.label}
        context={{ traces, activities: activityNames, working: !!working, clock }} onSearch={search} />}
      {/* Round LM-C54: what the search understood, and a name before a colon that is no column. */}
      {load.status === "ready" && !pinned && deferredQuery.trim() && (reading || (filtered.length === 0 && parsedQuery.unknown.length > 0)) && (
        <p className="case-search-reading" role="status">
          {reading && <>{filtered.length === 1 ? "1 case" : `${numberFormat.format(filtered.length)} cases`}: {reading}.</>}
          {filtered.length === 0 && parsedQuery.unknown.length > 0 && (
            <> No column is called “{parsedQuery.unknown[0]}”. Columns: {queryColumns.filter((entry) => entry.name !== "Case" && entry.name !== "ID").slice(0, 14).map((entry) => entry.name).join(", ")}.</>
          )}
        </p>
      )}
      {/* Round LM-C53: the cases shown as a table (one row per case), and Keep / Leave out the cases a search found. */}
      {load.status === "ready" && !pinned && filtered.length > 0 && (
        <CaseTableLine shown={filtered} total={traces.length} query={deferredQuery.trim()} order={orders.some((entry) => entry.value === order) ? order : "log"} orders={orders} busy={busy}
          worth={foundWorth && foundWorth.cases ? `${namedWithUnit(amount!.label).name} ${namedWithUnit(amount!.label).say(amountTextOf(amount!.label)(foundWorth.total))} in all` : null}
          tables={function* () { return [yield* caseTableSlices(filtered.map((row) => row.trace), { activities: activityNames, clock, startSource, measure: working?.schedule.measure, endings: runningIds,
            hidden: new Set(tableChoice.hidden), steps: tableChoice.steps, spans: tableChoice.spans, amount: tableAmount, notes, notesBy, reviews })]; }}
          onShareOut={data.dataset ? () => setSharing(true) : undefined}
          picker={<CaseColumnsPicker small={small} headers={tableHeaders} activities={activityNames} choice={tableChoice} onChoose={chooseTable} working={!!working} />}
          file={`${fileBase ?? exportBaseName(data.dataset, logFiltered)} - cases${deferredQuery.trim() ? ` with ${fileSafe(deferredQuery.trim())}` : ""}`}
          lasting={lasting}
          onFilter={onFilterAttribute ? (keep) => {
            const own = searchFilterFor(keep);
            const ids = filtered.map((row) => row.trace.case_id), text = `cases found by “${deferredQuery.trim()}”`;
            if (own && onApplyFilters) onApplyFilters(own);
            else onFilterAttribute({ key: "", level: "case", keep, shown: traces, row: { label: text, value: "", picked: { ids, text }, cases: ids.length, events: 0, median: null, mean: null } });
            // The filter holds them now: the search would only repeat it (or, after Leave them out, find none).
            setQuery("");
            setLimit(PAGE_SIZE);
          } : undefined} />
      )}
      {noted.length > 0 && !pinned && (
        <p className="case-notes-line">{notesBy ? `There ${noted.length === 1 ? "is a note" : "are notes"}` : "You wrote a note"} on {noted.length === traces.length ? noted.length === 1 ? "this case" : `all ${numberFormat.format(noted.length)} cases shown` : `${numberFormat.format(noted.length)} of these ${numberFormat.format(traces.length)} cases`}.
          {onFilterAttribute && noted.length < traces.length && <button type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the cases with a note${notesBy ? "" : " of yours"}, on every view`}
            onClick={() => keepNoted(noted, `cases with ${notesBy ? "a" : "your"} note`)}>{noted.length === 1 ? "Keep only this one" : `Keep only these ${numberFormat.format(noted.length)}`}</button>}
          {/* Round LM-C372: and whose, where they are several people's. */}
          {onFilterAttribute && writers.map(({ by, ids }) => <button key={by ?? "\u0000"} type="button" className="btn-ghost" disabled={busy} title={`Filter the log to the cases with a note ${by === undefined ? "of yours" : by ? `by ${by}` : "whose writer gave no name"}, on every view`}
            onClick={() => keepNoted(ids, by === undefined ? "cases with your note" : by ? `cases with a note by ${by}` : "cases with a note by somebody else")}>{by === undefined ? "Yours" : by || "Somebody else’s"} ({numberFormat.format(ids.length)})</button>)}</p>
      )}
      {load.status === "ready" && !pinned && <CaseReviewLine log={shownLogName(data.dataset)} ids={shownIds} words={{ who: besideName(queryColumns, "for"), settled: besideName(queryColumns, "settled") }} onFind={search} />}
      {sharing && createPortal(<ShareOutDialog log={shownLogName(data.dataset)} traces={deferredQuery.trim() ? filtered.map((row) => row.trace) : traces} all={!deferredQuery.trim()} onDone={() => setSharing(false)} onCancel={() => setSharing(false)} />, document.body)}
      {pinned && !waiting && (
        <div className="case-pinned" role="status">
          <span>{pinnedRows?.length
            ? <>Case <strong>{pinned.id}</strong>, opened from {pinned.from}.</>
            : <>Case <strong>{pinned.id}</strong> is not among the {numberFormat.format(traces.length)} cases shown{part ? ": the filters leave it out" : ""}.</>}</span>
          <button type="button" className="btn-ghost" onClick={() => setPinned(null)}>Show all cases</button>
        </div>
      )}
      <ol className="case-list" style={{ "--case-id-width": `${nameWidth}ch` } as CSSProperties}>
        {/* With the keys the rows have afterwards, so that a case opened here stays open. */}
        {ahead ? ahead.rows.map(({ key, trace }) => (
          <CaseRow key={key} trace={trace} data={data} showResource={ahead.showResource} showLifecycle={ahead.showLifecycle} showAttributes={ahead.showAttributes} working={ahead.working}
            dateOnly={ahead.dateOnly} wholeMinutes={ahead.wholeMinutes} unnamed={zoneSaid(ahead.clock, true)} startSource={ahead.startSource} clock={ahead.clock} />
        )) : filtered.slice(0, limit).map(({ key, trace }) => (
          <CaseRow
            key={key}
            trace={trace}
            data={data}
            showResource={showResource}
            showLifecycle={showLifecycle}
            working={working}
            showAttributes={showAttributes}
            running={runningIds.get(trace.case_id)}
            dateOnly={dateOnly}
            wholeMinutes={wholeMinutes}
            unnamed={zoneSaid(clock, timeSpan !== null)}
            startSource={startSource}
            clock={clock}
            initiallyOpen={pinned !== null}
            among={among}
            worth={worths ? { value: Number.isNaN(worths.get(trace) ?? NaN) ? null : worths.get(trace)!, text: amountTextOf(amount!.label), label: `${amount!.label}${amountRead && `, ${amountRead}`}` } : undefined}
          />
        ))}
      </ol>
      {filtered.length > limit && (
        <button className="btn-ghost case-more" onClick={(event) => { toNewRows(event); setLimit(limit + 200); }}>
          Show more · {numberFormat.format(filtered.length - limit)} remaining
        </button>
      )}
      {filtered.length === 0 && !waiting && !pinned && !said.waiting && (
        <div className="case-empty">{reading || said.read ? "No case meets the search." : <>No case has “{deferredQuery.trim()}” in its ID, activities, resources or values.</>}{!said.read && said.tries.length > 0 && <> You can also say which cases you mean: {said.tries.map((words, at) => <Fragment key={words}>{at > 0 && " · "}<button type="button" className="link-button" onClick={() => search(words)}>{words}</button></Fragment>)}</>}</div>
      )}
    </section>
    </>
  );
}
