// Round OX: what came of the cases where a column says it.
//
// The file of a year's complaints has a row for each, with "Timely response?" at its end, a list of work permits a "Case status" that is
// "Denied" for some. No step says so, and that one bank's complaints are answered late seven times as often as the others', or one employer's
// applications refused, was nowhere: what comes of whom was told of the steps cases go through. Here each such value is
// asked for as if it were the step its cases end with (outcomes.ts), but for the most common one, which is only the rest.
import { saysNothing, tellingColumns, type AttributeBreakdown } from "./attribute-breakdown";
import { cameOfCases, givesOpinion, isVerdict, NOT_DONE, saysBilled, saysHowItEnded, saysInTime, saysOutcome, verdicts, WENT_WRONG } from "./case-columns";
import { saysOver } from "./said-over";
import { givenNoSooner } from "./given-late";
import { RUNNING } from "./case-target";
import { columnGrouping } from "./case-groups";
import type { SheetTable } from "./sheet-export";
import type { LogCases } from "./over-time";
import type { CombinedCause } from "./combined-causes";
import { furtherValues, outcomeShares, outcomeStandOutSlices, whereWords, type OutcomeShares, type OutcomeStandOut } from "./outcomes";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import { stepOutcomeSlices } from "./step-outcomes";
import type { ComparisonText } from "./compare";
import { DID_NOT_COME } from "./not-come";
import type { FlatCases } from "./flat-cases";
import type { Trace } from "./types";

/** Of the cases with a value (`label`: "Company “Norda Bank”"), and of the others, how many have `value` in the column `column`. */
export interface SaidOutcome extends OutcomeShares { label: string; key: string; column: string; value: string; more?: readonly { label: string; cases: number; held: number }[]; also?: readonly string[]; within?: OutcomeStandOut["within"]; /** Round PA: the step it is told of alone, whose times are counted then, not the cases (step-outcomes.ts). */ on?: string; /** Round PF: `value` is the step that comes next after it. */ next?: true; }

/** Columns asked at most, different values of one, the part of the cases that must have one, and findings told. */
const MOST_COLUMNS = 3, MOST_VALUES = 12, GIVEN = 0.8, TOLD = 4;
/** Cases that must have a value for it to be asked who has it. */
const HOLDERS = 20;
/** The part of a value's cases that comes to an outcome, and the part of that outcome's cases they are, from which on the two columns say the same. */
const SAYS_IT = 0.9, MOST_OF_THEM = 0.5;
/** Of the cases with an outcome that go through a step, and of the others at most, for the step to say it already. */
const GO_THERE = 0.95, HARDLY = 0.05;
/** Round LM-C285: the part of a value's cases that end with the same step as those with the most common value, for both to be what came of the cases. */
const STAND_THERE = 0.8;
/** "State" is where somebody lives more often than how a case stands. */
const A_PLACE = /(^|[^a-z])(state|stato|estado)([^a-z]|$)/i;

/** Round OZ: what was paid, and what is left to pay, is what came of a ticket in money: "60% of the cases with total_payments “0” have ticket_queue “Notice”". */
const SETTLED = /(^|[^\p{L}])(paid|payments?|balance|outstanding|due|refunds?|refunded|bezahlt|zahlungen|offen(er)?|saldo|payé|pagado|pagato)([^\p{L}]|$)/iu;
const settled = ({ key, numeric }: AttributeBreakdown): boolean => Boolean(numeric) && SETTLED.test(key.replaceAll("_", " "));

/**
 * Round LM-C263: a status that says how far a case has come ("Open" of those that stand where the others went on) says nothing of what came of
 * it, but its last words do: "Did not attend" stands at the appointment, too, and nothing more will come.
 */
