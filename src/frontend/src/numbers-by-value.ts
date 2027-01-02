// Round LM-C200: which cases have more waste, a lower satisfaction, higher costs.
//
// A log says of each value how long its cases take, where they wait and what comes of them. What the cases carry as a
// number was a range to split them by, or a total: that the batches of one line lose 8 kg and the others 3, that the
// night shift scraps two pieces an operation and the day shifts a half, or that tickets that were reopened are rated 2.1
// and the others 4.2, was told nowhere. Here the numbers of a log are compared by the values of its columns, as the
// durations are: by their order among all (one very large order moves no order), against the bar of all that is looked
// at (chance.ts), without the values that only stand in for others (stand-ins.ts) or for the months they came in.
//
// Numbers that come of the work (waste, defects, a rating) come first: an order's value goes with what is ordered, which
// is worth a line in the report and no news.
import { caseValues, type AttributeBreakdown, rowsOfCases, saysNothing, tellingColumns } from "./attribute-breakdown";
import { amountKind, amountsOfLogSlices, amountText, amountTextOf, amountValues, eventNumbers, shareNamed, type AmountColumn, type CaseAmounts, type ChosenAmount } from "./case-amounts";
import { RUNNING } from "./case-target";
import { errorsAmong, fewestOf } from "./chance";
import { givenAtTheEnd } from "./given-late";
import { paidForSteps } from "./paid-for";
import { NO_VALUE, saysBilled } from "./case-columns";
import { cellAt } from "./lean-cases";
import { numbersOf } from "./number-list";
import { byQuantity, perFigure, perName, perWords, type ByQuantity, type PerQuantity } from "./per-quantity";
import { columnWords } from "./path-reasons";
import { onlyOtherMonths, startPeriods } from "./same-months";
import type { SheetTable } from "./sheet-export";
import { inChunks, type Slices } from "./slices";
import { inOrder, shareRanks } from "./sorted";
import { standIns, STANDING_TIMES, type Standing } from "./stand-ins";
import { middleOf } from "./timing-overview";
import type { FlatCases } from "./flat-cases";
import type { Trace } from "./types";
import { namedWithUnit } from "./unit-words";
import { casePartSlices } from "./case-parts";
import type { StepTimes } from "./rounds";
import { stepsAddSlices } from "./what-steps-add";
import { givenNumber, withoutUnset } from "./zero-unset";

export interface NumberStandOut {
  /** The column of the number. */
  id: string;
  name: string;
  /** What comes of the work (waste, a rating), not what a case is given. */
  result: boolean;
  /** The value it goes with: "Line “Line 3”", "Operator “Berg” on “Baking”", or a step the cases go through. */
  label: string;
  kind: "value" | "through" | "adds";
  /** Round LM-C208: of `adds`, what each step adds to what a case comes to, the most first; the figures are those of the first. */
  adds?: readonly { name: string; amount: number; each: boolean; cases: number }[];
  /** Whether single steps are compared, each with a number of its own, not whole cases. */
  steps: boolean;
  /** How many have the value, and what they typically carry (`mean`: on average, where the numbers are few and small). */
  times: number;
  figure: number;
  others: number;
  othersFigure: number;
  mean: boolean;
  /** Round LM-C214: the number is how many times a case does this step. */
  rounds?: string;
  /** Round LM-C202: the figures are by the quantity made. */
  per?: PerQuantity;
  /** The cases with the value, by their places in the log. */
  ids: Int32Array;
}

/** Findings told, those of numbers that do not come of the work, and those of one number by one column. */
const TOLD = 5, GIVEN = 2, OF_COLUMN = 2;
/** The least difference in the order of all (0 to 1), and between the two figures: of a number, and of a score, which has two ends. */
const PLACES = 0.08, APART = 0.2, SCORES_APART = 0.1;
/** Values of a column compared, steps a column is read on, and numbers looked at. */
const VALUES = 25, STEPS = 12, NUMBERS = 8;
/** Up to so many different whole numbers are averaged: the middle one of 0, 0, 1 and 4 pieces says little. */
const FEW_NUMBERS = 21;
/** Two numbers whose order is this alike are one (the waste in kilograms and in euros). */
const ALIKE = 0.8, MOST_ALIKE = 50_000;
/** So many steps with a number are read at most. */
const MOST_READ = 4_000_000;

const RESULT = /(?:^|[^\p{L}])(?:waste|wastage|scrap(?:ped)?|rejects?|rejected|rejections?|returned|returns|retouren|retours|failed|defects?|errors?|faults?|failures?|loss(?:es)?|lost|shrinkage|spoilage|spoiled|damages?|damaged|overruns?|penalt(?:y|ies)|shortages?|rework(?:ed)?|downtime|complaints?|consumption|consumed|energy|electricity|emissions?|co2|yield|satisfaction|csat|nps|ces|ratings?|rated|stars|feedback|quality|zufriedenheit|bewertung|ertrag|ausbeute|rebuts?|pertes?|défauts?|erreurs?|consommation|mermas?|desperdicios?|pérdidas?|defectos?|errores|satisfacción|consumo|afval|uitval|verlies|fouten|tevredenheid|verbruik|energie|énergie|energía|scart[oi]|perdit[ae]|difetti|errori|soddisfazione|\p{L}*(?:ausschuss|verluste?|fehler|mängel|schwund|ausfälle|verbrauch|verschnitt|energie))(?!\p{L})/iu;
/** "NPS", "Satisfaction", "Quality score": from low to high, whatever they count. */
const SCORE = /(?:^|[^\p{L}])(?:satisfaction|csat|nps|ces|ratings?|rated|stars|quality|scores?|zufriedenheit|bewertung|satisfacción|tevredenheid|soddisfazione|punkte|punktzahl)(?!\p{L})/iu;
/** Numbers that say an order of kinds: a priority is a kind of case, though it is a number. */
const ORDERED = /(?:^|[^\p{L}])(?:priority|priorität|prio|priorité|prioridad|severity|urgency|impact|grade|class|klasse|level|stufe|tier|stage)(?!\p{L})/iu;

const spacedName = (key: string) => key.replace(/^\w+:/u, "").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/_+/gu, " ");
export const comesOfWork = (key: string): boolean => saysBilled(key) || RESULT.test(spacedName(key)) && !/(?:^|[^\p{L}])(?:codes?|types?|reasons?|ids?|no|class|category|art|grund)\s*$/iu.test(spacedName(key));

