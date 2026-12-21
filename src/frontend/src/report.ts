// Round LM-C65: the main findings of a log as one document. The views each
// answer one question; whoever has to tell others what the log says copied
// figures, tables and a picture of the map out of six of them. The report
// gathers what those views show (the same functions compute it) as blocks
// that a page (report-html.ts) and a Word document (report-docx.ts) write.

import type { FarDates } from "./far-dates";
import type { DurationStandOut, StepStandOut, WaitStandOut } from "./attribute-breakdown";
import { waitWords } from "./attribute-breakdown";
import { cumulativeCoverage } from "./variant-insights";
import { clockDay, sentenceTime, type LogClock } from "./log-clock";
import type { CaseEndings } from "./open-cases";
import type { ResourceWork } from "./resource-work";
import type { StepDuration, StepWait } from "./step-durations";
import type { StepStay } from "./step-stays";
import type { DurationBucket, DurationSummary, WaitingStep } from "./timing-overview";
import type { MineraExport } from "./types";
import type { WorkOverTime } from "./work-over-time";
import type { ReportPicture } from "./report-pictures";

/** A run of text; `b` in bold. */
export type ReportText = string | { b: string };
export interface ReportColumn { header: string; right?: boolean; }

export type ReportBlock =
  | { kind: "text"; text: ReportText[]; small?: boolean }
  | { kind: "subheading"; text: string }
  | { kind: "list"; items: ReportText[][] }
  | { kind: "figures"; items: { value: string; label: string }[] }
  | { kind: "table"; columns: ReportColumn[]; rows: string[][] }
  | ({ kind: "picture" } & ReportPicture);

export type ReportSectionId = "summary" | "map" | "variants" | "durations" | "waits" | "work" | "differences" | "steps" | "resources";

export interface ReportSection { id: ReportSectionId; title: string; blocks: ReportBlock[]; }

export interface Report {
  title: string;
  /** Under the title: the log, its time frame, the filters. */
  about: ReportText[][];
  notes: string;
  sections: ReportSection[];
}

export const REPORT_SECTIONS: readonly { id: ReportSectionId; title: string }[] = [
  { id: "summary", title: "In short" },
  { id: "map", title: "Process map" },
  { id: "variants", title: "Most common paths" },
  { id: "durations", title: "How long cases take" },
  { id: "waits", title: "Where the time goes" },
  { id: "differences", title: "Longer and shorter cases" },
  { id: "work", title: "Work over time" },
  { id: "steps", title: "Steps" },
  { id: "resources", title: "Who does the work" },
];

/** What the views worked out; the parts a log has nothing for are null or empty. */
export interface ReportFindings {
  data: MineraExport;
  clock: LogClock;
  dateOnly: boolean;
  /** A duration as Timing says it (working hours when they are counted). */
  duration: (seconds: number) => string;
  /** "Mon-Fri 09:00-17:00" while durations count working hours only. */
  workingHours: string | null;
  /** The cases run from their first step's start (a start column), not from its end. */
  fromStarts: boolean;
  /** The first and last time (ms) of the cases shown. */
  span: readonly [number, number] | null;
  /** The filters in words, and the cases of the log as opened, when it is filtered. */
  filters: readonly string[];
  allCases: number | null;
  summary: DurationSummary | null;
  buckets: readonly DurationBucket[];
  /** Cases with a step more than once, and the step most of them repeat. */
  repeats: { cases: number; step: string; stepCases: number } | null;
  stepDurations: readonly StepDuration[];
  stays: readonly StepStay[] | null;
  waits: readonly (WaitingStep | StepWait)[];
  endings: CaseEndings | null;
  longer: readonly DurationStandOut[];
  byStep: readonly StepStandOut[];
  waitingLonger: readonly WaitStandOut[];
  /** Events dated years away from all the others (`span` is the others'). */
  far?: FarDates | null;
  work: WorkOverTime | null;
  resourceWork: ReadonlyMap<string, ResourceWork> | null;
  map: ReportPicture | null;
  /** "24 of 116 paths, the busiest": what the map leaves off. */
  mapNote: string | null;
  bucketsPicture: ReportPicture | null;
  workPictures: readonly { title: string; picture: ReportPicture }[];
  workNote: ReportText[] | null;
}

const ROWS = 10;
const count = (value: number) => value.toLocaleString("en-US");
const counted = (value: number, noun: string) => `${count(value)} ${noun}${value === 1 ? "" : "s"}`;
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A share as the views say it: "under 1%", "49%", "over 99%". */
export function shareText(part: number, whole: number): string {
  if (!(whole > 0) || part <= 0) return "0%";
  const percent = (100 * part) / whole;
  return percent < 1 ? "under 1%" : part < whole && percent >= 99.5 ? "over 99%" : `${Math.round(percent)}%`;
}

