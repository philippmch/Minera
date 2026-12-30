// Round LM-C220: cases that hold several things, each with a way of its own.
//
// A laboratory's order has one to four tests, a purchase order its items, a claim its damages, and the log names the order as
// the case. The parts go side by side: "Analysis started" three times, then "Result available" three times, so 104 paths were
// told of a process that has two, and the wait for a result was measured from whichever other test was started last (15
// minutes for the slow analyzer that needs 33). Where a column names the part ("Test", "Item"), each part can be read as a
// case. What is done for all of them ("Order placed", with no test) belongs to each, and stands in each.
import { csvHeaderNames, csvRecords } from "./app-logic";
import type { JoinedFileChoice } from "./csv-activity-join";
import { csvCell } from "./csv-cells";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";
import { keepStepsTogether } from "./csv-step-marks";
import { eventsOf } from "./lean-cases";
import { sharedSlices, spreadBy, spreadCases, type Slices } from "./slices";
import type { Trace } from "./types";
import { element, EVENT, valueOf, withValue } from "./xes-text";
import { traceJob, tracesRewritten } from "./xes-traces";

export interface CaseParts { /** The column that names the part. */ column: string; /** Of the cases looked at, the share with several parts, and how many parts a case has on average. */ several: number; average: number; example: { id: string; parts: readonly string[] }; }

/** Cases looked at, evenly over the log, and the fewest with several parts for them to be told of. */
const LOOKED = 2000, FEWEST = 10, MOST_READ = 200_000;
/** Share of the cases that have several parts; of the steps done again that are of another part; and of the cases with several whose parts go side by side. */
const SEVERAL = 0.15, OF_ANOTHER = 0.85, SIDE_BY_SIDE = 0.5;
/** Different steps a part has on average, and the share of the steps done again that may be of one moment: the items of a booking are its lines. */
const OWN_WAY = 1.8, AT_ONCE = 0.5;
/** Parts of a case at most: with more of them the column names something else. */
const MOST_PARTS = 50;
/** Round LM-C225: what a laboratory measured ("4.1", "0,87") names no part, though each of a case's tests has another. */
const MEASURED = /^[-+<>]?\d+[.,]\d+$/;

/** "file" or "sheet" for the column Minera made of the names of files or sheets opened together (combined-log.ts, xlsx-table.ts). */
export const partFrom = (column: string): string | undefined => /^(File|Sheet)(?: name)?$/.exec(column)?.[1].toLowerCase();

/** Round LM-C221: whether the parts are numbered within their case ("00010", "00020"; 1, 2, 3), and not named by what they are ("Troponin", a material's number). */
export const countsParts = ({ example: { parts } }: CaseParts): boolean => {
  const numbers = parts.map((part) => /^\d{1,6}$/.test(part) ? Number(part) : NaN).sort((a, b) => a - b), [first] = numbers;
  return first > 0 && first <= 100 && numbers.every((number) => number % first === 0 && number <= first * MOST_PARTS);
};

/** Whether a table read this way is asked about its parts: not one split at pauses, nor, round LM-C304, one of dates across whose case was read with a second column already. */
export const mayHoldParts = (choice: Partial<Pick<JoinedFileChoice, "visits" | "steps" | "caseWith">> | undefined): boolean => !choice?.visits && !(choice?.steps && choice.caseWith?.length);

const partsOf = sharedSlices<CaseParts | null>();
export const casePartSlices = (traces: readonly Trace[]): Slices<CaseParts | null> => partsOf(traces, [], () => findParts(traces));

interface Tally { several: number; parts: number; again: number; another: number; atOnce: number; ways: number; beside: number; anew: number; measured: number; example: CaseParts["example"] | null; }

function* findParts(traces: readonly Trace[]): Slices<CaseParts | null> {
  const perCase = eventsOf(traces) / Math.max(1, traces.length), spread = { cases: LOOKED, events: MOST_READ }, looked = Math.ceil(traces.length / spreadBy(traces.length, perCase, spread)), found = new Map<string, Tally>();
  if (looked < FEWEST) return null;
  yield* spreadCases(traces.length, perCase, spread, (index) => {
    const trace = traces[index];
    const events = trace.events.filter(({ lifecycle }) => !lifecycle || lifecycle.toLowerCase() !== "start");
    if (events.length < 4) return;
    const seen = new Map<number, number>();
    for (const { activity } of events) seen.set(activity, (seen.get(activity) ?? 0) + 1);
    // Two steps at least come again: a part has a way of its own.
    if ([...seen.values()].filter((times) => times > 1).length < 2) return;
    const columns = new Set(events.flatMap(({ attributes }) => Object.keys(attributes ?? {})));
    for (const column of columns) {
      const parts = new Map<string, { steps: Map<number, number>; first: number; last: number }>(), whose = new Map<number, string>(), when = new Map<number, string>();
      let again = 0, another = 0, atOnce = 0;
      for (const [at, { activity, attributes, timestamp }] of events.entries()) {
        const value = attributes?.[column]?.trim();
        if (!value) continue;
        const part = parts.get(value) ?? { steps: new Map<number, number>(), first: at, last: at }, before = part.steps.get(activity) ?? 0;
        if (whose.has(activity)) { again++; if (!before) another++; if (when.get(activity) === timestamp) atOnce++; }
        whose.set(activity, value); when.set(activity, timestamp);
        part.steps.set(activity, before + 1); part.last = at;
        parts.set(value, part);
        if (parts.size > MOST_PARTS) break;
      }
      if (parts.size < 2 || parts.size > MOST_PARTS) continue;
      const tally = found.get(column) ?? { several: 0, parts: 0, again: 0, another: 0, atOnce: 0, ways: 0, beside: 0, anew: 0, measured: 0, example: null };
      tally.several++; tally.parts += parts.size; tally.again += again; tally.another += another; tally.atOnce += atOnce;
      const all = [...parts.values()];
      if ([...parts.keys()].some((part) => MEASURED.test(part))) tally.measured++;
      tally.ways += all.reduce((sum, { steps }) => sum + steps.size, 0);
      if (all.some((part, one) => all.some((other, place) => place !== one && other.first > part.first && other.first < part.last))) tally.beside++;
      // Round LM-C221: Turin's job 1 came a month after Lyon's: one after the other, and yet two, as each begins as jobs do.
      else if (partFrom(column) && all.every(({ first }) => events[first].activity === events[0].activity)) tally.anew++;
      if (parts.size > 1 && (!tally.example || parts.size === 2 && tally.example.parts.length > 2)) tally.example = { id: trace.case_id, parts: [...parts.keys()] };
      found.set(column, tally);
    }
  });
  const fit = [...found].filter(([, { several, parts, again, another, atOnce, ways, beside, anew, measured }]) => measured < 0.2 * several && several >= Math.max(FEWEST, SEVERAL * looked) && another >= OF_ANOTHER * again && again >= several && atOnce <= AT_ONCE * again && ways >= OWN_WAY * parts && beside + anew >= SIDE_BY_SIDE * several);
  // Of an item's number and its material the one that tells the parts apart in more cases, and more of them.
  const [best] = fit.sort(([, a], [, b]) => b.parts - a.parts || b.another / b.again - a.another / a.again);
  if (!best) return null;
  const [column, { several, parts, example }] = best;
  return { column, several: several / looked, average: parts / several, example: example! };
}