/** One number of the log: what each case, or each step of it, carries (NaN: nothing). */
interface Measured { id: string; label: string; result: boolean; score: boolean; values: Float64Array; /** Round LM-C202: `values` are by the quantity: the scrap of each part made, not of the order. */ by?: ByQuantity; /** Round LM-C207: what the steps came to: a repair is not made because the cost is high. */ paid?: boolean; /** Round LM-C214: the step whose times the values are, and those it goes round with. */ rounds?: string; round?: readonly number[]; /** Round LM-C220: the steps done once for each part of a case, where it is one of them. */ parts?: readonly number[]; }
/** Those of single steps: whose each is, at which place among the case's events, and of which step. */
interface OfSteps extends Measured { cases: Int32Array; events: Int32Array; steps: Int32Array; }

export interface Group { column: string; kind: "value" | "through"; /** By value: its words. */ labels: readonly string[]; /** Of each number: which value (-1: not compared). */ of: Int32Array; }

/** Round LM-C202: how much was made or ordered of each case, and the other numbers it is given: "Damaged pallets" beside "Pallets". */
interface Size { id: string; label: string; column: AmountColumn; values: Float64Array }
const quantitiesOf = (amounts: Pick<CaseAmounts, "columns"> | null | undefined): Size[] => (amounts?.columns ?? []).flatMap((column) => column.against || column.sides || column.running || comesOfWork(column.label) ? [] : [{ id: column.id, label: column.label, column, values: amountValues(column, { how: column.likely ?? "last" }) }]);
/** What comes of the work by the quantity, where it grows with it. */
function sized<T extends Measured>(measured: T, sizes: readonly Size[]): T {
  const by = measured.result && !measured.score ? byQuantity(measured.label, measured.values, sizes) : null;
  return by ? { ...measured, values: by.values, by } : measured;
}
/** The quantity of each step with a number: its own where it has one, else that of the case. */
function atSteps(traces: readonly Trace[], { column, id }: Size, { cases, events }: Pick<OfSteps, "cases" | "events">): Float64Array {
  const key = column.added ? id.slice("event:".length) : null;
  return numbersOf(Float64Array, cases, (index, at) => { const text = key === null ? "" : cellAt(traces[index].events[events[at]], key)?.trim(); return text ? Number(text) : column.last[index]; });
}

/** Round LM-C202: what is added up as a part of the quantity: "1.6% of the Quantity", "3.1 kWh per 100 of Quantity"; null where it does not grow with one. */
export function amountPerQuantity(amounts: Pick<CaseAmounts, "columns"> | null | undefined, amount: Pick<ChosenAmount, "id" | "label" | "values" | "step" | "difference">): string | null {
  if (amount.step !== undefined || amount.difference || !comesOfWork(amount.label) || SCORE.test(spacedName(amount.label))) return null;
  const by = byQuantity(amount.label, amount.values, quantitiesOf(amounts));
  if (!by) return null;
  let parts = 0, made = 0;
  for (let index = 0; index < by.parts.length; index++) if (!Number.isNaN(by.values[index])) { parts += by.parts[index]; made += by.quantities[index]; }
  return `${perFigure(amount.label, by.per)(by.per.scale * parts / made)}${perWords(by.per)}`;
}

/** What a number is held against: only columns of words, or of numbers that name or rank something. */
const compares = (entry: AttributeBreakdown): boolean => !entry.dates && !entry.list && entry.values.length > 1 && !entry.values[0].band && !entry.values[0].period && !entry.values[0].picked
  && (!entry.numeric || ORDERED.test(spacedName(entry.key)) || amountKind(entry.key) === null && !shareNamed(entry.key));

