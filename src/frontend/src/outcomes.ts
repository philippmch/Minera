// Round LM-C117: which values go with how the cases turn out.
//
// Referred candidates are hired four times as often as the others, orders from one plant are reworked twice as often: the
// Event log said which values go with longer cases and longer waits, and what comes of them only when two groups were
// picked on the Compare view. Each value of each column that tells the cases apart is held here against the cases with
// another value of that column, by the share of the cases that go through each step. Where cases end differs most in what
// they came to, so the steps they end with are told before the others.
//
// A column that says what came of a case ("Outcome", or any whose value alone decides the ending) explains nothing, and a
// value that merely stands in for one already told ("Recruiter Kim", who has the referrals) is left out.
// Round LM-C118: a case that has long been at a step most cases go on from is over too. Of a shop's returns 45% ended with
// the refund and the others with the parcel back on the shelf: only the latter were counted.
import { saysNothing, tellingColumns, type AttributeBreakdown, type AttributeValueRow } from "./attribute-breakdown";
import { saysOutcome } from "./case-columns";
import { columnGrouping } from "./case-groups";
import { RUNNING as OPEN } from "./case-target";
import { errorsAmong } from "./chance";
import { sharesApart } from "./compare";
import type { LogCases } from "./over-time";
import { shareText } from "./share-words";
import { inChunks, type Slices } from "./slices";
import { firstTwin, twinWords } from "./step-twins";
import type { SheetTable } from "./sheet-export";
import type { Trace } from "./types";

export interface OutcomeStandOut {
  key: string;
  level: "case" | "event";
  /** The value's row, as a Keep sends it. */
  row: AttributeValueRow;
  /** "Source “Employee referral”". */
  label: string;
  step: number;
  /** Cases with the value that no longer run, and those of them that go through the step. */
  cases: number;
  held: number;
  /** The same of the cases with another value of the column. */
  others: number;
  othersHeld: number;
  /** The step before it that the same cases go through ("Return refused" for "Customer informed"). */
  twin?: number;
  /** Round LM-C118: further values of the column whose cases go through the step more, or less, often too. */
  more?: readonly { row: AttributeValueRow; label: string; cases: number; held: number }[];
  /** Other columns whose value stands for the same cases ("Region North" for "Office Oslo"). */
  also?: string[];
}

/** Cases a value and a step need, and steps and columns read at most. */
const FEWEST = 30, HOLDERS = 20, MOST_STEPS = 200, MOST_COLUMNS = 60;
/** Cases end with a step when this share of them does. */
const ENDS = 0.02;
/** A value whose cases (nearly) all go through a step the others (nearly) never do decides it: that is how the process is laid out. */
const ALWAYS = 0.98, NEVER = 0.02;
/** How much more often a value's cases may still run than the others': what comes of them is not known yet. */
const RUNNING = 0.1;
/** What must be left of a difference without the cases of those told before it. */
const LEFT = 0.5;
/** Further values named on a line. */
const MORE = 3;

/** Five points or more, and a quarter more or fewer of those that do it, or do not. */
const wide = (a: number, b: number) => { const gap = Math.abs(a - b); return gap >= 0.05 && gap >= 0.25 * Math.min(a, b, 1 - a, 1 - b); };

