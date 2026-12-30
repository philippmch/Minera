// Round LM-C252: whose cases do the step most often done again more than once.
//
// "19% of the cases do a step more than once, most often “Reassigned” (1,287 cases)" of a service desk's tickets left it to
// the reader to find out that all of those are network tickets. Told where (nearly) all of them have one value of a column
// that far fewer of the other cases have. Not where most of the others have no value there at all: the reason written down when
// something is refused is only on the cases that were, and is sent again.
import { cameOfCases, kindColumns, MOST_VALUES, NO_VALUE } from "./case-columns";
import type { FlatCases } from "./flat-cases";
import { cellAt, firstOf, leanLog, namedColumns } from "./lean-cases";
import { inChunks, type Slices } from "./slices";
import type { Trace } from "./types";

/** `label`: "category “Network”"; `cases` of those that repeat the step have it. */
export interface RepeatsOf { label: string; cases: number }

/** Cases that repeat it at least; the part of them with the value, and how many times as often its cases repeat it as the others. */
const FEWEST = 20, MOST_OF_THEM = 0.75, TIMES_AS_OFTEN = 3;
/** Round LM-C254: of so many cases a smaller part says enough: 72% of the samples measured again had been on one of three instruments. */
const MANY = 60, MORE_THAN_HALF = 0.6;
/** Round LM-C308: what nearly every case with the step has there is no kind of case: a company's replies, given again in 1,231 conversations, are "all of them with inbound “False”". */
const NEARLY_NONE = 0.05;

export function* repeatsBySlices({ names, offsets, steps, columns, people }: FlatCases, step: string, traces?: readonly Trace[]): Slices<RepeatsOf | null> {
  const asked = names.indexOf(step), size = offsets.length - 1, again = new Uint8Array(size);
  if (asked < 0) return null;
  let repeating = 0;
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    let times = 0;
    for (let at = offsets[index]; at < offsets[index + 1] && times < 2; at++) if (steps[at] === asked) times++;
    if (times > 1) { again[index] = 1; repeating++; }
  } });
  if (repeating < FEWEST) return null;
  const enough = (repeating >= MANY ? MORE_THAN_HALF : MOST_OF_THEM) * repeating;
  let found: RepeatsOf | null = null;
  // `among`: the cases that could have it.
  const look = (label: string, values: readonly string[], all: Float64Array, own: Float64Array, among: number) => {
    const valued = all.reduce((sum, cases, value) => sum + cases - own[value], 0);
    if (2 * valued < among - repeating) return;
    for (const [value, cases] of own.entries()) {
      const others = among - all[value];
      if (cases >= enough && cases > (found?.cases ?? 0) && others > NEARLY_NONE * among && cases * others >= TIMES_AS_OFTEN * (repeating - cases) * all[value]) found = { label: `${label} “${values[value]}”`, cases };
    }
  };
  /**
   * Round LM-C297: whether these cases had the value by then. A case has the last one of a column that changes from step to step: 99% of the bills
   * with two committee reports were "with Chamber “Governor”", where those that pass both chambers end up.
   */
  const hadThen = function* (label: string, value: string, column: ArrayLike<number>, place: number, changes: boolean): Slices<boolean> {
    if (!traces || traces.length !== size) return true;
    let had = 0, other = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (again[index] && column[index] === place) {
      const own = cellAt(traces[index].events[firstOf(traces[index], asked)], label);
      if (own === value) had++; else if (own) other++;
    } });
    if (other > had) return false;
    if (!changes) return true;
    // Round LM-C308: nor what goes with the step itself, whoever does it: every reply of a company has inbound "False", given once or again.
    let once = 0, too = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (!again[index]) {
      const at = firstOf(traces[index], asked);
      if (at >= 0) { once++; if (cellAt(traces[index].events[at], label) === value) too++; }
    } });
    return too < (1 - NEARLY_NONE) * once;
  };
  for (const { label, values, of, changes } of kindColumns(columns, people?.names ?? [])) {
    const all = new Float64Array(values.length), own = new Float64Array(values.length);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (of[index] !== NO_VALUE && of[index] < values.length) { all[of[index]]++; own[of[index]] += again[index]; } });
    const before = found as RepeatsOf | null;
    look(label, values, all, own, size);
    if (found && found !== before) { const { label: words } = found as RepeatsOf, place = values.findIndex((value) => words === `${label} “${value}”`); if (!(yield* hadThen(label, values[place], of, place, Boolean(changes)))) found = before; }
  }
  if (!traces || traces.length !== size) return found;
  // Round LM-C254: the instrument a sample is measured on is only in the rows of that step, and no column of the case.
  const atStep = yield* columnsAtSlices(traces, asked), told = new Set([...columns?.values() ?? []].map(({ label }) => label));
  for (const [label, held] of atStep.columns) {
    if (!held || held.size < 2 || told.has(label) || cameOfCases({ key: label, cases: atStep.cases, values: [...held.keys()].map((value) => ({ value })) }, size)) continue;
    const of = [...held.values()], all = new Float64Array(of.length), own = new Float64Array(of.length);
    of.forEach((cases, value) => { all[value] = cases.length; for (const index of cases) own[value] += again[index]; });
    look(label, [...held.keys()], all, own, atStep.cases);
  }
  return found;
}

/** Round LM-C254: the cases that come to a step, and by the value each column has where they first do it; null for a column of too many values. */
function* columnsAtSlices(traces: readonly Trace[], step: number): Slices<{ cases: number; columns: Map<string, Map<string, number[]> | null> }> {
  const columns = new Map<string, Map<string, number[]> | null>(), log = leanLog(traces);
  let cases = 0;
  const put = (key: string, value: string | null | undefined, index: number) => {
    let held = columns.get(key);
    if (held === null || !value) return;
    if (!held) columns.set(key, held = new Map());
    const own = held.get(value);
    if (own) own.push(index); else if (held.size < MOST_VALUES) held.set(value, [index]); else columns.set(key, null);
  };
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to; index++) {
    const place = firstOf(traces[index], step);
    if (place < 0) continue;
    cases++;
    if (log) {
      const at = log.headOf(log.reader.starts[index] + place);
      if (at >= 0) for (const { key, column } of namedColumns(log.layoutAt(at)!)) if (columns.get(key) !== null) put(key, column.at(at), index);
    } else { const { attributes } = traces[index].events[place]; for (const key in attributes) put(key, attributes[key], index); }
  } });
  return { cases, columns };
}