/** The numbers whose values go with others of the log's columns, those that come of the work first. */
export function* numberStandOutSlices(traces: readonly Trace[], columns: readonly AttributeBreakdown[], activities: readonly string[], runningSlices?: () => Slices<ArrayLike<number>>, timesSlices?: () => Slices<StepTimes[]>): Slices<NumberStandOut[]> {
  const size = traces.length, fewest = fewestOf(size), breakdowns = tellingColumns(columns), restated = new Set(columns.filter(({ restates }) => restates).map(({ level, key }) => `${level}:${key}`));
  if (size < 2 * fewest) return [];
  const ofCases: Measured[] = [], ofSteps: OfSteps[] = [], amounts = yield* amountsOfLogSlices(traces, activities), sizes = quantitiesOf(amounts);
  for (const column of amounts.columns) {
    const kind = amountKind(column.label), [level, key] = column.id.split(/:(.*)/su), paid = paidForSteps(traces, { level: level as "case" | "event", key }), result = paid || comesOfWork(column.label);
    if (column.against || column.sides || column.running || restated.has(column.id) || !kind && !result || kind === 2 && amounts.currencies.length > 1) continue;
    const measured = { id: column.id, label: column.label, result, paid, score: SCORE.test(spacedName(column.label)) };
    ofCases.push(sized({ ...measured, values: withoutUnset(column.label, amountValues(column, { how: column.likely ?? (result && column.added ? "added" : "last") })) }, sizes));
    if (column.added && column.id.startsWith("event:")) {
      const own = yield* stepNumbers(traces, column.id.slice("event:".length));
      if (own) ofSteps.push(sized({ ...measured, ...own }, sizes.filter(({ id }) => id !== column.id).map((size) => ({ ...size, values: atSteps(traces, size, own) }))));
    }
  }
  // Nobody adds up a rating or a percentage, so they are no amounts there.
  // Round LM-C201: nor a "csat", which no word calls a share: that Billing's chats are rated 2.3 and the others 3.9 was said nowhere.
  for (const entry of breakdowns) if (entry.numeric && (entry.level === "case" || entry.perCase) && (shareNamed(entry.key) || comesOfWork(entry.key)) && !ofCases.some(({ id }) => id === `${entry.level}:${entry.key}`)) {
    const valueOf = caseValues(traces, entry), score = SCORE.test(spacedName(entry.key));
    ofCases.push({ id: `${entry.level}:${entry.key}`, label: entry.key.replace(/^\w+:/u, ""), result: comesOfWork(entry.key), score, values: numbersOf(Float64Array, traces, (_, index) => givenNumber(valueOf(index)?.trim(), entry.unset)) });
    yield;
  }
  const first = (a: Measured, b: Measured) => Number(b.result) - Number(a.result);
  ofCases.sort(first); ofSteps.sort(first);
  // Round LM-C214: how often a case goes round is a number that comes of the work too.
  const rounds = roundsOf(timesSlices ? yield* timesSlices() : [], activities);
  // Round LM-C220: nor does an order do its steps more often because its fourth item was changed: it has four.
  const partsOf = rounds.length ? (yield* casePartSlices(traces))?.column : undefined;
  const looked = [...ofCases.slice(0, NUMBERS), ...ofSteps.slice(0, NUMBERS), ...rounds];
  if (!looked.length) return [];

  // What the cases are told apart by: a value each, one on a step, or whether they go through one.
  const entries = breakdowns.filter(compares), words = (entry: AttributeBreakdown) => entry.values.map(({ label }) => `${columnWords(entry.key)} “${label}”`);
  const whole: (Group & { late: boolean })[] = [], onSteps: Group[] = [];
  for (const entry of entries) if (entry.level === "case" || entry.perCase) {
    const nothing = entry.values.map(({ value }) => saysNothing(value)), of = rowsOfCases(traces, entry);
    whole.push({ column: `${entry.level}:${entry.key}`, kind: "value", labels: words(entry), of: numbersOf(Int32Array, of, (row) => row < 0 ? entry.more ? entry.values.length : -1 : nothing[row] ? -1 : row), late: givenAtTheEnd(traces, entry) });
    yield;
  }
  const varying = entries.filter((entry) => entry.level === "event" && !entry.perCase).map(({ key }) => key);
  if (!varying.includes("org:resource")) varying.unshift("org:resource");
  // Where each step has a number of its own, who did it is asked of that; and one step more adds to what a case comes to.
  if (looked.some((item) => item.result && !("steps" in item))) {
    onSteps.push(...yield* groupsOnSteps(traces, varying, activities, fewest));
    // Round LM-C202: that a shipment still under way has no "Invoiced" says nothing of the ones without it.
    const running = runningSlices ? yield* runningSlices() : null;
    if (running) for (const { kind, of } of onSteps) if (kind === "through") for (let index = 0; index < size; index++) if (of[index] === 0 && running[index] === RUNNING) of[index] = -1;
  }

  const began = new Float64Array(size);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) began[index] = Date.parse(traces[index].events[0]?.timestamp ?? ""); });
  const starts = startPeriods(began);
  const tests: { item: Measured; groups: readonly Group[]; caseOf: Int32Array | null; places: Float64Array }[] = [];
  let asked = 0;
  for (const item of looked) {
    yield;
    const own = "steps" in item ? item as OfSteps : null, places = placesOf(item.values, own?.steps ?? null);
    const groups = own ? yield* groupsOfSteps(traces, varying, own) : [...whole.filter(({ column, late }) => column !== item.id && !late), ...item.result && !ofSteps.some(({ id }) => id === item.id) ? item.rounds === undefined ? onSteps : onSteps.filter((group) => besideRound(group, item) && group.column.split("\u0000")[0] !== partsOf) : []];
    for (const group of groups) asked += compared(group, places, fewest);
    tests.push({ item, groups, caseOf: own?.cases ?? null, places });
  }
  const errors = errorsAmong(asked), told: (NumberStandOut & { from: Measured })[] = [];
  for (const { item, groups, caseOf, places } of tests) {
    const found: { group: Group; value: number; gap: number }[] = [];
    // Round LM-C208: what the steps came to is told by what each adds, not step by step.
    const adds = item.paid && !caseOf && !item.by ? yield* stepsAddSlices(traces, item.values, activities.length, fewest) : null;
    if (adds) {
      const ids = numbersHeld(traces, item.values, adds[0].step);
      told.push({ id: item.id, name: item.label, result: true, label: `going through “${activities[adds[0].step]}”`, kind: "adds", adds: adds.map(({ step, ...one }) => ({ name: activities[step], ...one })), steps: false, times: adds[0].cases, figure: adds[0].amount, others: 0, othersFigure: 0, mean: false, ids, from: item });
    }
    let givenBy: ReadonlySet<number> | null = null;
    for (const group of groups) {
      yield;
      if (adds && group.kind === "through") continue;
      // Round LM-C206: a surgery is not made because the bill is high: that is what it adds to it.
      if (group.kind === "through" && !item.paid && setsApart(item.by?.parts ?? item.values, group.of) && !(item.score && (givenBy ??= stepsBeforeGiven(traces, item.values, activities.length)).has(Number(group.column.slice("step\u0000".length))))) continue;
      let left: Int32Array | null = null;
      // The value furthest from the others, and one more of the column that stands out without it as well.
      for (let turn = 0; turn < OF_COLUMN; turn++) {
        const of: Int32Array = left ?? group.of, [best] = furthest(of, group, places, caseOf, errors, fewest);
        if (!best) break;
        // Round LM-C207: that horses weigh more than dogs, and a truck carries more than a van, is what those are. What accidents cost beside other claims is not known by their name.
        if (item.result || group.kind !== "value" || amountKind(item.label) === 2 || !setsApart(item.values, of.map((value) => value < 0 ? -1 : Number(value === best.value)), OF_ITSELF)) found.push({ group, ...best });
        left = of.map((value) => value === best.value ? -1 : value);
      }
    }
    if (!found.length) continue;
    const stride = Math.max(1, Math.ceil(places.length / STANDING_TIMES)), kept = Array.from({ length: places.length }, (_, at) => at).filter((at) => at % stride === 0 && !Number.isNaN(places[at]));
    const sampled = Float64Array.from(kept, (at) => places[at]), columnsRead = new Map<Group, Int32Array>();
    const standing = ({ group, value }: (typeof found)[number]): Standing => { let values = columnsRead.get(group); if (!values) columnsRead.set(group, values = Int32Array.from(kept, (at) => group.of[at])); return { column: group.column, values, value }; };
    const out = yield* standIns(found, sampled, standing), months = Int32Array.from(kept, (at) => starts[caseOf ? caseOf[at] : at]);
    // Round LM-C207: "Repaired" and "Paid" are the same cases, and one finding.
    const through: Int32Array[] = [];
    for (const one of found.filter((other) => !out.has(other)).sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap))) {
      const { group, value, gap } = one, read = standing(one).values;
      yield;
      if (onlyOtherMonths(sampled, read.map((other) => other < 0 ? -1 : Number(other === value)), months)) continue;
      if (group.kind === "through") { if (through.some((other) => sameCases(other, group.of))) continue; through.push(group.of); }
      const figures = figuresOf(item, group.of, value);
      // Those accepted are all but those refused: told of the ones that lie further apart.
      const mirrored = figures && told.some((other) => other.from === item && Math.sign(other.figure - other.othersFigure) !== Math.sign(gap) && (other.times + figures.times) >= 0.95 * (figures.times + figures.others) && (other.times + figures.times) <= 1.05 * (figures.times + figures.others));
      if (figures && !mirrored && Math.sign(figures.figure - figures.othersFigure) === Math.sign(gap)) told.push({ id: item.id, name: item.label, result: item.result, label: group.labels[value], kind: group.kind, steps: caseOf !== null, ...figures, ...(item.by ? { per: item.by.per } : {}), ...(item.rounds === undefined ? {} : { rounds: item.rounds }), ids: casesWith(group.of, value, item.values, caseOf), from: item });
    }
  }
  // One number said twice, by its case and by its steps or in another unit, is one finding.
  const once: typeof told = [];
  // Round LM-C202: a carrier that is a column and who did four of the steps is one finding, not five.
  const same = (a: NumberStandOut, b: NumberStandOut) => a.id === b.id && a.steps === b.steps && a.times === b.times && a.others === b.others && a.figure === b.figure && a.othersFigure === b.othersFigure;
  for (const item of told) { if (!once.some((other) => same(other, item) || other.from !== item.from && other.label === item.label && (other.id === item.id || !other.steps && !item.steps && alike(other.from.values, item.from.values)))) once.push(item); yield; }
  const byFigure = (item: NumberStandOut) => Math.abs(Math.log(Math.max(1e-9, item.figure) / Math.max(1e-9, item.othersFigure)));
  const results = once.filter(({ result }) => result), given = once.filter(({ result }) => !result).sort((a, b) => byFigure(b) - byFigure(a)).slice(0, GIVEN);
  // Each number's first finding before the second of any.
  const turn = new Map(results.map((item) => [item, results.filter(({ id }) => id === item.id).indexOf(item)]));
  return [...results.sort((a, b) => turn.get(a)! - turn.get(b)!), ...given].slice(0, TOLD).map(({ from: _from, ...item }) => item);
}