export function* outcomeStandOutSlices(traces: readonly Trace[], { table, running }: Pick<LogCases, "table" | "running">, breakdowns: readonly AttributeBreakdown[], limit = 5): Slices<OutcomeStandOut[]> {
  const { names, offsets, steps } = table, size = traces.length, width = names.length;
  let finished = 0;
  const through = new Int32Array(width), last = new Int32Array(width), seen = new Int32Array(width);
  yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) {
    if (running[index] === OPEN || offsets[index] === offsets[index + 1]) continue;
    finished++;
    last[steps[offsets[index + 1] - 1]]++;
    for (let at = offsets[index]; at < offsets[index + 1]; at++) if (seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; through[steps[at]]++; }
  } });
  if (finished < 2 * FEWEST) return [];
  const endings = names.map((_, step) => step).filter((step) => last[step] >= ENDS * finished), ends = new Set(endings.length > 1 ? endings : []);
  const asked = names.map((_, step) => step).filter((step) => through[step] >= HOLDERS && finished - through[step] >= HOLDERS).sort((a, b) => Number(ends.has(b)) - Number(ends.has(a)) || through[b] - through[a]).slice(0, MOST_STEPS);
  const columns = tellingColumns(breakdowns).filter((entry) => (entry.level === "case" || entry.perCase) && !entry.dates && !entry.list && entry.values.length > 0 && !saysOutcome(entry.key)).slice(0, MOST_COLUMNS);
  if (!asked.length || !columns.length) return [];

  // Which of the asked steps each finished case goes through, one after another.
  const place = new Int32Array(width).fill(-1);
  asked.forEach((step, at) => { place[step] = at; });
  const from = new Int32Array(size + 1), did: number[] = [];
  seen.fill(0);
  yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
    if (running[index] !== OPEN) for (let at = offsets[index]; at < offsets[index + 1]; at++) if (place[steps[at]] >= 0 && seen[steps[at]] !== index + 1) { seen[steps[at]] = index + 1; did.push(place[steps[at]]); }
    from[index + 1] = did.length;
  } });

  interface Column { entry: AttributeBreakdown; /** Each finished case's row, -1 without one. */ of: Int16Array; cases: Float64Array; held: Float64Array; all: number; allHeld: Float64Array; }
  const read: Column[] = [];
  let looked = 0;
  for (const entry of columns) {
    const grouping = columnGrouping(traces, entry), rows = entry.values.filter((row) => row.cases < size);
    if (!grouping?.placesOf || !rows.length) { yield; continue; }
    const of = new Int16Array(size).fill(-1), cases = new Float64Array(rows.length), open = new Float64Array(rows.length), held = new Float64Array(rows.length * asked.length), allHeld = new Float64Array(asked.length), told = rows.map((row) => !saysNothing(row.value));
    let all = 0, allOpen = 0;
    yield* inChunks(size, (start, to) => { for (let index = start; index < to; index++) {
      let row = -1;
      grouping.placesOf!(index, (at) => { if (at < rows.length && row < 0) row = at; });
      if (row < 0 || !told[row]) continue;
      if (running[index] === OPEN) { open[row]++; allOpen++; continue; }
      of[index] = row; cases[row]++; all++;
      for (let at = from[index]; at < from[index + 1]; at++) { held[row * asked.length + did[at]]++; allHeld[did[at]]++; }
    } });
    // More of a value's cases still run than of the others: the quick endings came first.
    const unsure = rows.map((_, row) => { const own = open[row] / Math.max(1, open[row] + cases[row]), rest = (allOpen - open[row]) / Math.max(1, allOpen - open[row] + all - cases[row]); return Math.abs(own - rest) > RUNNING; });
    unsure.forEach((skip, row) => { if (skip) cases[row] = 0; });
    looked += [...cases].filter((count) => count >= FEWEST && all - count >= FEWEST).length * asked.length;
    read.push({ entry: { ...entry, values: rows }, of, cases, held, all, allHeld });
  }

  interface Found { column: Column; row: number; step: number; held: number; cases: number; weight: number; }
  const found: Found[] = [], errors = errorsAmong(Math.max(1, looked));
  for (const column of read) {
    yield;
    const own: Found[] = [], decided = new Set<number>();
    for (let row = 0; row < column.cases.length; row++) for (let step = 0; step < asked.length; step++) {
      const cases = column.cases[row], others = column.all - cases, held = column.held[row * asked.length + step], rest = column.allHeld[step] - held;
      if (cases < FEWEST || others < FEWEST) continue;
      const share = held / cases, beside = rest / others;
      if (Math.max(share, beside) >= ALWAYS && Math.min(share, beside) <= NEVER) decided.add(step);
      if (!wide(share, beside) || !sharesApart(held, cases, rest, others, errors)) continue;
      // How far beyond chance it is; what cases end with, and what they do more often, is told first.
      const beyond = Math.abs(Math.asin(Math.sqrt(share)) - Math.asin(Math.sqrt(beside))) * 2 * Math.sqrt(cases * others / (cases + others));
      own.push({ column, row, step, held, cases, weight: beyond * (ends.has(asked[step]) ? 2 : 1) * (share > beside ? 1.5 : 1) * (Math.min(share, beside) <= NEVER ? 0.5 : 1) });
    }
    if ([...decided].some((step) => ends.has(asked[step]))) continue;
    found.push(...own.filter(({ step }) => !decided.has(step)));
  }
  found.sort((a, b) => b.weight - a.weight);
  const told: Found[] = [], also = new Map<Found, string[]>(), more = new Map<Found, Found[]>(), side = (item: Found) => Math.sign(item.held * (item.column.all - item.cases) - (item.column.allHeld[item.step] - item.held) * item.cases);
  for (const item of found) {
    // A further value of a column with the same to say goes on the line there is ("Enterprise" beside "Mid-Market").
    // That those with the values left do it less often is said with it.
    const line = told.find((other) => other.column === item.column && other.step === item.step && other.row !== item.row);
    if (line) { const list = more.get(line) ?? []; if (list.length < MORE && side(line) === side(item)) more.set(line, [...list, item]); continue; }
    if (told.length === limit) continue;
    // What is said of a value once, on a line of its own or on another's, is enough.
    if (told.some((other) => [other, ...more.get(other) ?? []].some(({ column, row }) => column === item.column && row === item.row))) continue;
    const twin = told.find((other) => sameCases(other, item));
    if (twin) { const list = also.get(twin) ?? []; if (list.length < 3 && !list.includes(labelOf(item))) also.set(twin, [...list, labelOf(item)]); continue; }
    if (stands(item)) told.push(item);
    yield;
  }
  const twins = new Map<number, number | undefined>();
  for (const { step } of told) if (!twins.has(asked[step])) { twins.set(asked[step], firstTwin(table, asked[step])); yield; }
  return told.map((item): OutcomeStandOut => ({
    key: item.column.entry.key, level: item.column.entry.level, row: item.column.entry.values[item.row], label: labelOf(item), step: asked[item.step], cases: item.cases, held: item.held,
    others: item.column.all - item.cases, othersHeld: item.column.allHeld[item.step] - item.held, ...(twins.get(asked[item.step]) === undefined ? {} : { twin: twins.get(asked[item.step]) }), ...(more.has(item) ? { more: more.get(item)!.map((other) => ({ row: other.column.entry.values[other.row], label: valueOf(other), cases: other.cases, held: other.held })) } : {}), ...(also.has(item) ? { also: also.get(item) } : {}),
  }));

  function sameCases(a: Found, b: Found): boolean {
    if (a.column === b.column || Math.abs(a.cases - b.cases) > 0.05 * Math.max(a.cases, b.cases)) return false;
    let both = 0;
    for (let index = 0; index < size; index++) if (a.column.of[index] === a.row && b.column.of[index] === b.row) both++;
    return both >= 0.95 * Math.max(a.cases, b.cases);
  }

  /** Whether the difference is still there among the cases that have none of the values told before it. */
  function stands({ column, row, step, held, cases }: Found): boolean {
    if (!told.length) return true;
    const kept = [0, 0], through = [0, 0];
    for (let index = 0; index < size; index++) {
      if (column.of[index] < 0 || told.some((other) => other.column.of[index] === other.row)) continue;
      const side = column.of[index] === row ? 0 : 1;
      kept[side]++;
      for (let at = from[index]; at < from[index + 1]; at++) if (did[at] === step) { through[side]++; break; }
    }
    if (kept[0] < FEWEST || kept[1] < FEWEST) return false;
    const gap = held / cases - (column.allHeld[step] - held) / (column.all - cases), left = through[0] / kept[0] - through[1] / kept[1];
    return left * Math.sign(gap) >= LEFT * Math.abs(gap) && sharesApart(through[0], kept[0], through[1], kept[1]);
  }
}