/** "L2609000 · Troponin". */
const partName = (id: string, part: string) => `${id} · ${part}`;

const keptWhole = (file: File, apart: File, column: string, cases: number, parts: number) => keepStepsTogether(file, { apart, back: "Keep the cases of the file",
  text: partFrom(column) ? `The cases of each ${partFrom(column)} are kept apart: ${parts.toLocaleString("en-US")} cases from ${cases.toLocaleString("en-US")} with rows in several.` : `Each “${column}” is read as a case of its own: ${parts.toLocaleString("en-US")} cases from ${cases.toLocaleString("en-US")} with several. Steps without a “${column}” belong to all of them and stand in each.` });

/** The table with a case for each part: a row without a part stands in each part of its case. */
export async function fileWithPartsApart(file: File, delimiter: string, id: string, column: string, apart: File): Promise<File> {
  const parts = new Map<string, Set<string>>(), places = (header: string) => { const names = csvHeaderNames(header, delimiter); return [names.indexOf(id), names.indexOf(column)] as const; };
  await forEachPieceOf(file, (text) => {
    const [header, ...rows] = csvRecords(text, false, Number.POSITIVE_INFINITY), [of, at] = places(header);
    if (of < 0 || at < 0) return false;
    for (const record of rows) {
      const cells = csvHeaderNames(record, delimiter), whose = (cells[of] ?? "").trim(), part = (cells[at] ?? "").trim();
      if (whose && part) (parts.get(whose) ?? parts.set(whose, new Set()).get(whose)!).add(part);
    }
    return true;
  });
  const several = [...parts.values()].filter((own) => own.size > 1);
  if (!several.length) return file;
  const written = await fileRewrittenInPieces(file, (text) => {
    const [header, ...rows] = csvRecords(text, false, Number.POSITIVE_INFINITY), [of, at] = places(header);
    return `${header}\n${rows.map((record) => {
      const cells = csvHeaderNames(record, delimiter), whose = (cells[of] ?? "").trim(), own = parts.get(whose);
      if (!own || own.size < 2) return `${record}\n`;
      const part = (cells[at] ?? "").trim(), line = (name: string) => `${cells.map((cell, index) => csvCell(index === of ? partName(whose, name) : cell, delimiter)).join(delimiter)}\n`;
      return part ? line(part) : [...own].map(line).join("");
    }).join("")}`;
  });
  keptWhole(written, apart, column, several.length, several.reduce((sum, own) => sum + own.size, 0));
  return written;
}

const NAME = element("concept:name");
/** The XES log with a trace for each part, the trace's own attributes on each of them. */
export async function xesWithPartsApart(file: File, column: string, apart: File): Promise<File> {
  const { log, told } = await tracesRewritten(file, casePartsJob, column);
  keptWhole(log, apart, column, told.reduce((sum, { cases }) => sum + cases, 0), told.reduce((sum, { parts }) => sum + parts, 0));
  return log;
}
const casePartsJob = traceJob("case parts", (column: string) => { const key = element(column); return () => {
  let cases = 0, parts = 0;
  return { told: () => ({ cases, parts }), rewrite: (trace) => {
    const found = [...trace.matchAll(EVENT)];
    if (found.length < 2) return trace;
    const events = found.map(([text]) => ({ text, part: valueOf(text, key).trim() })), own = [...new Set(events.map(({ part }) => part).filter(Boolean))], end = found[found.length - 1];
    const head = trace.slice(0, found[0].index), tail = trace.slice(end.index + end[0].length);
    if (own.length < 2 || !NAME.test(head)) return trace;
    cases++; parts += own.length;
    const of = valueOf(head, NAME);
    return own.map((name) => withValue(head, NAME, partName(of, name)) + events.filter(({ part }) => !part || part === name).map(({ text }) => text).join("\n") + tail).join("\n");
  } };
}; });
