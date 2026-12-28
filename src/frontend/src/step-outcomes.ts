// Round PA: what came of a step where a column says it.
//
// The jobs of a build each end with a "conclusion", the legs of a call with a "Disposition". That the integration tests fail
// four times as often on one kind of machine, or that a quarter of those who wait for one queue give up, was nowhere: what
// comes of whom was asked of whole cases only (outcomes.ts, said-outcomes.ts), and these columns change from step to step.
// Here each step is asked by itself how often it came to each value, and with which other value, or by whom, it does more often.
import { rowTest, saysNothing, tellingColumns, type AttributeBreakdown, type AttributeValueRow } from "./attribute-breakdown";
import { cameOfCases, saysBilled, saysInTime, saysOpinion, saysOutcome, verdicts } from "./case-columns";
import { errorsAmong } from "./chance";
import { sharesApart } from "./compare";
import { caseStarts, codedColumn } from "./event-codes";
import { cellAt, doerIn, leanLog, stepsIn } from "./lean-cases";
import { labelOf } from "./outcomes";
import { inChunks, type Slices } from "./slices";
import type { FlatCases } from "./flat-cases";
import type { Trace } from "./types";

/** `held` of the `cases` times `step` was done with a value (`label`, or by somebody: `key` "org:resource") came to `value` in `column`, and `othersHeld` of the `others` other times. */
export interface StepOutcome { step: number; key: string; label: string; column: string; value: string; cases: number; held: number; others: number; othersHeld: number; more?: readonly { label: string; cases: number; held: number }[]; also?: readonly string[]; }

const RESOURCE = "org:resource";
/** Columns that say what came of steps, asked at most; different values of one; the part of a step's times that must have one; times on either side of a difference, and those of a value for it to be asked. */
const MOST_COLUMNS = 2, MOST_VALUES = 12, GIVEN = 0.3, FEWEST = 50, HOLDERS = 30;
/** Different values of a column it may go with (a restaurant of 240, an agent of 300), and numbers kept for one at most. */
const MOST_REASONS = 2_000, MOST_COUNTS = 6_000_000;
/** The value (nearly) all times of a step have, or none, tells nothing of it; a value it is told of is the rarer one. */
const RARER = 0.5;
/** The part of a value's times that come to an outcome, and the part of that outcome's times they are, from which on the two columns say the same; and how rarely the others do. */
const SAYS_IT = 0.9, MOST_OF_THEM = 0.5, NEVER = 0.02;
/** What must be left of a difference among the times without the value told before it, and within those. */
const LEFT = 0.5;
/** Findings weighed against each other, told, and further values on a line. */
const SHORTLIST = 24, TOLD = 4, MORE = 3;
/** A further value on a line comes at least this near to its first one. */
const ALIKE = 0.6;
/** Rows a case has a result in at most for it to be one step's. */
const ONCE = 1.2;
/** Two values are the same times when they share this part of them. */
const SAME = 0.95;

/** What was not done came to nothing: the jobs after a failed one are "skipped", whatever they run on. Nor is known what comes of what still runs. */
const NOT_DONE = /^(skipped|upstream[ _-]?failed|not[ _-]built|not (run|started|done|executed|applicable)|in[ _-]?progress|running|pending|queued|waiting|open|scheduled|planned|übersprungen|nicht (ausgeführt|gestartet)|laufend|offen|geplant|in bearbeitung)$/iu;
/** What is told sooner: that something went wrong, not that a call was passed on. */
const WENT_WRONG = /(^|[^\p{L}])(fail(ed|ure|s)?|errors?|abandon(ed)?|reject(ed|ion)?|refused|denied|declined|cancell?ed|abort(ed)?|timed?[ _-]?out|lost|missed|defect(ive)?|scrap(ped)?|nok|not ok|no show|unsuccessful|incomplete|returned|fehler(haft)?|fehlgeschlagen|abgelehnt|abgebrochen|storniert|verloren|ausschuss|nicht (ok|bestanden))([^\p{L}]|$)/iu;

/** A result that one step alone has ("PASS" or "FAIL" of the one inspection): what the cases with it have besides is said of the cases (said-outcomes.ts), by whom it was found is not. */
const onceOf = (entry: AttributeBreakdown): boolean => Boolean(entry.perCase) && entry.events <= ONCE * entry.cases;
const holdsOutcome = (entry: AttributeBreakdown): boolean => entry.level === "event" && (!entry.perCase || onceOf(entry)) && !entry.dates && !entry.list && !entry.numeric && !entry.restates && entry.distinct > 1 && entry.distinct <= MOST_VALUES
  && (saysOutcome(entry.key) || verdicts(entry.values)) && !saysOpinion(entry.key) && !saysBilled(entry.key);