/** Round LM-C201: a number the cases of two groups carry: how many of each do, and what those typically have. */
export interface NumberBeside { id: string; name: string; result: boolean; mean: boolean; per?: PerQuantity; cases: readonly [number, number]; figures: readonly [number, number]; /** The two differ beyond chance, and by enough to be told. */ notable: boolean; /** Round LM-C214: the number is how many times a case does this step, one of those of the round. */ rounds?: string; round?: readonly number[]; }

/** Round LM-C214: how often a case goes round goes with who began it, and with what other steps are done with; that the first of six was of another kind than the later ones says nothing of the six. */
const besideRound = ({ column, kind }: Group, { round = [], parts = [] }: Measured): boolean => { const [key, step] = column.split("\u0000"); return kind === "value" && !parts.includes(Number(step)) && (key === "org:resource" || !round.includes(Number(step))); };
/** Round LM-C214: how often cases go round, as a number that comes of the work. */
const roundsOf = (times: readonly StepTimes[], activities: readonly string[]): Measured[] => times.map(({ step, times: values, round, parts }) => ({ id: `rounds:${step}`, label: `Times “${activities[step]}”`, result: true, score: false, values, rounds: activities[step], round, parts }));

/**
 * Round LM-C201: whoever kept the batches of Line 3 read that they take as long as the others, and not that they lose two
 * and a half times as much: Compare told of a number only once it was picked to be added up. Every number of the two groups
 * (`sides`: 1 and 2) side by side, those that come of the work first; `by` is the column the groups are told apart by.
 */
export function* numbersBesideSlices({ amounts, columns }: Pick<FlatCases, "amounts" | "columns" | "ids">, sides: Uint8Array, by: string | null, rounds: readonly StepTimes[] = [], names: readonly string[] = []): Slices<NumberBeside[]> {
  const looked: Measured[] = [], sizes = quantitiesOf(amounts);
  for (const column of amounts?.columns ?? []) {
    const kind = amountKind(column.label), result = comesOfWork(column.label);
    if (column.against || column.sides || column.running || column.id === by || kind === null && !result || kind === 2 && amounts!.currencies.length > 1) continue;
    looked.push(sized({ id: column.id, label: column.label, result, score: SCORE.test(spacedName(column.label)), values: withoutUnset(column.label, amountValues(column, { how: column.likely ?? (result && column.added ? "added" : "last") })) }, sizes));
  }
  // A rating is no amount, and one of the columns with a few values.
  for (const [id, { label, values, of, tells }] of columns ?? []) {
    if (!tells || id === by || looked.some((other) => other.id === id) || !shareNamed(label) && !comesOfWork(label) || !values.every((value) => saysNothing(value) || Number.isFinite(Number(value)))) continue;
    const numbers = values.map((value) => saysNothing(value) ? NaN : Number(value));
    looked.push({ id, label: label.replace(/^\w+:/u, ""), result: comesOfWork(label), score: SCORE.test(spacedName(label)), values: withoutUnset(label, Float64Array.from(of, (place) => place === NO_VALUE ? NaN : numbers[place])) });
  }
  // Then amounts and quantities, then the other numbers ("Seats"), as they come.
  looked.sort((a, b) => Number(b.result) - Number(a.result) || (amountKind(b.label) ? 1 : 0) - (amountKind(a.label) ? 1 : 0));
  looked.push(...roundsOf(rounds, names));
  const group: Group = { column: "", kind: "through", labels: ["", ""], of: Int32Array.from(sides, (side) => side === 1 ? 1 : side === 2 ? 0 : -1) };
  const counts = [0, 0], errors = errorsAmong(looked.length), out: (NumberBeside & { from: Measured })[] = [];
  for (const side of sides) if (side) counts[side - 1]++;
  const fewest = fewestOf(counts[0] + counts[1]);
  for (const item of looked) {
    yield;
    // The groups' own cases only: of three plants the third has no place among the two compared.
    const values = item.values.map((value, index) => sides[index] ? value : NaN), figures = figuresBeside({ ...item, values }, group.of, 1);
    if (!figures.times || !figures.others) continue;
    const [found] = figures.telling ? furthest(group.of, group, placesOf(values, null), null, errors, fewest) : [];
    const notable = found !== undefined && Math.sign(found.gap) === Math.sign(figures.figure - figures.othersFigure);
    // The waste in kilograms and in euros is one finding.
    out.push({ id: item.id, name: item.label, result: item.result, mean: figures.mean, ...(item.by ? { per: item.by.per } : {}), cases: [figures.times, figures.others], figures: [figures.figure, figures.othersFigure], notable: notable && !out.some((other) => other.notable && alike(other.from.values, item.values)), ...(item.rounds === undefined ? {} : { rounds: item.rounds, round: item.round }), from: item });
  }
  return out.map(({ from: _from, ...item }) => item);
}