/** As a table's cell says it: "<1%". */
export const shareCell = (part: number, whole: number) => shareText(part, whole).replace("under ", "<").replace("over ", ">");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "from 2 October 2010 to 23 January 2012"; with the times of day where the log is a day or two long. */
export function spanWords(clock: LogClock, span: readonly [number, number], dateOnly: boolean): string {
  if (span[1] - span[0] < 2 * 86_400_000 && !dateOnly) return `from ${sentenceTime(clock, span[0])} to ${sentenceTime(clock, span[1])}`;
  const day = (at: number) => { const [year, month, date] = clockDay(clock, at).split("-").map(Number); return `${date} ${MONTHS[month - 1]} ${year}`; };
  return day(span[0]) === day(span[1]) ? `on ${day(span[0])}` : `from ${day(span[0])} to ${day(span[1])}`;
}

/** Round LM-C65: "1 January 1900 (10 events), 31 December 9999 (75)": the days the far dates carry. */
export function farDaysText(far: FarDates): string {
  const listed = far.days.map(({ time, events }, index) => {
    const date = new Date(time);
    return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${String(date.getUTCFullYear()).padStart(4, "0")}${far.events > 1 && far.days.length > 1 ? ` (${count(events)}${index === 0 ? ` event${events === 1 ? "" : "s"}` : ""})` : ""}`;
  });
  const more = far.events - far.days.reduce((sum, day) => sum + day.events, 0);
  return listed.join(", ") + (more > 0 ? ` and ${count(more)} on other days` : "");
}

/** "typically 38 seconds, on average 3.1 days": the average too where a few long ones make it another figure. */
const typical = (f: ReportFindings, times: { median: number; mean: number }) =>
  `typically ${f.duration(times.median)}${times.mean >= 3 * times.median && times.mean > 60 ? `, on average ${f.duration(times.mean)}` : ""}`;

/** Of the values that go with longer or shorter cases, the one that matters to most of the log's time. */
export function mainDifference(items: readonly DurationStandOut[]): DurationStandOut | undefined {
  const weight = (item: DurationStandOut) => item.cases * Math.abs(item.median - item.othersMedian);
  return items.reduce<DurationStandOut | undefined>((best, item) => best && weight(best) >= weight(item) ? best : item, undefined);
}

/** A path in words, the steps between left out where it is long, a step several times in a row said once. */
export function pathWords(names: readonly string[], most = 12): string {
  const runs: { name: string; times: number }[] = [];
  for (const name of names) {
    const last = runs[runs.length - 1];
    if (last?.name === name) last.times++; else runs.push({ name, times: 1 });
  }
  const words = runs.map((run) => run.times > 1 ? `${run.name} (${run.times}×)` : run.name);
  if (words.length <= most) return words.join(" → ");
  const head = Math.ceil((most - 1) / 2), tail = most - 1 - head;
  return [...words.slice(0, head), `… ${words.length - head - tail} more …`, ...words.slice(-tail)].join(" → ");
}

/** The variants needed to cover `share` of the cases. */
export function variantsCovering(data: MineraExport, share: number): number {
  const at = cumulativeCoverage(data.variants, data.trace_count).findIndex((value) => value >= share - 1e-9);
  return at < 0 ? data.variants.length : at + 1;
}

const longerWord = (median: number, others: number) => median > others ? "longer" : "shorter";

function summaryItems(f: ReportFindings): ReportText[][] {
  const { data, duration } = f, items: ReportText[][] = [];
  items.push([
    { b: `${counted(data.trace_count, "case")} with ${counted(data.event_count, "event")}` },
    f.span ? ` ${spanWords(f.clock, f.span, f.dateOnly)}` : "",
    `, going through ${counted(data.activities.length, "different step")}.`,
  ]);
  if (f.far) items.push([
    { b: `${counted(f.far.events, "event")} ${f.far.events === 1 ? "is" : "are"} dated far from all the others` }, `: ${farDaysText(f.far)}. ${f.far.cases.length === 1 ? "Its case reads" : `Their ${counted(f.far.cases.length, "case")} read`} much too long.`,
  ]);
  if (f.summary && f.summary.max > 0) items.push([
    "Half the cases finish within ", { b: duration(f.summary.median) }, `, nine in ten within ${duration(f.summary.p90)}; the longest took ${duration(f.summary.max)}.`,
  ]);
  const [top] = data.variants;
  if (top && data.variants.length > 1) {
    const names = top.activities.map((id) => data.activities[id]?.name ?? "?");
    const covering = variantsCovering(data, 0.8);
    items.push(top.count > 1 ? [
      { b: `${shareText(top.count, data.trace_count)} of the cases` }, ` take the most common path (${pathWords(names, 8)})`,
      `; ${count(covering)} of the ${count(data.variants.length)} different paths ${covering === 1 ? "covers" : "cover"} ${covering === data.variants.length ? "all cases" : "80%"}.`,
    ] : [{ b: "No two cases take the same path" }, ` (${count(data.variants.length)} different ones).`]);
  } else if (top) items.push([{ b: "Every case takes the same path" }, "."]);
  if (f.repeats && f.repeats.cases > 0) items.push([
    { b: shareText(f.repeats.cases, data.trace_count) }, ` of the cases do a step more than once, most often “${f.repeats.step}” (${counted(f.repeats.stepCases, "case")}).`,
  ]);
  const [wait] = f.waits;
  if (wait) items.push([
    "Cases spend most time between ", { b: `“${wait.from}” and “${wait.to}”` }, `: ${typical(f, wait)}, ${shareText(wait.share, 1)} of all the time ${f.stepDurations.length ? "spent waiting" : "between steps"}.`,
  ]);
  const [work] = f.stepDurations;
  if (work) items.push([{ b: `“${work.activity}”` }, ` takes the most work: ${typical(f, work)} each time, ${shareText(work.share, 1)} of all the time worked.`]);
  const value = mainDifference(f.longer);
  if (value) items.push([
    "Cases with ", { b: value.label }, ` take ${longerWord(value.median, value.othersMedian)}: typically ${duration(value.median)}, the others ${duration(value.othersMedian)}.`,
  ]);
  else if (f.byStep[0]) items.push([
    f.byStep[0].kind === "again" ? "Cases with " : "Cases going ", { b: f.byStep[0].label },
    ` take ${longerWord(f.byStep[0].median, f.byStep[0].othersMedian)}: typically ${duration(f.byStep[0].median)}, the others ${duration(f.byStep[0].othersMedian)}.`,
  ]);
  const running = f.endings?.open?.end?.ids.length ?? 0, stopped = f.endings?.stopped?.ids.length ?? 0;
  if (running) items.push([{ b: counted(running, "case") }, ` ${running === 1 ? "was" : "were"} probably still running when the log ends, so ${running === 1 ? "its duration reads" : "their durations read"} short.`]);
  if (stopped) items.push([{ b: `${counted(stopped, "case")} (${shareText(stopped, f.endings!.stopped!.total)})` }, ` stop${stopped === 1 ? "s" : ""} at a step most cases go on from, long before the log ends.`]);
  return items;
}

/** The sections a log has something to say in, in the order of REPORT_SECTIONS. */
export function reportSections(f: ReportFindings): ReportSection[] {
  const { data, duration } = f, sections: ReportSection[] = [];
  const add = (id: ReportSectionId, blocks: ReportBlock[]) => {
    if (blocks.length) sections.push({ id, title: REPORT_SECTIONS.find((section) => section.id === id)!.title, blocks });
  };
  const measured = f.workingHours ? ` Durations count working hours only (${f.workingHours}).` : "";
  const name = (id: number) => data.activities[id]?.name ?? "?";

  add("summary", [
    { kind: "figures", items: [
      { value: count(data.trace_count), label: "cases" }, { value: count(data.event_count), label: "events" },
      { value: count(data.activities.length), label: "different steps" }, { value: count(data.variants.length), label: "different paths" },
      ...(f.summary && f.summary.max > 0 ? [{ value: duration(f.summary.median), label: "typical case duration" }] : []),
    ] },
    { kind: "list", items: summaryItems(f) },
  ]);

  if (f.map) add("map", [
    { kind: "text", text: [`The steps and how often one directly follows another; thicker arrows are taken more often.${f.mapNote ? ` ${f.mapNote}` : ""}`], small: true },
    { kind: "picture", ...f.map },
  ]);

  // Where no two cases take the same path there is no common one (the summary says so).
  if (data.variants.some((variant) => variant.count > 1) || data.variants.length === 1) {
    const coverage = cumulativeCoverage(data.variants, data.trace_count), shown = data.variants.slice(0, ROWS);
    const timed = shown.some((variant) => variant.duration && variant.duration.count > 0) && !f.workingHours && !f.fromStarts;
    add("variants", [
      { kind: "table",
        columns: [{ header: "", right: true }, { header: "Path" }, { header: "Cases", right: true }, { header: "Share", right: true }, ...(timed ? [{ header: "Typical duration", right: true }] : [])],
        rows: shown.map((variant, index) => [String(index + 1), pathWords(variant.activities.map(name)), count(variant.count), shareCell(variant.count, data.trace_count),
          ...(timed ? [variant.duration && variant.duration.count > 0 ? duration(variant.duration.median) : "–"] : [])]) },
      ...(data.variants.length > ROWS ? [{ kind: "text" as const, small: true, text: [`The ${ROWS} most common of ${count(data.variants.length)} paths; together they cover ${shareText(coverage[ROWS - 1] ?? 0, 1)} of the cases.`] }] : []),
    ]);
  }

  if (f.summary && f.summary.max > 0) add("durations", [
    { kind: "text", text: [`From each case's ${f.fromStarts ? "first step's start to its last step's end" : "first to its last event"}.${measured}`], small: true },
    { kind: "figures", items: [
      { value: duration(f.summary.median), label: "half the cases finish within" }, { value: duration(f.summary.p90), label: "nine in ten finish within" },
      { value: duration(f.summary.mean), label: "average" }, { value: duration(f.summary.max), label: "longest case" },
    ] },
    ...(f.bucketsPicture ? [{ kind: "picture" as const, ...f.bucketsPicture }] : []),
  ]);

  const waits: ReportBlock[] = [];
  if (f.stepDurations.length) waits.push(
    { kind: "subheading", text: "How long each step takes" },
    { kind: "table", columns: [{ header: "Step" }, { header: "Times", right: true }, { header: "Typical", right: true }, { header: "Average", right: true }, { header: "Share of all work", right: true }],
      rows: f.stepDurations.slice(0, ROWS).map((step) => [step.activity, count(step.count), duration(step.median), duration(step.mean), shareCell(step.share, 1)]) });
  else if (f.stays?.length) waits.push(
    { kind: "subheading", text: "How long cases stay at each step" },
    { kind: "text", small: true, text: ["From reaching a step to the case's next step, the longest in all first."] },
    { kind: "table", columns: [{ header: "Step" }, { header: "Times", right: true }, { header: "Typical", right: true }, { header: "Average", right: true }, { header: "Share of the time", right: true }],
      rows: f.stays.slice(0, ROWS).map((stay) => [stay.activity, count(stay.count), duration(stay.median), duration(stay.mean), shareCell(stay.share, 1)]) });
  if (f.waits.length) waits.push(
    { kind: "subheading", text: "Where cases wait longest" },
    { kind: "table", columns: [{ header: "From" }, { header: "To" }, { header: "Times", right: true }, { header: "Typical wait", right: true }, { header: "Average wait", right: true }, { header: "Share of all waiting", right: true }],
      rows: f.waits.slice(0, ROWS).map((wait) => [wait.from, wait.to, count(wait.count), duration(wait.median), duration(wait.mean), shareCell(wait.share, 1)]) });
  if (waits.length && measured) waits.unshift({ kind: "text", small: true, text: [measured.trim()] });
  add("waits", waits);

  const compared = (label: string, median: number, cases: string, others: string, otherCount: number): ReportText[] =>
    [{ b: label }, `: typically ${duration(median)} (${cases}), the others ${others} (${count(otherCount)}).`];
  const differences: ReportBlock[] = [];
  const cases = [
    ...f.longer.map((item) => compared(item.label, item.median, counted(item.cases, "case"), duration(item.othersMedian), item.others)),
    ...f.byStep.map((item) => compared(upper(item.label), item.median, counted(item.cases, "case"), duration(item.othersMedian), item.others)),
  ];
  if (cases.length) differences.push({ kind: "text", text: ["Cases take notably longer or shorter with:"] }, { kind: "list", items: cases });
  if (f.waitingLonger.length) differences.push({ kind: "text", text: ["Cases wait notably longer or shorter with:"] }, { kind: "list", items: f.waitingLonger.map((item) => [
    { b: item.label }, `, ${waitWords(item, data.activities.map((activity) => activity.name))}: typically ${duration(item.median)} (${counted(item.cases, "case")}), the others ${duration(item.othersMedian)} (${count(item.others)}).`,
  ]) });
  if (differences.length) differences.push({ kind: "text", small: true, text: ["Differences go together with these values; they need not be caused by them."] });
  add("differences", differences);

  if (f.workPictures.length) add("work", [
    ...(f.workNote ? [{ kind: "text" as const, text: f.workNote }] : []),
    ...f.workPictures.flatMap(({ title, picture }): ReportBlock[] => [{ kind: "subheading", text: title }, { kind: "picture", ...picture }]),
  ]);

  const activities = data.activities.map((activity, id) => ({ ...activity, id })).sort((a, b) => b.count - a.count || a.id - b.id);
  const steps = activities.slice(0, 2 * ROWS), rework = steps.some((step) => step.rework_cases !== undefined);
  add("steps", steps.length ? [
    { kind: "table",
      columns: [{ header: "Step" }, { header: "Events", right: true }, { header: "Share", right: true }, { header: "Cases start with it", right: true }, { header: "Cases end with it", right: true }, ...(rework ? [{ header: "Cases repeating it", right: true }] : [])],
      rows: steps.map((step) => [step.name, count(step.count), shareCell(step.count, data.event_count), count(step.start_count), count(step.end_count), ...(rework ? [count(step.rework_cases ?? 0)] : [])]) },
    ...(activities.length > steps.length ? [{ kind: "text" as const, small: true, text: [`The ${steps.length} most frequent of ${count(activities.length)} steps.`] }] : []),
  ] : []);

  const people = [...(data.resources?.resources ?? [])].sort((a, b) => b.event_count - a.event_count);
  if (people.length) {
    const total = people.reduce((sum, person) => sum + person.event_count, 0), work = f.resourceWork, shown = people.slice(0, ROWS);
    add("resources", [
      { kind: "table",
        columns: [{ header: "Resource" }, { header: "Events", right: true }, { header: "Share", right: true }, ...(work ? [{ header: "Cases", right: true }, { header: "Main steps" }] : [])],
        rows: shown.map((person) => {
          const own = work?.get(person.name);
          return [person.name, count(person.event_count), shareCell(person.event_count, total),
            ...(work ? [own ? count(own.cases) : "–", own?.steps.map((step) => step.name).join(", ") ?? ""] : [])];
        }) },
      ...(people.length > shown.length ? [{ kind: "text" as const, small: true, text: [`The ${shown.length} busiest of ${count(people.length)}; together they did ${shareText(shown.reduce((sum, person) => sum + person.event_count, 0), total)} of the events.`] }] : []),
    ]);
  }
  return sections.sort((a, b) => order(a.id) - order(b.id));
}