/** What an outcome may go with: each event's place among `rows`, -1 without a value. */
interface Reason { entry: AttributeBreakdown | null; key: string; labels: readonly string[]; /** Whether it is the same for all of a case's steps. */ ofCase: boolean; at: (event: number, index: number) => number; }

/** The places of a column's values, by their texts: its ranges where it has some, else each value by itself. */
function placesOf(entry: AttributeBreakdown): { labels: string[]; of: (text: string | null | undefined) => number } {
  const known = new Map<string, number>(), labels: string[] = [], tests = entry.values.some(({ band, period }) => band || period) ? entry.values.map(rowTest) : null;
  const named = (row: AttributeValueRow) => labelOf({ column: { entry: { ...entry, values: [row] } }, row: 0 });
  if (tests) labels.push(...entry.values.map(named));
  return { labels, of: (text) => {
    if (!text) return -1;
    let place = known.get(text);
    if (place === undefined) {
      place = saysNothing(text) ? -1 : tests ? tests.findIndex((test) => test(text)) : labels.length < MOST_REASONS ? labels.push(named({ label: text, value: text, cases: 0, events: 0, median: null, mean: null })) - 1 : -1;
      if (known.size < 4 * MOST_REASONS) known.set(text, place);
    }
    return place;
  } };
}

/** The reader of a column, null where it has too many values to be asked. */
function readerOf(traces: readonly Trace[], entry: AttributeBreakdown, starts: Int32Array): Reason | null {
  const { labels, of } = placesOf(entry), { key } = entry, ofCase = entry.level === "case" || entry.perCase;
  if (!entry.values.some(({ band, period }) => band || period) && entry.distinct > MOST_REASONS) return null;
  if (entry.level === "case") {
    const places = Int32Array.from(traces, ({ attributes }) => of(attributes?.[key]));
    return { entry, key, labels, ofCase, at: (_, index) => places[index] };
  }
  const coded = codedColumn(traces, key);
  if (coded) { const places = Int32Array.from([null, ...coded.texts], of), { codes } = coded; return { entry, key, labels, ofCase, at: (event) => places[codes[event]] }; }
  return { entry, key, labels, ofCase, at: (event, index) => of(cellAt(traces[index].events[event - starts[index]], key)) };
}

/** Who did each step. */
function byWhom(traces: readonly Trace[], starts: Int32Array): Reason {
  const doer = doerIn(traces), labels: string[] = [], known = new Map<string, number>();
  return { entry: null, key: RESOURCE, labels, ofCase: false, at: (event, index) => {
    const name = doer(index, event - starts[index]);
    if (!name || saysNothing(name)) return -1;
    let place = known.get(name);
    if (place === undefined) known.set(name, place = known.size < MOST_REASONS ? labels.push(name) - 1 : -1);
    return place;
  } };
}

interface Found { reason: Reason; place: number; step: number; value: number; cases: number; held: number; others: number; othersHeld: number; weight: number; }

const wide = (a: number, b: number) => { const gap = Math.abs(a - b); return gap >= 0.05 && gap >= 0.25 * Math.min(a, b); };