/** "They have higher Waste: typically 7.3 kg, the cases the filters leave out 2.85 kg." */
export function numberBesideSentence({ name: label, mean, per, figures: [figure, othersFigure], rounds }: NumberBeside, others: string): (string | { b: string })[] {
  if (rounds !== undefined) return ["They do ", { b: `“${rounds}” ${figure > othersFigure ? "more" : "less"} often` }, `: ${roundsWords(figure)} on average, ${others} ${roundsWords(othersFigure)}.`];
  const item = { name: label, mean, per, figure, othersFigure }, { name, typical, others: theirs } = numberFigures(item);
  return ["They have ", { b: higher(item, name) }, `: ${typical}, ${others} ${theirs}.`];
}

/** "typically 6, the others 2". */
export function numbersBesideWords({ name, mean, per, figures: [figure, othersFigure] }: NumberBeside, others: string): string {
  const { typical, others: theirs } = numberFigures({ name, mean, per, figure, othersFigure });
  return `${typical}, ${others} ${theirs}`;
}

/** Each number a step carries, where the case's steps have their own. */
function* stepNumbers(traces: readonly Trace[], key: string): Slices<Omit<OfSteps, keyof Omit<Measured, "values">> | null> {
  const cases: number[] = [], events: number[] = [], steps: number[] = [], values: number[] = [], own = eventNumbers(traces, key, (cells) => { const text = cells[key]?.trim(); return text ? Number(text) : NaN; });
  yield* inChunks(traces.length, (from, to) => { for (let index = from; index < to && values.length <= MOST_READ; index++) { let at = 0; own(index, (value, step) => { if (Number.isFinite(value)) { cases.push(index); events.push(at); steps.push(step); values.push(value); } at++; }); } });
  return values.length && values.length <= MOST_READ ? { cases: Int32Array.from(cases), events: Int32Array.from(events), steps: Int32Array.from(steps), values: Float64Array.from(values) } : null;
}

/** Each number's place among all (0 to 1); `steps`: among those of the same step, as a rough cut wastes more than a fine one. */
function placesOf(values: Float64Array, steps: Int32Array | null): Float64Array {
  const out = new Float64Array(values.length).fill(NaN), by = new Map<number, number[]>();
  for (let at = 0; at < values.length; at++) if (!Number.isNaN(values[at])) { const step = steps ? steps[at] : 0, own = by.get(step); if (own) own.push(at); else by.set(step, [at]); }
  for (const own of by.values()) shareRanks(Float64Array.from(own, (at) => values[at])).forEach((place, at) => { out[own[at]] = place; });
  return out;
}

/** A column's values numbered as they come, up to VALUES of them; the texts after that are the others. */
class Numbered {
  readonly labels: string[] = [];
  private readonly known = new Map<string, number>();
  constructor(private readonly word: (value: string) => string) {}
  of(text: string | null | undefined): number {
    if (!text || saysNothing(text)) return -1;
    let place = this.known.get(text);
    if (place === undefined) { this.known.set(text, place = this.known.size); if (place < 4 * VALUES) this.labels.push(this.word(text)); }
    return Math.min(place, 4 * VALUES);
  }
  /** Fewer values than a list of names or numbers has. */
  get few(): boolean { return this.known.size > 1 && this.known.size <= 4 * VALUES; }
}
const cellOf = (event: Trace["events"][number], key: string) => cellAt(event, key) || (key === "org:resource" ? event.resource : undefined);

/** Of each case, who did a step or what it was done with, the first time; and whether it goes through the step. */
function* groupsOnSteps(traces: readonly Trace[], keys: readonly string[], activities: readonly string[], fewest: number): Slices<Group[]> {
  const size = traces.length, came = activities.map(() => 0), met = new Int32Array(activities.length).fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (const { activity } of traces[index].events) if (met[activity] !== index) { met[activity] = index; came[activity]++; } });
  const often = [...came.keys()].filter((step) => came[step] >= 2 * fewest).sort((a, b) => came[b] - came[a]).slice(0, STEPS), parting = [...came.keys()].filter((step) => came[step] >= fewest && size - came[step] >= fewest).slice(0, 2 * STEPS);
  const place = new Map(often.map((step, at) => [step, at])), values = often.flatMap((step) => keys.map((key) => ({ key, step, read: new Numbered((value) => `${columnWords(key)} “${value}” on “${activities[step]}”`), of: new Int32Array(size).fill(-1) })));
  const through = parting.map(() => new Int32Array(size)), partingAt = new Map(parting.map((step, at) => [step, at]));
  met.fill(-1);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) for (const event of traces[index].events) {
    if (met[event.activity] === index) continue;
    met[event.activity] = index;
    const at = place.get(event.activity), parts = partingAt.get(event.activity);
    if (parts !== undefined) through[parts][index] = 1;
    if (at !== undefined) keys.forEach((key, column) => { const one = values[at * keys.length + column]; one.of[index] = one.read.of(cellOf(event, key)); });
  } });
  return [...values.filter(({ read }) => read.few).map(({ key, step, read, of }): Group => ({ column: `${key}\u0000${step}`, kind: "value", labels: read.labels, of })),
    // Of a step the cases with it are told (value 1); those without are the others.
    ...parting.map((step, at): Group => ({ column: `step\u0000${step}`, kind: "through", labels: ["", `going through “${activities[step]}”`], of: through[at] }))];
}