const valueOf = ({ column, row }: { column: { entry: AttributeBreakdown }; row: number }) => { const value = column.entry.values[row]; return value.band || value.period ? `in ${value.label}` : `“${value.label}”`; };
const labelOf = (item: { column: { entry: AttributeBreakdown }; row: number }) => `${item.column.entry.key} ${valueOf(item)}`;

/** "; also with “Enterprise” (66%) and “Public” (61%)", or nothing. */
export const furtherValues = ({ more = [] }: OutcomeStandOut): string => more.map(({ label, held, cases }, at) => `${at === 0 ? `; also ${label.startsWith("in ") ? "" : "with "}` : at === more.length - 1 ? " and " : ", "}${label} (${shareText(held, cases)})`).join("");

/** "“Hired”", with the step that decided it where there is one. */
export const outcomeSteps = (item: OutcomeStandOut, activities: readonly string[]) => twinWords(activities, item.step, item.twin);
/** "24% go through “Hired”", and "6%" of the others. */
export const outcomeShares = (item: OutcomeStandOut): readonly [string, string] => [shareText(item.held, item.cases), shareText(item.othersHeld, item.others)];
export const moreOften = (item: OutcomeStandOut) => item.held * item.others > item.othersHeld * item.cases;

export function outcomeStandOutTable(items: readonly OutcomeStandOut[], activities: readonly string[]): SheetTable {
  return {
    name: "What cases come to",
    columns: [{ header: "Value" }, { header: "Step" }, { header: "Cases with it, not running", kind: "count" }, { header: "Of them through the step", kind: "count" }, { header: "Share", kind: "percent" },
      { header: "Other cases, not running", kind: "count" }, { header: "Of them through the step", kind: "count" }, { header: "Share", kind: "percent" }, { header: "More or less often" }],
    rows: items.flatMap((item) => [item, ...(item.more ?? []).map((other): OutcomeStandOut => ({ ...item, also: undefined, row: other.row, label: `${item.key} ${other.label}`, cases: other.cases, held: other.held, others: item.others + item.cases - other.cases, othersHeld: item.othersHeld + item.held - other.held }))]).map((item) => [`${item.label}${item.also ? ` (also ${item.also.join(", ")})` : ""}`, outcomeSteps(item, activities).replace(/^“|”$/g, "").replace("” and “", ", "), item.cases, item.held, item.held / item.cases, item.others, item.othersHeld, item.othersHeld / item.others, moreOften(item) ? "more" : "less"]),
  };
}