const NEVER_CAME = /(?<!\p{L})(?:(?:did|does|was|were|has|have)(?: not|n['’]?t) (?:collect|pick|deliver|respond|answer|reach|sell|sold|met|accept|approve)\p{L}*|not (?:collected|delivered|accepted|approved|sold|reached|admitted)|nicht abgeholt|expired|abgelaufen)(?!\p{L})/iu;
const neverCame = (value: string): boolean => DID_NOT_COME.test(value) || NEVER_CAME.test(value);
const lastWord = (value: string): boolean => !NOT_DONE.test(value.trim()) && (saysOver(value) || WENT_WRONG.test(value) || neverCame(value) || isVerdict(value));

/** Whether a value says that a case came to nothing ("Did not attend", "Rejected"), which is told sooner than another end. */
export const cameToNothing = (value: string): boolean => WENT_WRONG.test(value) || neverCame(value);

const holdsOutcome = (entry: AttributeBreakdown, size: number): boolean => (entry.level === "case" || Boolean(entry.perCase)) && !entry.restates && !entry.dates && !entry.list && !entry.numeric
  && entry.distinct > 1 && entry.distinct <= MOST_VALUES && entry.cases >= GIVEN * size && (saysOutcome(entry.key) || verdicts(entry.values)) && !givesOpinion(entry.key, entry.cases, size) && !saysBilled(entry.key) && !A_PLACE.test(entry.key);

/** Round LM-C287: a result is written down once a case is over: with a fifth of them still open, too few had one of the theses for it to be asked who fails. */
const overOf = (running: Uint8Array): number => running.reduce((sum, state) => sum + Number(state !== RUNNING), 0);

/** Round OZ: how many cases have each value of the column that says what came of them, the most common first. */
export interface CameOut { column: string; cases: number; values: { label: string; cases: number }[]; }
/**
 * Round OZ: 600,000 parking tickets, each issued and then in some queue: "Every case takes the same path" was all there was to say of
 * them, and not that 65% are paid and 11% dismissed.
 */
export function cameOut(breakdowns: readonly AttributeBreakdown[], size: number): CameOut | null {
  // Where a status says how far a case has come, too, all but the most common value must be a last word.
  const entry = breakdowns.filter((entry) => holdsOutcome(entry, size) && (!entry.howFar || saysHowItEnded(entry.key) && entry.values.every(({ value }) => !NOT_DONE.test(value.trim())) || [...entry.values].sort((a, b) => b.cases - a.cases).every(({ value }, at) => (at ? lastWord(value) : !NOT_DONE.test(value.trim()))))).sort((a, b) => b.cases - a.cases)[0];
  return entry ? { column: entry.key, cases: entry.cases, values: entry.values.filter(({ value }) => !saysNothing(value)).map(({ label, cases }) => ({ label, cases })).sort((a, b) => b.cases - a.cases) } : null;
}

/**
 * Round LM-C287: the cases with what a column says came of them as one more step at their end (without a time), and which step stands for which
 * value: 29% of the theses handed in less than three days before their "Fecha límite" have Resultado "Suspenso", 6% of the others, and what comes
 * of a step shortly before a day was asked of steps alone (before-date.ts). Null where no column says it.
 */
export function* withSaidSteps(traces: readonly Trace[], { names, ids, offsets, steps, ends }: Pick<FlatCases, "names" | "ids" | "offsets" | "steps" | "ends">, running: Uint8Array, breakdowns: readonly AttributeBreakdown[]): Slices<{ table: Pick<FlatCases, "names" | "offsets" | "steps" | "ends">; said: ReadonlyMap<number, { column: string; value: string }> } | null> {
  const size = ids.length, said = new Map<number, { column: string; value: string }>(), more: { places: NonNullable<NonNullable<ReturnType<typeof columnGrouping>>["placesOf"]>; steps: number[] }[] = [];
  for (const entry of breakdowns.filter((entry) => holdsOutcome(entry, overOf(running))).slice(0, MOST_COLUMNS)) {
    const places = columnGrouping(traces, entry)?.placesOf, most = Math.max(...entry.values.map(({ cases }) => cases)), rest = entry.values.findIndex(({ cases }) => cases === most);
    if (!places) continue;
    // The most common one is only the rest, and one that says how far a case has come is none.
    more.push({ places, steps: entry.values.map(({ value, label }, at) => { if (at === rest || saysNothing(value) || NOT_DONE.test(value.trim())) return -1; const step = names.length + said.size; said.set(step, { column: entry.key, value: label }); return step; }) });
  }
  if (!said.size) return null;
  const to = new Int32Array(size + 1), all = new Int32Array(steps.length + size * more.length), at = new Float64Array(all.length).fill(NaN);
  let next = 0;
  yield* inChunks(size, (from, until) => { for (let index = from; index < until; index++) {
    for (let event = offsets[index]; event < offsets[index + 1]; event++) { all[next] = steps[event]; at[next++] = ends[event]; }
    for (const { places, steps: own } of more) { let held = -1; places(index, (row) => { if (held < 0) held = own[row] ?? -1; }); if (held >= 0) all[next++] = held; }
    to[index + 1] = next;
  } });
  return { table: { names: [...names, ...Array.from(said.values(), ({ value }) => value)], offsets: to, steps: all.subarray(0, next), ends: at.subarray(0, next) }, said };
}

export function* saidOutcomeSlices(traces: readonly Trace[], cases: Pick<LogCases, "table" | "running" | "later">, breakdowns: readonly AttributeBreakdown[]): Slices<SaidOutcome[]> {
  const { table: { names, offsets, steps, ends }, running } = cases, size = traces.length, width = names.length, found: { item: SaidOutcome; weight: number }[] = [];
  // Whether a case was in time comes first: nothing else says so.
  const said = breakdowns.filter((entry) => holdsOutcome(entry, overOf(running))).sort((a, b) => Number(saysInTime(b.key)) - Number(saysInTime(a.key))).slice(0, MOST_COLUMNS);
  for (const entry of said) {
    const placesOf = columnGrouping(traces, entry)?.placesOf, rows = entry.values;
    if (!placesOf) continue;
    // Which value each case that is over has.
    const has = new Int16Array(size).fill(-1), held = rows.map(() => 0);
    let over = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (running[index] !== RUNNING && offsets[index] < offsets[index + 1]) placesOf(index, (row) => { if (has[index] < 0 && row < rows.length) { has[index] = row; held[row]++; over++; } }); });
    const usual = held.indexOf(Math.max(...held)), through = rows.map(() => new Int32Array(width)), all = new Int32Array(width), seen = new Int32Array(width).fill(-1);
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (has[index] >= 0) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index) { seen[steps[at]] = index; all[steps[at]]++; through[has[index]][steps[at]]++; } });
    // Round LM-C285: things brought to a repair café and taken home again stand at “Arrived”, where the others went on, so the whole column was taken to say how far a case has
    // come, and that 47% of one volunteer's repairs have Outcome “Not repaired”, 17% of the others', was nowhere. What is called an outcome is one,
    // and of a status that has the values whose cases stand where the most common one's do.
    const lasts = rows.map(() => new Map<number, number>());
    if (entry.howFar) yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) if (has[index] >= 0) { const last = steps[offsets[index + 1] - 1]; lasts[has[index]].set(last, (lasts[has[index]].get(last) ?? 0) + 1); } });
    const end = [...lasts[usual]].sort((a, b) => b[1] - a[1])[0]?.[0], standsThere = (row: number) => end !== undefined && (lasts[row].get(end) ?? 0) >= STAND_THERE * held[row];
    const final = (row: number) => !entry.howFar || lastWord(rows[row].value) || !NOT_DONE.test(rows[row].value.trim()) && (saysHowItEnded(entry.key) || standsThere(usual) && standsThere(row));
    const saidByStep = (row: number) => through[row].some((own, step) => own >= GO_THERE * held[row] && all[step] - own <= HARDLY * (over - held[row]));
    const asked = rows.map((_, row) => row).filter((row) => row !== usual && held[row] >= HOLDERS && !saysNothing(rows[row].value) && !saidByStep(row) && final(row));
    if (!asked.length) continue;
    // Each case as its first step and what came of it, a step the log does not have.
    const place = new Int32Array(rows.length).fill(-1), until = new Int32Array(size + 1), own = new Int32Array(2 * size), when = new Float64Array(2 * size);
    asked.forEach((row, at) => { place[row] = width + at; });
    let next = 0;
    yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
      if (has[index] >= 0) {
        own[next] = steps[offsets[index]]; when[next++] = ends[offsets[index]];
        if (place[has[index]] >= 0) { own[next] = place[has[index]]; when[next++] = ends[offsets[index + 1] - 1]; }
      }
      until[index + 1] = next;
    } });
    const table = { names: [...names, ...asked.map((row) => `${entry.key} “${rows[row].label}”`)], ids: cases.table.ids, offsets: until, steps: own.subarray(0, next), ends: when.subarray(0, next), starts: null };
    let columns = tellingColumns(breakdowns).filter((other) => other !== entry && !cameOfCases(other, size) && !settled(other) && !(other.numeric && other.level !== "case" && entry.level !== "case" && givenNoSooner(traces, other.key, entry.key))), items: OutcomeStandOut[] = [];
    // A column that says the same in other words ("Untimely response") explains nothing: it is left out, and the rest asked again.
    for (let turn = 0; turn < 3; turn++) {
      items = (yield* outcomeStandOutSlices(traces, { table, running }, columns, TOLD)).filter(({ step, limit, before }) => step >= width && !limit && before === undefined);
      const same = new Set(items.filter((item) => { const whole = held[asked[item.step - width]]; return item.held >= SAYS_IT * item.cases && item.held >= MOST_OF_THEM * whole || item.held <= (1 - SAYS_IT) * item.cases && item.othersHeld >= SAYS_IT * item.others; }).map(({ key }) => key));
      if (!same.size) break;
      columns = columns.filter(({ key }) => !same.has(key));
      items = [];
    }
    for (const { label, key, step, cases, held: come, others, othersHeld, more, also, within } of items) {
      const shares = [come / cases, othersHeld / others], gap = Math.abs(shares[0] - shares[1]);
      found.push({ item: { label, key, column: entry.key, value: rows[asked[step - width]].label, cases, held: come, others, othersHeld, ...(more ? { more: more.map(({ label, cases, held }) => ({ label, cases, held })) } : {}), ...(also ? { also } : {}), ...(within ? { within } : {}) }, weight: gap / Math.sqrt(Math.max(1e-6, shares[1] * (1 - shares[1])) + 0.01) });
    }
  }
  // One line of each value: of the late ones and those closed "Untimely" the clearer.
  const ofCases = found.sort((a, b) => b.weight - a.weight).map(({ item }) => item).filter((item, at, sorted) => sorted.findIndex((other) => other.label === item.label) === at).slice(0, TOLD);
  // Round PA: and what came of single steps.
  return [...ofCases, ...(yield* stepOutcomeSlices(traces, cases.table, breakdowns, running)).map(({ step, ...item }): SaidOutcome => ({ ...item, on: names[step] }))];
}