const order = (id: ReportSectionId) => REPORT_SECTIONS.findIndex((section) => section.id === id);

/** The lines under the title: the log's name, its time frame, and the filters it is seen through. */
export function reportAbout(f: ReportFindings, dataset: string, written: Date): ReportText[][] {
  const about: ReportText[][] = [[
    { b: dataset }, f.span ? ` · ${spanWords(f.clock, f.span, f.dateOnly).replace(/^(?:from|on) /, "")}` : "",
    ` · written on ${written.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`,
  ]];
  if (f.filters.length) about.push([
    `A part of the log: ${count(f.data.trace_count)}${f.allCases !== null ? ` of ${count(f.allCases)}` : ""} cases, ${f.filters.join("; ")}.`,
  ]);
  return about;
}

/** Cases that do a step more than once, and the step most of them repeat; null when `paths` is empty. */
export function repeatedSteps(paths: Iterable<{ steps: readonly number[]; cases: number }>, activities: readonly string[]): { cases: number; step: string; stepCases: number } | null {
  const repeating = new Map<number, number>();
  let cases = 0;
  for (const path of paths) {
    const seen = new Set<number>(), again = new Set<number>();
    for (const step of path.steps) { if (seen.has(step)) again.add(step); else seen.add(step); }
    if (again.size) cases += path.cases;
    for (const step of again) repeating.set(step, (repeating.get(step) ?? 0) + path.cases);
  }
  let top: [number, number] | null = null;
  for (const entry of repeating) if (!top || entry[1] > top[1]) top = entry;
  return top ? { cases, step: activities[top[0]] ?? "?", stepCases: top[1] } : null;
}

/** What the map leaves off (its sliders below 100%), in words; null when it shows everything. */
export function reportMapNote(paths: { shown: ReadonlySet<string>; total: number } | null, steps: { shown: number; total: number } | null): string | null {
  const parts = [
    ...(steps && steps.shown < steps.total ? [`${count(steps.shown)} of ${count(steps.total)} steps`] : []),
    ...(paths && paths.shown.size < paths.total ? [`${count(paths.shown.size)} of ${count(paths.total)} paths`] : []),
  ];
  return parts.length ? `Shown: the ${parts.join(" and ")} taken most.` : null;
}

/** The text before a list, a table or a picture stays on its page. */
export const leadsOn = (blocks: readonly ReportBlock[], index: number): boolean => blocks[index].kind === "text" && blocks[index + 1] !== undefined && blocks[index + 1].kind !== "text";
