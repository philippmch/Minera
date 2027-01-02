// Round LM-C293: and the last page of every other workbook the app writes (tableCoverSlices).
// Round LM-C292: the first page of the workbook behind the report. Who writes it knows which log it is of and what was
// filtered; whoever it is sent to saw a sheet "Activities" and up to forty others, named in a word or two, and nothing else.

import { shownLogName } from "./opened-log-file";
import { reportAbout, type Report, type ReportBlock, type ReportText } from "./report";
import { logSaidSlices, workingHoursWords } from "./report-findings";
import { noteParagraphs } from "./report-html";
import type { SheetTable, WorkbookCover } from "./sheet-export";
import type { Slices } from "./slices";
import type { MineraExport, Trace } from "./types";
import { withUnits } from "./unit-words";
import type { WorkingNow } from "./working-hours";

/** What each sheet of the report's workbook holds, by its name (those of one's own tables say it in theirs). */
export const SHEET_WORDS: Readonly<Record<string, string>> = {
  "Against the model": "How many cases do what the model says, and what the others do instead, step by step",
  "Cases that differ": "Every case that does something else than the model says, and what that is",
  Groups: "The groups of similar cases: how many cases each has, how long they typically take and what sets it apart",
  "Cases by group": "Every case and the group of similar cases it is in",
  "Unusual times": "Between which steps cases take far longer or shorter than the average, and the case furthest off",
  "Cases with unusual times": "Every case that takes far longer or shorter between two steps, with its time and the average",
  Activities: "Every step: how often it is done, in how many cases it comes first or last, and in how many it is done again",
  "How steps come out": "How often each step came to a good or a bad result, and how many cases had a good one at the first go",
  Paths: "Every arrow of the process map: which step directly follows which, how often, and how long the wait between them is",
  Variants: "Every way through the process, the most common first, with its cases and how long they take",
  Cases: "Every case: when it began and ended, how long it took, how it ends and what the log's columns say of it",
  "Unfinished cases": "At which step the cases stand that are not over, and for how long",
  "Unfinished by whose turn": "Who usually goes on with the cases that are not over, and with what",
  "Unfinished one by one": "Every case that is not over: where it stands, since when, and what usually comes next",
  Phases: "How long the cases are in each phase of the process, and how many come back to it",
  "Phases by case": "How long each case is in each phase",
  "Slowest cases compared": "What made the slowest cases of each group slow, and for which share of them",
  "Slowest cases": "The slowest of the cases that are over (a tenth of them at most), what made each slow, and its longest wait beyond the usual time",
  "What they share": "Which values, amounts or people stand behind many of the cases on each list, and how rarely the other newer cases have them",
  "Rules and targets not kept": "Every newer case that breaks a rule or misses a target set on the open log and did not before, and by how much",
  "New about them": "Every newer case that does something no case of the open log does, and what that is",
  "Long at a step": "Every newer case that has been at a step for longer than 95% of the open log's cases ever were before they went on",
  "What changed": "What is different since some time in the log: from when on, and in how many cases before and since",
  "Changes by period": "The figures behind “What changed”, by when the cases started",
  Steps: "How long each step itself takes, from its start to its end",
  "Time at each step": "How long cases stay at a step until the next one",
  Waits: "Where the time goes: how long cases wait between two steps, the most time in all first",
  "Set times between steps": "Steps that come so many days after another one at the earliest, and the cases that waited for nothing else",
  "Steps side by side": "Steps that go on at the same time: how far apart they are done",
  Rules: "The rules cases should keep, with how many keep and how many break each",
  "Cases that break a rule": "Every case that breaks a rule, with what happened and when",
  "A few make much of it": "Which few of many customers, products or the like make much of what some cases come to, or of the longest waits",
  "What cases come to": "Which cases go through a step far more or less often than the others",
  "What came of the cases": "Which cases more or less often have a result that a column names",
  "Gaps, pairs and repeats": "Which cases stand out by a missing value, by two values together, or by a step done again",
  "What steps on the way lead to": "What comes of the cases that a step was done in, beside those without it",
  "What skipped steps lead to": "What comes of the cases that leave a step out, beside those that do it",
  "What long waits lead to": "What comes of the cases that wait longer than some time for a step, beside the others",
  "Steps that stood still": "Times in which nobody did a step while cases waited for it",
  "New steps": "Steps that are done only from some time in the log on",
  "Ever more waiting": "Steps for which more cases come than get done",
  "Planned and real times": "How much earlier or later than planned steps are done",
  "Many waiting at once": "Steps that cases wait longer for when many wait at once",
  "Hours and weekdays": "At which hours or on which days cases wait longer or turn out otherwise",
  "Longer or shorter cases": "Which cases take notably longer or less time than the others",
  "Longer or shorter by step": "Which cases take notably longer or less time, by what a column says at one of their steps",
  "Longer or shorter waits": "Which cases wait notably longer or less time before or after a step",
  "Longer or shorter steps": "With which values a step itself takes notably longer or less time",
  "Numbers by value": "Which cases have notably higher or lower amounts than the others",
  "How far the cases get": "How many cases get to each step, and how many go no further",
  Comparison: "The two groups of cases side by side: how many there are and how long they take",
  "How far they get": "How many cases of each group get to each step, and how many go no further",
  "Where the time goes": "How long the cases of each group wait between two steps",
  "Time by group": "How long the cases of each group wait between two steps",
  Numbers: "Amounts and other numbers of the two groups",
  "Kinds of cases": "Which values the cases of each group have in the log's columns",
  "Who does the steps": "Who does each step in the one group and in the other",
  "Rules compared": "How many cases of each group break each rule",
  "How they end": "With which step the cases of each group end",
  "Steps taken": "How many cases of each group go through each step",
  "What comes next": "Where the cases of each group go on to from each step",
  "Common paths": "The most common ways through the process in each group",
  "Side by side": "Every group with its cases, how long they take and what sets it apart",
  "Steps by group": "How many cases of each group go through a step, or repeat it, where the groups differ most",
  "Ends by group": "With which step the cases of each group end",
  "Rules by group": "How many cases of each group break each rule",
  "Ends by start": "How the cases end, by when they started",
  "Which cases end how": "Which values go with which end",
  "Only together": "Two values that lead to an end only where they come together",
  "Since the earlier export": "What became of the cases since the export before this one",
  "Cases since then": "Every case with what became of it since the export before this one",
  Resources: "Who does the work: how much of it, in how many cases, and which steps",
  Handovers: "Who hands work on to whom, and how often",
  "Weeks without entries": "Who booked nothing in which weeks",
  "When in the week": "How often cases start and each step is done, at each hour of each weekday",
  "Rounds once": "The ways through the process if steps done over and over count once",
  "What a step waits for last": "Steps that wait for several others which go on side by side: how often each of these is the last, and how much sooner cases would go on without that",
  "Waits in the model": "How long the cases wait before each step of the model as it was drawn",
  "Times in the model": "The times the model as it was drawn gives, and how many cases do not keep to each",
  "Two versions": "What the model as it was drawn and the version checked before it do not have alike, and how the cases keep to each",
  "Cases by version": "Which of the two versions of the model each case takes the steps of",
  "Not in time": "Each case that does not keep to a time of the model, and how long it took",
  "The model's choices": "How many cases go each way at the model's choices, and whether it is the way the model says",
  "Another way": "Every case that goes another way at a choice than the model says",
  "Who works in the lanes": "Who does the steps of each lane of the model, and how often",
  "Across lanes": "Every case with a step done in another lane than drawn, or with one person at work in two",
  "People and systems": "Which steps people do and which a system does",
};