/** "65% of the cases have ticket_queue “Paid”, 22% “Notice” and 11% “Dismissed”." */
export function cameOutSentence({ column, cases, values }: CameOut): ComparisonText[] {
  const told = values.slice(0, 3).map((item, at): ComparisonText[] => [...(at ? [at === Math.min(values.length, 3) - 1 ? " and " : ", "] : []), `${shareText(item.cases, cases)} `, ...(at ? [] : [`of the cases have ${column} `]), { b: `“${item.label}”` }]);
  return [...told.flat(), "."];
}

/** Round PF: without what comes next where the cases say it already: that 37% of those moved out of "ICU-2" are readmitted to intensive care, which mostly is their very next step. */
export const withoutNextOfCases = (said: readonly SaidOutcome[], combined: readonly CombinedCause[], names: readonly string[], outcomes: readonly OutcomeStandOut[] = []): SaidOutcome[] => said.filter((item) => !item.next || !combined.some(({ causes: [cause, other], comes }) =>
  comes && !other && cause.kind === "on" && names[comes.step] === item.value && names[cause.step] === item.on && item.label === `${cause.key} ${cause.words}`)
  // Round LM-C300: that 20% of the bags with transfer "CDG" are mishandled once unloaded, and that "Mishandled" comes next in 21% of the times after "Unloaded" with airport "CDG".
  && !outcomes.some(({ after, step, twin, label }) => after && names[after.step] === item.on && [step, twin].some((own) => own !== undefined && names[own] === item.value) && quotedValue(label) !== null && quotedValue(label) === quotedValue(item.label)));