/** What each single step was done with, and by whom. */
function* groupsOfSteps(traces: readonly Trace[], keys: readonly string[], { id, cases, events }: OfSteps): Slices<Group[]> {
  const groups: Group[] = [];
  for (const key of keys) {
    if (id === `event:${key}`) continue;
    const read = new Numbered((value) => `${columnWords(key)} “${value}”`), of = new Int32Array(cases.length);
    yield* inChunks(cases.length, (from, to) => { for (let at = from; at < to; at++) of[at] = read.of(cellOf(traces[cases[at]].events[events[at]], key)); });
    if (read.few) groups.push({ column: key, kind: "value", labels: read.labels, of });
  }
  return groups;
}

/** How many of a column's values have enough numbers on both sides to be compared. */
function compared({ of, labels, kind }: Group, places: Float64Array, fewest: number): number {
  const counts = new Int32Array(labels.length);
  let all = 0;
  for (let at = 0; at < of.length; at++) if (of[at] >= 0 && !Number.isNaN(places[at])) { all++; if (of[at] < counts.length) counts[of[at]]++; }
  return counts.reduce((sum, count, value) => sum + Number((kind === "value" || value === 1) && count >= fewest && all - count >= fewest), 0);
}

/**
 * The value whose numbers lie furthest from the others', first; none where all lie within chance. What several steps of one
 * case carry goes together: the error is that of the cases, not of so many numbers.
 */
export function furthest(of: Int32Array, { labels, kind }: Group, places: Float64Array, caseOf: Int32Array | null, errors: number, fewest: number): { value: number; gap: number }[] {
  const values = labels.length, counts = new Float64Array(values + 1), sums = new Float64Array(values + 1), found: { value: number; gap: number; count: number }[] = [];
  let all = 0, total = 0;
  for (let at = 0; at < of.length; at++) { const value = of[at]; if (value < 0 || Number.isNaN(places[at])) continue; const own = Math.min(value, values); counts[own]++; sums[own] += places[at]; all++; total += places[at]; }
  const middle = total / all, variances = new Float64Array(values + 1), asked = new Uint8Array(values + 1);
  for (let value = 0; value < values; value++) {
    const count = counts[value], rest = all - count;
    // Of cases with and without a step those with it are named, whichever are the rarer.
    if (count < fewest || rest < fewest || kind === "through" && value !== 1) continue;
    const gap = sums[value] / count - (total - sums[value]) / rest;
    if (Math.abs(gap) < PLACES || Math.abs(gap) < errors * 0.2 / Math.sqrt(Math.min(count, rest))) continue;
    asked[value] = 1;
  }
  if (!asked.includes(1)) return [];
  // Round TD: how far each case is off, for all values in one pass: a pass through a million rows for each of them was a quarter of what a helper thread did for a wide export. Most cases
  // have none of a value, and are off it by what they sum up to alone: so all are taken together first, and those with the value put right.
  const ownTimes = new Float64Array(values + 1), ownSums = new Float64Array(values + 1), met: number[] = [], means = sums.map((sum, value) => sum / counts[value] - middle), others = sums.map((sum, value) => (total - sum) / (all - counts[value]) - middle);
  let spread = 0, squares = 0, mixed = 0, sizes = 0, times = 0, sum = 0;
  const close = () => {
    squares += sum * sum; mixed += sum * times; sizes += times * times;
    for (const value of met) {
      if (asked[value]) { const count = counts[value], rest = all - count, alone = (sum - times * others[value]) / rest; variances[value] += ((ownSums[value] - ownTimes[value] * means[value]) / count - (sum - ownSums[value] - (times - ownTimes[value]) * others[value]) / rest) ** 2 - alone * alone; }
      ownTimes[value] = ownSums[value] = 0;
    }
    met.length = times = sum = 0;
  };
  for (let at = 0, index = -1; at < of.length; at++) {
    if (of[at] < 0 || Number.isNaN(places[at])) continue;
    const own = Math.min(of[at], values), off = places[at] - middle, next = caseOf ? caseOf[at] : at;
    // The rows of a case stand together.
    if (next !== index) { close(); index = next; }
    if (!ownTimes[own]) met.push(own);
    ownTimes[own]++; ownSums[own] += off; times++; sum += off; spread += off * off / all;
  }
  close();
  for (let value = 0; value < values; value++) if (asked[value]) {
    const count = counts[value], rest = all - count, gap = means[value] - others[value];
    // A dozen that happen to lie close together say little of how far such a dozen strays: no less than as many of all would.
    const variance = Math.max(variances[value] + (squares - 2 * others[value] * mixed + others[value] ** 2 * sizes) / rest ** 2, spread * (1 / count + 1 / rest));
    if (variance > 0 && Math.abs(gap) >= errors * Math.sqrt(variance)) found.push({ value, gap, count });
  }
  // Of two that lie as far apart (night and day), the rarer one is told.
  return found.sort((a, b) => Math.abs(Math.abs(b.gap) - Math.abs(a.gap)) > 0.02 ? Math.abs(b.gap) - Math.abs(a.gap) : a.count - b.count);
}

/** Whether (nearly) the same cases go through two steps. */
function sameCases(a: Int32Array, b: Int32Array): boolean {
  let both = 0, either = 0;
  for (let at = 0; at < a.length; at++) if (a[at] >= 0 && b[at] >= 0 && a[at] + b[at] > 0) { either++; both += a[at] * b[at]; }
  return both >= 0.95 * either;
}

/** Round LM-C202: a repair is made from 8 defects on, and damage reported where there is any: that those cases have more of it is what the step is for. */
function setsApart(values: Float64Array, of: Int32Array, most = 0.8): boolean {
  const sides = [0, 1].map((side) => inOrder(values.filter((value, at) => of[at] === side && !Number.isNaN(value)))), [rest, own] = sides;
  if (!own.length || !rest.length) return false;
  const at = (list: Float64Array, share: number) => list[Math.floor(share * (list.length - 1))];
  // Some that have as much of it are still on their way to the step.
  return at(own, 0.02) > at(rest, most) || at(own, 0.98) < at(rest, 1 - most);
}
/** The part of the others' numbers that all of a value's must lie beyond to say only what the value is. */
const OF_ITSELF = 0.98;