/** What a table's name says it holds; one's own tables, those of booked hours and any other by their headings. */
export function sheetWords({ name, columns }: Pick<SheetTable, "name" | "columns">): string {
  const known = Object.hasOwn(SHEET_WORDS, name) ? SHEET_WORDS[name] : /^Work per /.test(name) ? `How many events there were and how many cases were in progress in each ${name.slice("Work per ".length)}` : null;
  if (known) return known;
  const heads = columns.map(({ header }) => header).filter(Boolean);
  return heads.length > 6 ? `${heads.slice(0, 5).join(", ")} and ${heads.length - 5} more` : heads.join(", ");
}

const plain = (text: readonly ReportText[]): string => withUnits(text.map((part) => typeof part === "string" ? part : part.b).join(""));

/** The first page of the report's figures: what the report says of itself, what was noted, and "In short"; `workingHours` as the report names them. */
export function figuresCover(report: Report, tables: readonly SheetTable[], workingHours: string | null): WorkbookCover {
  const [log, ...shown] = report.about.map(plain), blocks: readonly ReportBlock[] = report.sections.find(({ id }) => id === "summary")?.blocks ?? [];
  const short = blocks.flatMap((block) => block.kind === "list" ? block.items.map(plain) : []);
  return { title: report.title, rows: [{ head: "Log", lines: [log, ...shown] }, { head: "Notes", lines: noteParagraphs(report.notes) }, { head: "In short", lines: short }, { head: "How to read it", lines: readLines(tables, workingHours) }] };
}

