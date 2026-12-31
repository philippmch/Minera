// Round LM-C335: how long a task lies before somebody begins it, where several are handed out at one time.
//
//   Contract, Task,            Assigned On, Opened On, Completed On
//   CTR-4100, Finance Review,  4 Aug 09:40, 4 Aug 15:10, 4 Aug 16:02
//   CTR-4100, Security Review, 4 Aug 09:40, 5 Aug 10:00, 5 Aug 11:20
//   CTR-4100, Legal Review,    4 Aug 09:40, 8 Aug 14:30, 8 Aug 16:40
//
// A wait is counted from the end of the step before. Where three reviews are asked for at once the legal one "waited" for the security review, though it had
// lain there as long as the others, and which team leaves its tasks lying was told as the time between two steps that have nothing to do with each other,
// split over whichever of them happened to end last. The table says when each task came in: from there to its start is how long it lay.
import type { SpanMeasure } from "./attribute-breakdown";
import type { ComparisonText } from "./compare";
import { cameInNamed } from "./csv-queued-for";
import { plannedColumnName } from "./csv-column-guess";
import type { FlatCases } from "./flat-cases";
import type { SheetTable } from "./sheet-export";
import { stepDurationStandOutSlices, stepsTooWords, type StepDurationStandOut } from "./path-reasons";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { ascending } from "./sorted";
import { casesOfTable } from "./step-columns";
import { findStartSource } from "./step-durations";
import { stepDateSlices } from "./step-plans";

export interface LyingStep { step: number; times: number; /** Seconds from when it came in to its start: of half the times at most, on average, and of nine in ten. */ median: number; mean: number; p90: number; /** Its part of all the time tasks lie. */ share: number; }
export interface LeftLying {
  /** The column of when a task came in. */
  label: string;
  /** Those all tasks together lie at longest first. */
  steps: LyingStep[];
  /** The one of them that lies far longer than the others, and how long those do, typically. */
  odd: { step: number; median: number; others: number } | null;
  /** Round LM-C336: with whom, or with which value, they lie far longer than the same tasks do otherwise. */
  whose: StepDurationStandOut | null;
}

/** When a task was given to somebody ("Assigned On", "Zugewiesen am"); that it came in says csv-queued-for.ts. */
const HANDED_OUT = /(?<!\p{L})(?:assigned|allocated|dispatched|handed out|delegated|distributed|routed|zugewiesen|zugeteilt|asignad[oa]|atribuid[oa]|attribuee?|affectee?|assegnat[oa]|toegewezen|tilldelad|tildelt|przydzielon[oaey])(?!\p{L})/u;
/** "to" or "by" is somebody, "group" something. */
const NOT_WHEN = /(?<!\p{L})(?:to|by|an|von|par|por|da|door|aan|group|team|user|name)$/u;
const plain = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_\s-]+/gu, " ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
export const handedOutNamed = (name: string): boolean => !plannedColumnName(name) && (cameInNamed(name) || HANDED_OUT.test(plain(name)) && !NOT_WHEN.test(plain(name)));

/** The part of a column's times that must lie before the start of their step, and of the steps with a start that must have one. */
const IN_ORDER = 0.95, FILLED = 0.8;
/** Times a step must have, and the part of them it must have come in well before the step ahead of it ended, for its wait to be told wrongly by that. */
const FEWEST = 20, HIDDEN = 0.3;
/** Ten seconds, and how many times as long as the others a step must lie, and for how long (seconds), to be told of. */
const A_WAIT = 10_000, LONGER = 1.5, WORTH_TELLING = 60;

const shared = sharedSlices<LeftLying | null>();
/** How long tasks lie before they are begun, where they came in while others of their case were still going on; null where the waits between the steps say it. */
export const leftLyingSlices = (table: Pick<FlatCases, "names" | "steps" | "offsets" | "ends" | "starts" | "dates">, measure: SpanMeasure): Slices<LeftLying | null> => shared(table, [measure], () => findLying(table, measure));