/**
 * Round LM-C210: that nobody came to the appointment is why the tenant gives one star, though no other case has so few: the
 * rating is given at "Rated by tenant", after it. The steps that come before the one at which a number is given, which is
 * the step (nearly) all cases with the number go through and hardly any other does; none where there is no such step.
 */
function stepsBeforeGiven(traces: readonly Trace[], values: Float64Array, steps: number): ReadonlySet<number> {
  const come = new Uint32Array(steps), given = new Uint32Array(steps), first = new Int32Array(steps).fill(-1), met = new Int32Array(steps).fill(-1);
  let numbers = 0;
  traces.forEach(({ events }, index) => {
    const has = !Number.isNaN(values[index]);
    if (has) numbers++;
    for (const { activity } of events) if (met[activity] !== index) { met[activity] = index; come[activity]++; if (has) given[activity]++; }
  });
  const at = come.findIndex((cases, step) => cases < SAME_CASES * traces.length && given[step] >= SAME_CASES * Math.max(numbers, cases));
  if (at < 0) return new Set();
  const both = new Uint32Array(steps), before = new Uint32Array(steps);
  traces.forEach(({ events }, index) => {
    if (Number.isNaN(values[index])) return;
    const until = events.findIndex(({ activity }) => activity === at);
    if (until < 0) return;
    events.forEach(({ activity }, place) => { if (first[activity] !== index) { first[activity] = index; both[activity]++; if (place < until) before[activity]++; } });
  });
  return new Set([...both.keys()].filter((step) => step !== at && both[step] > 0 && before[step] >= SAME_CASES * both[step]));
}
const SAME_CASES = 0.95;

/** What those with the value typically carry and what the others do; null where the two are too close to be told. */
function figuresOf(measured: Measured, of: Int32Array, value: number): Figures | null {
  const figures = figuresBeside(measured, of, value);
  return figures.telling ? figures : null;
}
type Figures = Pick<NumberStandOut, "times" | "figure" | "others" | "othersFigure" | "mean">;
/** The same whether or not they are far enough apart (`telling`). */
function figuresBeside({ values, score, by, label }: Measured, of: Int32Array, value: number): Figures & { telling: boolean } {
  const own: number[] = [], rest: number[] = [], kinds = new Set<number>();
  let whole = true;
  for (let at = 0; at < of.length; at++) {
    if (of[at] < 0 || Number.isNaN(values[at])) continue;
    (of[at] === value ? own : rest).push(values[at]);
    const counted = by ? by.parts[at] : values[at];
    if (kinds.size <= FEW_NUMBERS) { kinds.add(counted); whole &&= Number.isInteger(counted); }
  }
  const average = (list: readonly number[]) => list.reduce((sum, one) => sum + one, 0) / list.length, middle = (list: readonly number[]) => middleOf(inOrder(Float64Array.from(list)));
  let mean = whole && kinds.size <= FEW_NUMBERS, figure = mean ? average(own) : middle(own), othersFigure = mean ? average(rest) : middle(rest);
  // Round LM-C202: of the quantity of them all, not each order's share alike; also where half of the orders have no scrap.
  if (by && (mean || !figure || !othersFigure)) {
    mean = true;
    const sums = [0, 0, 0, 0];
    for (let at = 0; at < of.length; at++) if (of[at] >= 0 && !Number.isNaN(values[at])) { const side = of[at] === value ? 0 : 2; sums[side] += by.parts[at]; sums[side + 1] += by.quantities[at]; }
    [figure, othersFigure] = [by.per.scale * sums[0] / sums[1], by.per.scale * sums[2] / sums[3]];
  }
  const most = Math.max(Math.abs(figure), Math.abs(othersFigure));
  const say = by ? perFigure(label, by.per) : numberWords("", mean);
  return { times: own.length, figure, others: rest.length, othersFigure, mean, telling: Math.abs(figure - othersFigure) >= (score ? SCORES_APART : APART) * most && say(figure) !== say(othersFigure) };
}

function casesWith(of: Int32Array, value: number, values: Float64Array, caseOf: Int32Array | null): Int32Array {
  const ids: number[] = [];
  for (let at = 0; at < of.length; at++) if (of[at] === value && !Number.isNaN(values[at])) { const index = caseOf ? caseOf[at] : at; if (ids[ids.length - 1] !== index) ids.push(index); }
  return Int32Array.from(ids);
}

/** The cases with a number that go through a step. */
const numbersHeld = (traces: readonly Trace[], values: Float64Array, step: number): Int32Array =>
  Int32Array.from(Array.from(values, (value, index) => Number.isNaN(value) || !traces[index].events.some(({ activity }) => activity === step) ? -1 : index).filter((index) => index >= 0));

/** Whether two numbers put the cases in (nearly) the same order. */
function alike(a: Float64Array, b: Float64Array): boolean {
  let both: number[] = [];
  for (let at = 0; at < a.length; at++) if (!Number.isNaN(a[at]) && !Number.isNaN(b[at])) both.push(at);
  // Round OZ: every so many of them say it as well: 600,000 were put in order twice, 0.4 s of a page standing still.
  const stride = Math.floor(both.length / MOST_ALIKE);
  if (stride > 1) both = both.filter((_, place) => place % stride === 0);
  if (both.length < 10) return false;
  const one = shareRanks(Float64Array.from(both, (at) => a[at])), other = shareRanks(Float64Array.from(both, (at) => b[at]));
  let across = 0, own = 0, others = 0;
  for (let at = 0; at < one.length; at++) { across += (one[at] - 0.5) * (other[at] - 0.5); own += (one[at] - 0.5) ** 2; others += (other[at] - 0.5) ** 2; }
  return own > 0 && others > 0 && Math.abs(across) >= ALIKE * Math.sqrt(own * others);
}

/** An average of small whole numbers has one figure after the point: "1.5 pieces", not "1.48". */
const numberWords = (label: string, mean: boolean): (value: number) => string => mean ? (value) => amountText(Math.abs(value) >= 100 ? Math.round(value) : Math.round(value * 10) / 10).replace(/(\.\d)0$/u, "$1") : amountTextOf(label);