/** How the figures of these tables are to be read; `workingHours`: the hours that count, in words. */
function readLines(tables: readonly SheetTable[], workingHours: string | null): string[] {
  const headed = (words: RegExp) => tables.some(({ name, columns, lines, rows }) => words.test(name) || columns.some(({ header }) => words.test(header)) || (lines && [...rows].some(([head]) => typeof head === "string" && words.test(head))));
  const days = headed(/\(days|^Days /), only = workingHours && headed(/working hours/i) ? ` Where a heading says “working hours” only those count (${workingHours}); otherwise 24 hours are a day.` : "";
  return [
    ...(days ? [`Durations are in days of 24 hours${headed(/\(hours|^Hours /) ? ", and in hours where a heading says so" : ""}.${only}`] : headed(/hours/) ? [only ? `Durations are in hours.${only}` : "Durations are in hours: 24 are a day, 168 a week."] : []),
    ...(headed(/^(?:Median|Typical)/) ? ["Median and typical both mean the one in the middle: half are below it, half above."] : []),
    ...(headed(/^Beyond chance$/) ? ["“Beyond chance” is yes where a difference is larger than luck alone would make it."] : []),
  ];
}

/** The log a table is of, and the filters it is seen through, as the app shows them. */
export interface LogShown { data: MineraExport; filters: readonly string[]; /** Its cases without the filters, where those leave some out. */ allCases: number | null; /** Round TG: the filters pick cases by how long they take (filter-parts.ts). */ byTime?: boolean; }

/**
 * Round LM-C293: what a workbook of the variants, of Timing or of a comparison says of itself. They were a table alone:
 * who got "approvals (filtered) - variants.xlsx" could not know what was filtered, nor that 168 hours are a week.
 * It comes last, so that the file opens on its table, for a person as for a program that reads the first sheet;
 * a comparison's sheets make sense with it alone, there it comes first.
 */
export function* tableCoverSlices(tables: readonly SheetTable[], title: string, { data, filters, allCases }: LogShown, traces: readonly Trace[], working: WorkingNow, shows: string | null = null): Slices<WorkbookCover> {
  const said = yield* logSaidSlices({ data, traces, filters, allCases });
  const lines = reportAbout(said, shownLogName(data.dataset), new Date()).map(plain);
  return { title, last: tables.length <= FEW_SHEETS, rows: [{ head: "Log", lines }, { head: "Shows", lines: shows ? [shows] : [] }, { head: "How to read it", lines: readLines(tables, workingHoursWords(working)) }] };
}
/** Sheets a workbook has before what it is comes first. */
const FEW_SHEETS = 3;
