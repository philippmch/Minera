// Round OS: steps that say one thing, and another column that says which.
//
// A charging station's log has "StatusNotification" four times a session, with "Preparing", "Charging", "Finishing" and
// "Faulted" in "status"; an app's has "Status changed" with "new_status" beside it. Read as one step it came again and
// again, and nothing told how many sessions had a fault. And where the steps are codes ("0010" of a routing, "1010" of a
// chip factory's route) one code may be "Dry Etch Poly" on one route and "Wet Strip Poly" on another: one step in every
// view, though these are two. Offered is to read such steps with what the other column says.
import { csvHeaderNames, csvRecords } from "./app-logic";
import { csvCell } from "./csv-cells";
import { CODE_TEXT_HINT, hinted } from "./csv-column-guess";
import { keepStepsTogether } from "./csv-step-marks";
import { holdsWords } from "./column-doubles";
import { eventsOf } from "./lean-cases";
import { sharedSlices, spreadCases, type Slices } from "./slices";
import { stepsAreCodes } from "./step-name-list";
import { tableJob } from "./table-jobs";
import { fileRewrittenBy } from "./table-work";
import type { Trace } from "./types";
import { element, EVENT, valueOf, withValue } from "./xes-text";
import { traceJob, tracesRewritten } from "./xes-traces";

export interface StepDetails {
  column: string;
  /** The steps read with it; null: all of them, which are codes. */
  steps: string[] | null;
  /** One of them, and what the column says beside it, the most frequent first. */
  example: { step: string; says: string[] };
  /** How many different steps those looked at become. */
  become: number;
}

/** Cases looked at, evenly over the log, and the fewest that must have such a step. */
const LOOKED = 1_500, FEWEST = 10;
/** And events: some logs have a hundred cases of ten thousand each. */
const MOST_READ = 200_000;
/** Round OU: a column that says the same all through this share of the cases tells the cases apart, not their steps: a loan's servicer beside "0", "1", "2" months behind. */
const OF_CASES = 0.9;
/** What a column says of a step that changes: the state it changed to. */
const STATE = /(^|[^a-z])(?:status|state|substatus|stage|phase|zustand|etat|estado|stato|stav|tila)([^a-z]|$)/;
/** Nor what it was before. */
const BEFORE = /(^|[^a-z])(?:old|from|previous|prev|prior|before|alt|alter|vorher|vorheriger|ancien|anterior)([^a-z]|$)/;
/** States a step has at most, the share of its events that name one, of its cases that have it several times, and of those times that another one is named. */
const STATES = 25, NAMED = 0.95, AGAIN = 0.4, ANOTHER = 0.8;
/** Of the codes, the share that mean several things; the meanings one has at most; the share of a case's codes with one meaning there. */
const SEVERAL = 0.1, MEANINGS = 30, ONE_MEANING = 0.97;
/** More steps than this are no help to anybody. */
const MOST_STEPS = 1_500;

interface Tally { /** Events by step and by what the column says. */ said: Map<number, Map<string, number>>; /** By step: a case's further events of it, and those that say something else than the one before. */ again: Map<number, number>; another: Map<number, number>; /** Cases' steps with one meaning, and all of them. */ one: number; own: number; /** Cases it is in, and those it says one thing all through. */ cases: number; same: number; }

const detailsOf = sharedSlices<StepDetails | null>();
export const stepDetailSlices = (traces: readonly Trace[], names: readonly string[]): Slices<StepDetails | null> => detailsOf(traces, [], () => findDetails(traces, names));

const inOrder = (of: ReadonlyMap<string, number>) => [...of].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([text]) => text);