/** What is not counted by the piece, or already is many: "higher Waste", "lower Rejects", but "a higher Order value". */
const NO_ARTICLE = /(?:s|s \p{L}+ed|waste|wastage|scrap|loss|shrinkage|spoilage|rework|downtime|consumption|co2|feedback|quality|satisfaction)$/iu;

type Told = Pick<NumberStandOut, "name" | "figure" | "othersFigure" | "mean" | "per">;
/** A number's name without its unit, and what writes a figure of it. */
function wordsFor({ name: label, mean, per }: Pick<Told, "name" | "mean" | "per">): { name: string; say: (value: number) => string } {
  const { name, say } = namedWithUnit(label), words = numberWords(label, mean);
  return { name, say: per ? perFigure(label, per) : (value) => say(words(value)) };
}

/** "Waste", "7.3 kg" and "2.85 kg": a row of the two groups. */
export function numberRow({ figures, ...item }: Pick<NumberBeside, "name" | "mean" | "figures" | "per">): [string, string, string] {
  const { name, say } = wordsFor(item);
  return [item.per ? perName(name, item.per) : name, say(figures[0]), say(figures[1])];
}
/** The same name in a workbook, where the column keeps its unit. */
export const numberInSheet = ({ name, per }: Pick<Told, "name" | "per">): string => !per ? name : per.share ? `${name}, % of ${per.of}` : perName(name, per);

/** "Waste", and its two figures with their unit: "typically 8.2 kg" and "3.3 kg"; "typically 6.4% of the Quantity" and "2.1%". */
export function numberFigures(item: Told): { name: string; typical: string; others: string } {
  const { name, say } = wordsFor(item);
  return { name, typical: `${item.mean ? "on average" : "typically"} ${say(item.figure)}${item.per ? perWords(item.per) : ""}`, others: say(item.othersFigure) };
}

/** "**“Part ordered” adds about 120 EUR** to the Cost of a case, “Second repair” 80 EUR and “Repaired” 62 EUR": two figures of each, as they are averages. */
function addsWords(item: NumberStandOut, most: number, times: boolean): (string | { b: string })[] {
  const { name, say } = wordsFor(item), adds = item.adds!, shown = adds.slice(0, adds.length > most ? most - 1 : most), more = adds.length - shown.length;
  const about = (amount: number) => say(Number(amount.toPrecision(2))), held = ({ each, cases }: (typeof adds)[number]) => `${each ? " each time" : ""}${times ? ` (${cases.toLocaleString("en-US")} cases)` : ""}`;
  return [{ b: `“${shown[0].name}” adds about ${about(shown[0].amount)}` }, `${held(shown[0])} to the ${name} of a case`,
    ...shown.slice(1).map((one, at) => `${!more && at === shown.length - 2 ? at ? " and" : ", and" : ","} “${one.name}” ${about(one.amount)}${held(one)}`), ...(more ? [` and ${more} more steps less`] : [])];
}

const higher = ({ figure, othersFigure }: Pick<Told, "figure" | "othersFigure">, name: string) => `${NO_ARTICLE.test(name) ? "" : "a "}${figure > othersFigure ? "higher" : "lower"} ${name}`;

/** Round LM-C214: "5.4 times": how often a case does a step, on average. */
const roundsWords = (value: number): string => { const said = numberWords("", true)(value); return said === "1" ? "once" : `${said} times`; };
/** "do “Proof uploaded” more often: 5.4 times on average, the others 3.4 times". */
export const roundsDeed = ({ rounds, figure, othersFigure }: Pick<NumberStandOut, "rounds" | "figure" | "othersFigure">): string => `do “${rounds}” ${figure > othersFigure ? "more" : "less"} often: ${roundsWords(figure)} on average, the others ${roundsWords(othersFigure)}`;

/** "**Line “Line 3”**: higher Waste, typically 7.3 kg (503 cases), the others 2.85 kg (997)": one of a list, as the durations are told. */
export function numberLine(item: NumberStandOut): (string | { b: string })[] {
  if (item.kind === "adds") return addsWords(item, 5, true);
  if (item.rounds !== undefined) return [{ b: item.label }, `: “${item.rounds}” ${roundsWords(item.figure)} a case on average (${item.times.toLocaleString("en-US")} cases), the others ${roundsWords(item.othersFigure)} (${item.others.toLocaleString("en-US")})`];
  const { name, typical, others } = numberFigures(item), label = item.kind === "through" ? item.label.charAt(0).toUpperCase() + item.label.slice(1) : item.label;
  return [{ b: label }, `: ${higher(item, name)}, ${typical} (${item.times.toLocaleString("en-US")} ${item.steps ? "steps" : "cases"}), the others ${others} (${item.others.toLocaleString("en-US")})`];
}

/** "Cases with **Line “Line 3”** have higher Waste: typically 8.2 kg, the others 3.3 kg." */
export function numberSentence(item: NumberStandOut): (string | { b: string })[] {
  if (item.kind === "adds") return [...addsWords(item, 4, false), "."];
  if (item.rounds !== undefined) return ["Cases with ", { b: item.label }, ` ${roundsDeed(item)}.`];
  const { name, typical, others } = numberFigures(item);
  return [item.kind === "through" ? "Cases " : item.steps ? "Steps with " : "Cases with ", { b: item.label }, ` have ${higher(item, name)}: ${typical}, the others ${others}.`];
}

export function numberStandOutTable(items: readonly NumberStandOut[]): SheetTable {
  return {
    name: "Numbers by value",
    columns: [{ header: "Number" }, { header: "With" }, { header: "Compared" }, { header: "Counted", kind: "count" }, { header: "Figure" }, { header: "Theirs" }, { header: "Others", kind: "count" }, { header: "The others'" }],
    rows: items.flatMap((item): (string | number | null)[][] => item.adds ? item.adds.map(({ name, amount, each, cases }) => [numberInSheet(item), `going through “${name}”`, "cases", cases, each ? "adds each time" : "adds", Number(amount.toPrecision(6)), null, null]) : [[numberInSheet(item), item.label, item.steps ? "steps" : "cases", item.times, item.mean ? "average" : "median", Number(item.figure.toPrecision(6)), item.others, Number(item.othersFigure.toPrecision(6))]]),
  };
}