/** What goes with what came of single steps, the clearest first. `table`: the log's cases, whose events are `traces`' in their order. */
export function* stepOutcomeSlices(traces: readonly Trace[], { names }: Pick<FlatCases, "names">, breakdowns: readonly AttributeBreakdown[]): Slices<StepOutcome[]> {
  // Whether a step was in time comes first, then what is named so, then what only its values say.
  const said = breakdowns.filter(holdsOutcome).sort((a, b) => Number(saysInTime(b.key)) - Number(saysInTime(a.key)) || Number(verdicts(b.values)) - Number(verdicts(a.values)) || b.events - a.events).slice(0, MOST_COLUMNS);
  if (!said.length) return [];
  const starts = caseStarts(traces), size = traces.length, events = starts[size], width = names.length;
  const steps = stepsOf(traces, starts), told: StepOutcome[] = [];
  const columns = tellingColumns(breakdowns).filter((entry) => !said.includes(entry) && !entry.dates && !entry.list && entry.distinct > 1 && !cameOfCases(entry, size) && entry.key !== RESOURCE);
  for (const column of said) {
    // What came of each event, by its place among the column's values; -1 where nothing is said.
    const { labels: values, of } = placesOf(column), coded = codedColumn(traces, column.key), came = new Int8Array(events).fill(-1);
    const valueAt = (text: string | null | undefined) => text && !NOT_DONE.test(text.trim()) ? of(text) : -1, byCode = coded && Int32Array.from([null, ...coded.texts], valueAt);
    const all = new Int32Array(width), given = new Int32Array(width), held = new Int32Array(width * MOST_VALUES), within = new Int32Array(width), seen = new Int32Array(width).fill(-1);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let event = starts[index]; event < starts[index + 1]; event++) {
      const step = steps[event], value = byCode ? byCode[coded!.codes[event]] : valueAt(cellAt(traces[index].events[event - starts[index]], column.key));
      all[step]++;
      if (value < 0 || value >= MOST_VALUES) continue;
      came[event] = value; given[step]++; held[step * MOST_VALUES + value]++;
      if (seen[step] !== index) { seen[step] = index; within[step]++; }
    } });
    /** The values each step is asked of: not the usual one, and none that hardly ever comes. */
    const askedOf = names.map((_, step) => given[step] >= Math.max(2 * FEWEST, GIVEN * all[step]) ? values.flatMap((_, value) => { const own = held[step * MOST_VALUES + value]; return own >= HOLDERS && own <= RARER * given[step] ? [value] : []; }) : []);
    const asked = askedOf.flatMap((of, step) => of.length ? [step] : []), placeOf = new Int32Array(width).fill(-1);
    asked.forEach((step, place) => { placeOf[step] = place; });
    if (!asked.length) continue;
    const reasons: { reason: Reason; own: Int32Array; of: Int32Array }[] = [];
    let looked = 0;
    for (const entry of onceOf(column) ? [null] : [...columns, null]) {
      const reason = entry ? readerOf(traces, entry, starts) : byWhom(traces, starts);
      if (!reason) { yield; continue; }
      const count = asked.length * MOST_VALUES;
      // The values are met as they come: room for more is made when they do.
      let own = new Int32Array(Math.max(1, reason.labels.length) * count);
      const { at } = reason;
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let event = starts[index]; event < starts[index + 1]; event++) {
        const value = came[event], place = value < 0 ? -1 : placeOf[steps[event]];
        if (place < 0) continue;
        const row = at(event, index);
        if (row < 0) continue;
        if ((row + 1) * count > own.length) { const wider = new Int32Array(Math.max((row + 1) * count, 2 * own.length)); wider.set(own); own = wider; }
        own[row * count + place * MOST_VALUES + value]++;
      } });
      if (own.length > 2 * MOST_COUNTS || reason.labels.length < 2) continue;
      const sums = new Int32Array(count);
      for (let place = 0; place < own.length; place++) sums[place % count] += own[place];
      reasons.push({ reason, own, of: sums });
      for (let place = 0; place < asked.length; place++) for (let row = 0; row < reason.labels.length; row++) if (total(own, row * count + place * MOST_VALUES) >= FEWEST) looked += askedOf[asked[place]].length;
    }
    const errors = errorsAmong(Math.max(1, looked)), found: Found[] = [];
    for (const { reason, own, of } of reasons) {
      yield;
      const count = asked.length * MOST_VALUES;
      asked.forEach((step, place) => {
        const every = total(of, place * MOST_VALUES), lines: Found[] = [];
        // What a case is, its steps have as often as it does them: they count as one.
        const part = reason.ofCase ? within[step] / given[step] : 1;
        for (let row = 0; row < reason.labels.length; row++) {
          const cases = total(own, row * count + place * MOST_VALUES), others = every - cases;
          if (cases < FEWEST || others < FEWEST) continue;
          for (const value of askedOf[step]) {
            const does = own[row * count + place * MOST_VALUES + value], rest = of[place * MOST_VALUES + value] - does, [share, beside] = [does / cases, rest / others];
            // One that says the same in other words explains nothing.
            if (share >= SAYS_IT && (does >= MOST_OF_THEM * (does + rest) || beside <= NEVER) || beside >= SAYS_IT && share <= 1 - SAYS_IT) return;
            if (!wide(share, beside) || !sharesApart(does * part, cases * part, rest * part, others * part, errors) || share < beside && cases > others) continue;
            const beyond = Math.abs(Math.asin(Math.sqrt(share)) - Math.asin(Math.sqrt(beside))) * 2 * Math.sqrt(part * cases * others / every);
            // Many times as often is worth more than many times over.
            lines.push({ reason, place: row, step, value, cases, held: does, others, othersHeld: rest, weight: beyond * Math.max(share, beside) / Math.max(0.02, Math.min(share, beside)) ** 0.5 * (share > beside ? 1.5 : 1) * (WENT_WRONG.test(values[value]) ? 2 : 1) });
          }
        }
        found.push(...lines);
      });
    }
    found.sort((a, b) => b.weight - a.weight);
    const kept: { item: Found; more: Found[]; /** Other values of the very same times. */ also: Found[] }[] = [];
    for (const item of found.slice(0, SHORTLIST)) {
      yield;
      const same = kept.filter(({ item: other }) => other.step === item.step && (other.value === item.value || values.length > 2 || other.reason === item.reason));
      const line = kept.find(({ item: other }) => other.step === item.step && other.value === item.value && other.reason === item.reason);
      if (line) {
        const { item: first } = line, gap = first.held / first.cases - first.othersHeld / first.others, own = item.held / item.cases - (first.othersHeld - item.held) / Math.max(1, first.others - item.cases);
        if (line.more.length < MORE && own * Math.sign(gap) >= ALIKE * Math.abs(gap) && item.place !== first.place) line.more.push(item);
        continue;
      }
      // One value is told of once, at the step and with the outcome where it is clearest.
      if (kept.some(({ item: other }) => other.reason === item.reason && other.place === item.place)) continue;
      let stands = true;
      for (const other of same) if (stands) {
        const { left, alike } = yield* besideSlices(item, other.item);
        stands = left;
        if (!alike || other.item.value !== item.value) continue;
        // The very same times: whoever chose "T" waits for "Technik". It is told by the words, not by the code.
        stands = false;
        if (item.reason.labels[item.place].length - item.reason.key.length > other.item.reason.labels[other.item.place].length - other.item.reason.key.length && !other.more.length) { other.also.push(other.item); other.item = item; } else other.also.push(item);
      }
      if (!stands) continue;
      // Nor does one told before it stay where this one is why.
      for (const line of same) if (line.item.value === item.value && !(yield* besideSlices(line.item, item)).left) kept.splice(kept.indexOf(line), 1);
      kept.push({ item, more: [], also: [] });
      if (kept.length >= TOLD) break;
    }
    /** Whether a difference is still there among the times without the value told before; and whether the two are (nearly) the same times. */
    function* besideSlices(item: Found, other: Found): Slices<{ left: boolean; alike: boolean }> {
      const cases = [0, 0, 0, 0], held = [0, 0, 0, 0];
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (let event = starts[index]; event < starts[index + 1]; event++) {
        if (came[event] < 0 || steps[event] !== item.step) continue;
        const own = item.reason.at(event, index);
        if (own < 0) continue;
        const side = (own === item.place ? 1 : 0) + (other.reason.at(event, index) === other.place ? 2 : 0);
        cases[side]++;
        if (came[event] === item.value) held[side]++;
      } });
      const gap = item.held / item.cases - item.othersHeld / item.others, left = cases[1] >= FEWEST && cases[0] >= FEWEST ? held[1] / cases[1] - held[0] / cases[0] : 0;
      return { left: left * Math.sign(gap) >= LEFT * Math.abs(gap), alike: cases[3] >= SAME * (cases[1] + cases[2] + cases[3]) };
    }
    told.push(...kept.map(({ item, more, also }): StepOutcome => {
      // The others of a line are neither its first value's times nor the further ones'.
      const others = item.others - more.reduce((sum, { cases }) => sum + cases, 0), othersHeld = item.othersHeld - more.reduce((sum, { held }) => sum + held, 0), short = (label: string) => item.reason.entry ? label.slice(item.reason.key.length + 1) : label;
      return { step: item.step, key: item.reason.key, label: item.reason.labels[item.place], column: column.key, value: values[item.value].slice(column.key.length + 1).replace(/^“|”$/gu, ""), cases: item.cases, held: item.held, others, othersHeld,
        ...(more.length ? { more: more.map((further) => ({ label: short(item.reason.labels[further.place]), cases: further.cases, held: further.held })) } : {}), ...(also.length ? { also: also.slice(0, MORE).map(({ reason, place }) => reason.entry ? reason.labels[place] : `by ${reason.labels[place]}`) } : {}) };
    }));
  }
  return told.slice(0, TOLD);
}

/** All of a step's times with one value, whatever came of them. */
function total(counts: Int32Array, from: number): number { let sum = 0; for (let at = from; at < from + MOST_VALUES; at++) sum += counts[at]; return sum; }

/** Each event's step. */
function stepsOf(traces: readonly Trace[], starts: Int32Array): Int32Array {
  const lean = leanLog(traces);
  if (lean) return lean.reader.steps;
  const steps = new Int32Array(starts[traces.length]);
  traces.forEach((trace, index) => steps.set(stepsIn(trace), starts[index]));
  return steps;
}