function* findDetails(traces: readonly Trace[], names: readonly string[]): Slices<StepDetails | null> {
  const coded = stepsAreCodes(names);
  const asked = new Map<string, boolean>(), wanted = (key: string) => {
    let known = asked.get(key);
    if (known === undefined) asked.set(key, known = coded ? hinted(key, CODE_TEXT_HINT) : hinted(key, STATE) && !hinted(key, BEFORE));
    return known;
  };
  const columns = new Map<string, Tally>(), events = new Map<number, number>(), cases = new Map<number, number>(), repeated = new Map<number, number>();
  const more = <Key,>(map: Map<Key, number>, key: Key, by = 1) => map.set(key, (map.get(key) ?? 0) + by);
  yield* spreadCases(traces.length, eventsOf(traces) / Math.max(1, traces.length), { cases: LOOKED, events: MOST_READ }, (index) => {
    const times = new Map<number, number>(), before = new Map<string, Map<number, string>>(), first = new Map<string, string>(), changes = new Set<string>(), mixed = new Map<string, Set<number>>();
    for (const { activity, attributes } of traces[index].events) {
      more(events, activity); more(times, activity);
      for (const key in attributes) {
        const text = attributes[key]?.trim();
        if (!text || !wanted(key)) continue;
        let tally = columns.get(key);
        if (!tally) columns.set(key, tally = { said: new Map(), again: new Map(), another: new Map(), one: 0, own: 0, cases: 0, same: 0 });
        let of = tally.said.get(activity), last = before.get(key);
        if (!of) tally.said.set(activity, of = new Map());
        more(of, text);
        if (!last) { before.set(key, last = new Map()); first.set(key, text); } else if (first.get(key) !== text) changes.add(key);
        const was = last.get(activity);
        if (was !== undefined) {
          more(tally.again, activity);
          if (was !== text) { more(tally.another, activity); (mixed.get(key) ?? mixed.set(key, new Set()).get(key)!).add(activity); }
        }
        last.set(activity, text);
      }
    }
    for (const [step, count] of times) { more(cases, step); if (count > 1) more(repeated, step); }
    for (const [key, last] of before) { const tally = columns.get(key)!; if (times.size > 1) { tally.cases++; if (!changes.has(key)) tally.same++; } tally.own += last.size; tally.one += last.size - (mixed.get(key)?.size ?? 0); }
  });
  const found: { details: StepDetails; events: number }[] = [];
  for (const [column, { said, again, another, one, own, cases: held, same }] of columns) {
    if (held > 0 && same >= OF_CASES * held) continue;
    const all = [...said.values()].flatMap((of) => [...of.keys()]);
    if (!holdsWords([...new Set(all)])) continue;
    const named = (step: number) => [...said.get(step)!.values()].reduce((sum, count) => sum + count, 0);
    const steps = [...said.keys()].filter((step) => named(step) >= NAMED * events.get(step)! && (coded ||
      said.get(step)!.size > 1 && said.get(step)!.size <= STATES && cases.get(step)! >= FEWEST && (repeated.get(step) ?? 0) >= AGAIN * cases.get(step)! && (another.get(step) ?? 0) >= ANOTHER * (again.get(step) ?? 0)));
    const several = steps.filter((step) => said.get(step)!.size > 1), become = steps.reduce((sum, step) => sum + said.get(step)!.size, 0);
    if (!several.length || become > MOST_STEPS || coded && (steps.length < 0.95 * events.size || several.length < SEVERAL * steps.length || one < ONE_MEANING * own || steps.some((step) => said.get(step)!.size > MEANINGS))) continue;
    const [most] = [...several].sort((a, b) => events.get(b)! - events.get(a)! || a - b);
    found.push({ details: { column, steps: coded ? null : steps.map((step) => names[step]), example: { step: names[most], says: inOrder(said.get(most)!) }, become }, events: steps.reduce((sum, step) => sum + named(step), 0) });
  }
  return found.sort((a, b) => b.events - a.events || b.details.become - a.details.become)[0]?.details ?? null;
}

/** "StatusNotification: Faulted", "1010 Dry Etch Poly". */
export const detailedStep = (step: string, detail: string, coded: boolean): string => {
  const told = detail.trim().replace(/\s+/g, " ");
  return !told || coded && told.startsWith(step) ? told || step : `${step}${coded ? " " : ": "}${told}`;
};

interface Plan { delimiter: string; activity: string; column: string; steps: readonly string[] | null }

const detailsJob = tableJob("step details", ({ delimiter, activity, column, steps }: Plan) => {
  const read = steps && new Set(steps);
  return (piece) => {
    const [header, ...rows] = csvRecords(piece, false, Number.POSITIVE_INFINITY), names = csvHeaderNames(header, delimiter), step = names.indexOf(activity), says = names.indexOf(column);
    if (step < 0 || says < 0) return piece;
    return `${header}\n${rows.map((record) => {
      const cells = csvHeaderNames(record, delimiter), name = (cells[step] ?? "").trim(), told = (cells[says] ?? "").trim();
      if (!name || !told || read && !read.has(name)) return `${record}\n`;
      cells[step] = detailedStep(name, told, !read);
      return `${cells.map((cell) => csvCell(cell, delimiter)).join(delimiter)}\n`;
    }).join("")}`;
  };
});

/** What stands on the opened log, with the way back. */
function keepDetails(written: File, { column, steps, example: { step, says } }: StepDetails, apart: File): void {
  keepStepsTogether(written, { apart, back: "Keep the steps of the file", text: `${steps ? `${steps.length === 1 ? `“${step}” is` : `${steps.length} steps are`} read with ${steps.length === 1 ? "its" : "their"} “${column}”` : `The steps are read with their “${column}”`}, such as “${detailedStep(step, says[0], !steps)}”.` });
}

/** The table with those steps named with what the column says beside each. */
export async function fileWithStepDetails(file: File, delimiter: string, activity: string, details: StepDetails, apart: File): Promise<File> {
  const { column, steps } = details, written = await fileRewrittenBy(file, detailsJob, { delimiter, activity, column, steps });
  keepDetails(written, details, apart);
  return written;
}

const NAME = element("concept:name");
/** Round OT: the same for an XES log. */
export async function xesWithStepDetails(file: File, details: StepDetails, apart: File): Promise<File> {
  const { log } = await tracesRewritten(file, traceDetailsJob, { column: details.column, steps: details.steps });
  keepDetails(log, details, apart);
  return log;
}
const traceDetailsJob = traceJob("trace step details", ({ column, steps }: Pick<StepDetails, "column" | "steps">) => {
  const read = steps && new Set(steps), key = element(column);
  return () => ({ told: () => null, rewrite: (trace) => trace.replace(EVENT, (event) => {
    const name = valueOf(event, NAME).trim(), told = !name || read && !read.has(name) ? "" : valueOf(event, key).trim();
    return told ? withValue(event, NAME, detailedStep(name, told, !read)) : event;
  }) });
});