const quotedValue = (label: string): string | null => /“[^”]*”$/u.exec(label)?.[0].toLowerCase() ?? null;

/** "; also by “Anna” (12%)": further values, or people. */
const stepValues = (item: SaidOutcome): string => item.key === "org:resource" ? (item.more ?? []).map(({ label, cases, held }, at) => `${at ? ", " : "; also by "}${label} (${shareText(held, cases)})`).join("") : furtherValues(item);

/**
 * "14% of the cases with Company “Norda Bank” have Timely response? “No”, 1% of the others."
 * "22% of the times “integration-tests” is done with runner “windows-latest” its conclusion is “failure”, 5% of the other times."
 * "After “level_start” with level “12”, “level_fail” comes next in 75% of the times, after the others in 25%."
 */
export function saidOutcomeSentence(item: SaidOutcome): ComparisonText[] {
  const [share, others] = outcomeShares(item, true);
  if (item.next) return [`After “${item.on}” with `, { b: item.label }, ", ", { b: item.value === item.on ? "it is done again right away" : `“${item.value}” comes next` }, ` in ${shareText(item.held, item.cases)} of the times, after the others in ${shareText(item.othersHeld, item.others)}${stepValues(item)}.`];
  if (item.on !== undefined) return [`${shareText(item.held, item.cases)} of the times “${item.on}” is done ${item.key === "org:resource" ? "by" : "with"} `, { b: item.label }, ` its ${item.column} is `, { b: `“${item.value}”` }, `, ${shareText(item.othersHeld, item.others)} of the other times${stepValues(item)}.`];
  return [`${share} of the cases with `, { b: item.label }, ` have ${item.column} `, { b: `“${item.value}”` }, `, ${others} of the others${furtherValues(item)}.${item.within ? ` ${whereWords(item)}` : ""}`];
}

export const saidOutcomeTable = (items: readonly SaidOutcome[]): SheetTable => ({
  name: "What came of the cases",
  columns: [{ header: "Value" }, { header: "What came of them" }, { header: "Cases with it, not running (or times)", kind: "count" }, { header: "Of them so", kind: "count" }, { header: "Share", kind: "percent" }, { header: "Other cases, not running (or times)", kind: "count" }, { header: "Of them so", kind: "count" }, { header: "Share", kind: "percent" }],
  rows: items.flatMap((item) => [item, ...(item.more ?? []).map((other) => ({ ...item, also: undefined, label: `${item.key} ${other.label}`, cases: other.cases, held: other.held }))]).map((item) => [`${item.label}${item.also ? ` (also ${item.also.join(", ")})` : ""}`, item.next ? `${item.on}, next: ${item.value}` : `${item.on === undefined ? "" : `${item.on}, `}${item.column}: ${item.value}`, item.cases, item.held, item.held / item.cases, item.others, item.othersHeld, item.othersHeld / item.others]),
});