function* findLying(table: Pick<FlatCases, "names" | "steps" | "offsets" | "ends" | "starts" | "dates">, measure: SpanMeasure): Slices<LeftLying | null> {
  const { names, steps, offsets, ends, starts } = table;
  if (!starts) return null;
  for (const { label, at, days } of yield* stepDateSlices(table, handedOutNamed)) {
    if (days) continue;
    const lain = names.map((): number[] => []), beside = new Uint32Array(names.length);
    let begun = 0, known = 0, ordered = 0;
    yield* inChunks(offsets.length - 1, (from, to) => { for (let index = from; index < to; index++) {
      let over = -Infinity;
      for (let place = offsets[index]; place < offsets[index + 1]; place++) {
        const start = starts[place], came = at[place], before = over;
        if (ends[place] > over) over = ends[place];
        if (Number.isNaN(start)) continue;
        begun++;
        if (Number.isNaN(came)) continue;
        known++;
        if (came > start) continue;
        ordered++;
        lain[steps[place]].push(measure(came, start));
        if (before - came >= A_WAIT) beside[steps[place]]++;
      }
    } });
    if (known < FILLED * begun || ordered < IN_ORDER * known || !lain.some((times, step) => times.length >= FEWEST && beside[step] >= HIDDEN * times.length)) continue;
    const all = lain.reduce((sum, times) => times.reduce((own, time) => own + time, sum), 0);
    if (!(all > 0)) continue;
    const told = lain.flatMap((times, step): LyingStep[] => {
      if (!times.length) return [];
      const sorted = ascending(times), total = times.reduce((sum, time) => sum + time, 0), within = (part: number) => sorted[Math.ceil(part * sorted.length) - 1];
      return [{ step, times: times.length, median: within(0.5), mean: total / times.length, p90: within(0.9), share: total / all }];
    }).sort((a, b) => b.share - a.share);
    const [first] = told, others = ascending(lain.flatMap((times, step) => step === first.step ? [] : times)), usual = others.length ? others[Math.ceil(0.5 * others.length) - 1] : NaN;
    const odd = first.times >= FEWEST && others.length >= FEWEST && beside[first.step] >= HIDDEN * first.times && first.median >= LONGER * usual && first.median - usual >= WORTH_TELLING ? { step: first.step, median: first.median, others: usual } : null;
    return { label, steps: told, odd, whose: yield* whoseTasksLie(table, names, at, measure) };
  }
  return null;
}

/** How many times as long tasks must lie with somebody as with the others who have the same ones. */
const FAR_LONGER = 2;
/**
 * Round LM-C336: that of six tasks handed out on somebody's first day those of one administrator lay for four days and those of the two others half a day
 * was nowhere: the waits between the steps count from whichever task ended last, and "Resources" says how long the work took once it was begun.
 */
function* whoseTasksLie(table: Pick<FlatCases, "offsets" | "ends" | "starts" | "steps" | "names" | "dates">, names: readonly string[], came: Float64Array, measure: SpanMeasure): Slices<StepDurationStandOut | null> {
  const traces = casesOfTable(table), source = traces && findStartSource(traces);
  if (!traces || !source) return null;
  const found = yield* stepDurationStandOutSlices(traces, names, source, measure, 5, (index, nth) => { const place = table.offsets[index] + nth, start = table.starts![place]; return came[place] <= start ? measure(came[place], start) : NaN; });
  return found.find(({ reason }) => !reason.pace && reason.median >= FAR_LONGER * reason.othersMedian && reason.median - reason.othersMedian >= WORTH_TELLING) ?? null;
}

/** "“Legal Review” lies longest before anybody begins it: typically 3.9 days from “Assigned On” to its start, the other steps 16 hours." */
export const leftLyingSentence = ({ label, odd }: LeftLying, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] | null =>
  odd && duration(odd.median) !== duration(odd.others) ? [{ b: `“${names[odd.step]}”` }, " lies longest before anybody begins it: typically ", { b: duration(odd.median) }, ` from “${label}” to its start, the other steps ${duration(odd.others)}.`] : null;

/** "Tasks lie far longer with Marek Dvorak before they are begun: “Order laptop” typically 3.9 days, with the others who do it 14 hours; so do “Create accounts” and “Set up building access”." */
export const whoseLyingSentence = ({ whose, label }: LeftLying, names: readonly string[], duration: (seconds: number) => string): ComparisonText[] | null => {
  if (!whose || duration(whose.reason.median) === duration(whose.reason.othersMedian)) return null;
  const { step, reason, too } = whose, person = reason.level === "event" && reason.name === "org:resource", also = (too ?? []).filter((other) => other.reason.median >= FAR_LONGER * other.reason.othersMedian).map((other) => other.step);
  return [`${also.length ? "Tasks lie" : `“${names[step]}” lies`} far longer with `, { b: person ? reason.value : reason.short }, ` before anybody begins ${also.length ? "them" : "it"}: `, ...(also.length ? [`“${names[step]}” `] : []), "typically ", { b: duration(reason.median) }, ` from “${label}” to its start, ${person ? "with the others who do it" : "otherwise"} ${duration(reason.othersMedian)}${also.length ? `; so ${also.length === 1 ? "does" : "do"} ${stepsTooWords(also, names)}` : ""}.`];
};

/** What stands above the table of them, on Timing and in the report. */
export const LYING_PART = "How long tasks lie before they are begun";
export const lyingIntro = ({ label }: LeftLying): string => `From “${label}” to the step's own start. Several tasks of a case are handed out at one time here, so that the waits between the steps count from whichever of them ended last.`;
export const leftLyingTable = ({ label, steps }: LeftLying, names: readonly string[], working: boolean): SheetTable => ({
  name: "Tasks before their start", about: `How long each task lies from “${label}” to its start${working ? ", in working hours" : ""}`,
  columns: [{ header: "Step" }, { header: "Times", kind: "count" }, { header: "Typical (hours)", kind: "hours" }, { header: "Average (hours)", kind: "hours" }, { header: "Nine in ten within (hours)", kind: "hours" }, { header: "Share of all time lain", kind: "percent" }],
  rows: steps.map(({ step, times, median, mean, p90, share }) => [names[step], times, median / 3600, mean / 3600, p90 / 3600, share]),
});
