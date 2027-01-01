// Round LM-C363: what was paid of what fell due between two lists of open bills.
//
// Whoever pays bills, or waits to be paid, lays this week's list beside last week's and asks of what was to be paid by now: how much is, and what is still open.
// Compare said how many are past their day then and now, which mixes what was overdue already, what fell due since and what only came in since. Here the cases
// of the earlier list stand by when they were due: overdue already, due by the later list's day, due after it; and beside each how many are closed since, were
// given a later date, or are open still, with what they came to and what is left of it. Those to be done by now can be read by customer, or any other column.
import { amountCell, amountText, roughly } from "./amount-text";
import type { ChosenAmount } from "./case-amounts";
import type { ComparisonText } from "./compare";
import { spanText } from "./due-plan";
import type { FlatCases } from "./flat-cases";
import { leftToPay } from "./left-to-pay";
import { clockWall, type LogClock } from "./log-clock";
import type { DueAges } from "./open-ages";
import type { SheetTable } from "./sheet-export";
import { endsNamed, type Became } from "./since-flow";
import { addsUp, OLD_BY_STEP, oldChoices, rowNames, rowWords } from "./since-old";

/** What became of a case open then; "gone": it is not in the later export, and nothing says why. */
export type DueFate = "closed" | "later" | "open" | "gone";
/** A case open then, by its places in the joined table: in the earlier export and, where it is open still, in the later one (-1 otherwise). */
/** `end`: the step one closed ended with, -1 where that is not known. */
export interface DueCase { was: number; now: number; fate: DueFate; end: number; }
export type DueWhen = "over" | "between" | "ahead";
export interface DueSince {
  /** The column's name, and its id. */
  label: string; id: string;
  cases: Readonly<Record<DueWhen, readonly DueCase[]>>;
  /** "6 to 12 Jul 2026"; "between the two" (lists) of times of day. */
  span: string;
  /** They are due by days, not by times of day. */
  days: boolean;
  /** Round LM-C364: the steps the closed ones are told apart by ("Closed Won", "Closed Lost"); none where they all ended alike. */
  ends: readonly { step: number; name: string }[];
}

const DAY = 86_400_000, MINUTE = 60_000, BETWEEN = "between the two";
/**
 * The cases open when the earlier export ends, by when they were due; null where none was due by the day of the later one.
 * `due`: of these `cases`, when the earlier one ends; `fateOf`: what each came to by the later export.
 */
export function dueSince(cases: readonly number[], due: Pick<DueAges, "from" | "label" | "past" | "days">, { dates, names }: Pick<FlatCases, "dates" | "names">, [then, now]: readonly [number, number], clock: LogClock, fateOf: (was: number) => Became | undefined): DueSince | null {
  const day = (time: number) => Math.floor(clockWall(clock, time).getTime() / DAY), id = due.from.slice(4), at = dates?.get(id)?.at, passed = due.days ? 86_400 * (day(now) - day(then)) : (now - then) / 1000;
  const found: Record<DueWhen, DueCase[]> = { over: [], between: [], ahead: [] };
  cases.forEach((was, place) => {
    const past = due.past[place];
    if (Number.isNaN(past)) return;
    const own = fateOf(was), now = own?.fate === "open" ? own.now : -1, moved = now >= 0 && at !== undefined && at[now] - at[was] > (due.days ? DAY / 2 : MINUTE);
    found[past > 0 ? "over" : past + passed > 0 ? "between" : "ahead"].push({ was, now, fate: !own ? "gone" : moved ? "later" : own.fate, end: own?.end ?? -1 });
  });
  return found.over.length + found.between.length ? { label: due.label, id, cases: found, span: day(now) <= day(then) ? BETWEEN : due.days ? spanText(day(then), day(now) - 1) : betweenText(day(then), day(now)), days: due.days,
    ends: endsNamed(names, [...found.over, ...found.between, ...found.ahead].filter(({ fate }) => fate === "closed").map(({ end }) => end)).map((step) => ({ step, name: names[step] })) } : null;
}

const OTHERWISE = "Closed otherwise";
/** Those closed, by the step they ended with; the last one holds the others. */
interface DueEnd { name: string; cases: number; worth: number; }
/** How many there were, what became of them, and, where an amount is added up, what they came to then, what was closed of it and what is left now. `settled`: of an amount still to pay, all that is paid of it, a part of a bill too. */
export interface DueSinceRow { name: string; none?: true; all: number; fates: Record<DueFate, number>; ended: readonly DueEnd[]; worth?: { then: number; closed: number; settled: number; left: number }; /** Those open still, by their places in the later export. */ still: number[]; }
const emptyRow = ({ ends }: DueSince, name: string, worth: boolean, none = false): DueSinceRow => ({ name, ...(none ? { none: true as const } : {}), all: 0, fates: { closed: 0, later: 0, open: 0, gone: 0 }, ended: ends.length ? [...ends, { name: OTHERWISE }].map((end) => ({ name: end.name, cases: 0, worth: 0 })) : [], ...(worth ? { worth: { then: 0, closed: 0, settled: 0, left: 0 } } : {}), still: [] });
function add({ ends }: DueSince, row: DueSinceRow, { was, now, fate, end }: DueCase, values: ArrayLike<number> | null): void {
  const of = (index: number) => !values || index < 0 || Number.isNaN(values[index]) ? 0 : values[index], before = of(was), left = of(now);
  row.all++; row.fates[fate]++;
  if (now >= 0) row.still.push(now);
  if (fate === "closed" && ends.length) { const place = ends.findIndex(({ step }) => step === end), own = row.ended[place < 0 ? ends.length : place]; own.cases++; own.worth += before; }
  if (!row.worth) return;
  row.worth.then += before;
  if (fate === "closed") row.worth.closed += before;
  if (fate !== "gone") row.worth.settled += before - left;
  row.worth.left += left;
}

/** "between 6 and 13 Jul 2026", of times of day. */
const betweenText = (from: number, to: number): string => `between ${spanText(from, to).replace(" to ", " and ")}`;
export const DUE_BY_DAY = "due";
/** "Overdue on 6 Jul 2026", "Due 6 to 12 Jul 2026", "Due later". */
const whenText = (when: DueWhen, span: string, day: string): string => when === "over" ? `Overdue on ${day}` : when === "ahead" ? "Due later" : `Due ${span}`;
/** What the rows can be: when they were due, or the values of a column, of what was due by now. */
export const dueSinceChoices = (table: FlatCases, { cases }: DueSince): { id: string; label: string }[] =>
  [{ id: DUE_BY_DAY, label: "time they were due" }, ...(table.offsets ? oldChoices(table, { words: "", then: [...cases.over, ...cases.between].map(({ was }) => was), now: [] }).filter(({ id }) => id !== OLD_BY_STEP) : [])];
/** The rows and all of them together; those of a column by how much, or how many, are open still. */
export function dueSinceRows(table: FlatCases, since: DueSince, by: string, day: string, amount: ChosenAmount | null): { rows: DueSinceRow[]; all: DueSinceRow } {
  const { cases, span } = since, values = addsUp(amount) ? amount!.values : null, all = emptyRow(since, "All", values !== null), put = (row: DueSinceRow, item: DueCase) => { add(since, row, item, values); add(since, all, item, values); };
  if (by === DUE_BY_DAY) {
    const rows = (["over", "between", "ahead"] as const).filter((when) => cases[when].length).map((when) => { const row = emptyRow(since, whenText(when, span, day), values !== null); for (const item of cases[when]) put(row, item); return row; });
    return { rows, all };
  }
  const nameOf = rowNames(table, by), rows = new Map<string, DueSinceRow>();
  for (const item of [...cases.over, ...cases.between]) {
    const name = nameOf(item.was);
    let row = rows.get(name);
    if (!row) rows.set(name, row = name ? emptyRow(since, name, values !== null) : emptyRow(since, "(none given)", values !== null, true));
    put(row, item);
  }
  const open = ({ worth, still }: DueSinceRow) => worth ? worth.left : still.length;
  return { rows: [...rows.values()].sort((a, b) => Number(a.none ?? false) - Number(b.none ?? false) || open(b) - open(a) || b.all - a.all || a.name.localeCompare(b.name, "en", { numeric: true })), all };
}

const count = (value: number) => value.toLocaleString("en-US");
const FATES: readonly (readonly [DueFate, string])[] = [["closed", "Closed since"], ["later", "Given a later date"], ["open", "Still open"], ["gone", "Not in the later export"]];
/** The ends told apart that any of them came to, by their places. */
const endsOf = ({ ended }: DueSinceRow) => ended.flatMap(({ cases }, at) => cases || at < ended.length - 1 ? [at] : []);
/** The columns of what happened to any of them; how many are closed, by how they ended where that is told apart, and how many are open still are always said. */
const fatesOf = (all: DueSinceRow): { head: string; of: (row: DueSinceRow) => number }[] => FATES.filter(([fate]) => fate === "closed" || fate === "open" || all.fates[fate])
  .flatMap(([fate, head]) => fate === "closed" && all.ended.length ? endsOf(all).map((at) => ({ head: all.ended[at].name, of: ({ ended }: DueSinceRow) => ended[at].cases })) : [{ head, of: ({ fates }: DueSinceRow) => fates[fate] }]);
/** What is closed of an amount, by how it ended; of one still to pay what is settled, which a part of a bill may be. */
const doneOf = (all: DueSinceRow, amount: ChosenAmount): { head: string; of: (row: DueSinceRow) => number }[] => leftToPay(amount.label) ? [{ head: "Settled since", of: ({ worth }) => worth!.settled }]
  : all.ended.length ? endsOf(all).map((at) => ({ head: `${amount.label}, ${all.ended[at].name}`, of: ({ ended }: DueSinceRow) => ended[at].worth })) : [{ head: "Closed since", of: ({ worth }) => worth!.closed }];
export const dueSinceHeads = (all: DueSinceRow, head: string, day: string, later: string, amount: ChosenAmount | null): string[] =>
  [head, `Open on ${day}`, ...fatesOf(all).map((own) => own.head), ...(all.worth ? [`${amount!.label}, ${day}`, ...doneOf(all, amount!).map((own) => own.head), `Left on ${later}`] : [])];
export const dueSinceCells = (row: DueSinceRow, whole: DueSinceRow, amount: ChosenAmount | null): string[] =>
  [row.name, count(row.all), ...fatesOf(whole).map(({ of }) => count(of(row))), ...(row.worth ? [row.worth.then, ...doneOf(whole, amount!).map(({ of }) => of(row)), row.worth.left].map((own) => own ? amountText(roughly(own)) : "–") : [])];
/** "What became of what was due". */
export const DUE_SINCE_PART = "What became of what was due";

/**
 * "Of the 30 cases whose “Due date” was 6 to 12 Jul 2026, 18 are closed. 12 are open still. Of 43,877 in “Open balance” 30,207 is settled, 6,016 of it on cases
 * open still. Of the 102 overdue already, 65 are closed." Of deals: "9 are closed: 5 with “Closed Won” (12,300), 4 with “Closed Lost” (8,100), of 41,000 in “Amount”."
 */
export function dueSinceText(since: DueSince, day: string, amount: ChosenAmount | null): ComparisonText[] {
  const { cases: { over, between }, label, span } = since, values = addsUp(amount) ? amount!.values : null, sum = (cases: readonly DueCase[]) => { const row = emptyRow(since, "", values !== null); for (const item of cases) add(since, row, item, values); return row; };
  const told = sum(between.length ? between : over), { all, fates: { closed, later, open }, worth } = told, when = !between.length ? `past their “${label}” on ${day}` : span.startsWith("between") ? `whose “${label}” lay ${span}` : `whose “${label}” was ${/^\p{L}/u.test(span) ? "on " : ""}${span}`;
  const money = (own: number) => amountText(roughly(own)), are = (own: number, of: number) => own === of ? of === 1 ? "it is closed" : "all are closed" : own ? `${count(own)} ${own === 1 ? "is" : "are"} closed` : "none is closed";
  const paid = worth && worth.then > 0 && leftToPay(amount!.label) ? worth : null, part = paid ? paid.settled - paid.closed : 0, before = between.length ? sum(over) : null;
  const ended = ({ ended: ends }: DueSinceRow, amounts: boolean) => { const held = ends.filter(({ cases }) => cases), named = ({ name }: DueEnd) => name === OTHERWISE ? "otherwise" : `with “${name}”`; return held.length === 1 ? `, ${named(held[0])}` : held.length ? `: ${held.map((end) => `${count(end.cases)} ${named(end)}${amounts && end.worth ? ` (${money(end.worth)})` : ""}`).join(", ")}` : ""; };
  const whole = !paid && closed && worth && worth.then ? worth : null, how = closed ? ended(told, whole !== null) : "";
  return [`Of the ${count(all)} case${all === 1 ? "" : "s"} ${when}, `, { b: are(closed, all) }, how ? `${how}${whole ? `${how.startsWith(",") ? `: ${money(whole.closed)}` : ","} of ${money(whole.then)} in “${amount!.label}”` : ""}.` : whole ? `: ${money(whole.closed)} of ${money(whole.then)} in “${amount!.label}”.` : ".",
    ...(later ? [` ${count(later)} ${later === 1 ? "was" : "were"} given a later date.`] : []), ...(closed && open ? [` ${count(open)} ${open === 1 ? "is" : "are"} open still.`] : []),
    ...(paid && paid.settled > 0 ? [` Of ${money(paid.then)} in “${amount!.label}” ${money(paid.settled)} is settled${part > 0.005 && closed ? `, ${money(part)} of it on cases open still` : ""}.`] : []),
    ...(before?.all ? [` Of the ${count(before.all)} overdue already, ${are(before.fates.closed, before.all)}${before.fates.closed && before.ended.length ? ended(before, false) : ""}.`] : [])];
}
/** The ones of a row that are open still, as a filter names them: "cases open on 6 Jul 2026, due 6 to 12 Jul 2026 and open still". */
export const dueStillCases = (row: DueSinceRow, by: { id: string; label: string }, { label, span }: DueSince, [day, later]: readonly [string, string], all: boolean): string => {
  const kind = by.id === DUE_BY_DAY ? all ? "" : row.name.startsWith("Overdue") ? ` past their “${label}”` : row.name === "Due later" ? ` and due later` : `, due ${span},` : `${all ? "" : rowWords(row, by)}, due before ${later},`;
  return `cases open on ${day}${kind} and open still`;
};

/** For the workbook: by when they were due, by customer, and each case by itself. */
export function dueSinceSheets(table: FlatCases, since: DueSince, day: string, later: string, amount: ChosenAmount | null, wall?: (time: number) => number): SheetTable[] {
  const sheet = (by: { id: string; label: string }, name: string, about: string): SheetTable => {
    const { rows, all } = dueSinceRows(table, since, by.id, day, amount), fates = fatesOf(all);
    return { name, about, columns: dueSinceHeads(all, by.label, day, later, amount).map((header, at) => at && at <= fates.length + 1 ? { header, kind: "count" as const } : { header: /^(?:Settled|Closed) since$|^Left on /.test(header) && at > fates.length + 2 ? `${amount!.label}, ${header.charAt(0).toLowerCase()}${header.slice(1)}` : header }),
      rows: [...rows, ...(rows.length > 1 ? [all] : [])].map((row) => [row.name, row.all, ...fates.map(({ of }) => of(row)), ...(row.worth ? [row.worth.then, ...doneOf(all, amount!).map(({ of }) => of(row)), row.worth.left].map(amountCell) : [])]) };
  };
  const [first, other] = dueSinceChoices(table, since), values = addsUp(amount) ? amount!.values : null, at = table.dates?.get(since.id)?.at, date = (index: number) => {
    const time = index < 0 || !at || Number.isNaN(at[index]) ? NaN : wall ? wall(at[index]) : at[index];
    return Number.isNaN(time) ? null : since.days ? Math.floor(time / DAY) * DAY : time;
  };
  const listed = (["over", "between", "ahead"] as const).flatMap((when) => since.cases[when].map((item) => ({ ...item, when }))), named = Object.fromEntries(FATES), nameOf = other ? rowNames(table, other.id) : null;
  return [sheet({ id: first.id, label: "Due" }, "What was due then", `The cases open on ${day}, by their “${since.label}”, and what became of them by ${later}.`), ...(other ? [sheet(other, `What was due by ${other.label}`, `The cases open on ${day} that were due by ${later}.`)] : []),
    { name: "What was due, one by one", about: `Each case open on ${day}, and what became of it by ${later}.`,
      columns: [{ header: "Case" }, ...(nameOf ? [{ header: other.label }] : []), { header: since.label, kind: "date" }, { header: "Due" }, { header: "Since" }, { header: `${since.label} now`, kind: "date" }, ...(values ? [{ header: `${amount!.label}, ${day}` }, { header: `${amount!.label}, ${later}` }] : [])],
      rows: listed.map(({ was, now, fate, when, end }) => [table.ids[was], ...(nameOf ? [nameOf(was) || null] : []), date(was), whenText(when, since.span, day), since.ends.find(({ step }) => step === end)?.name ?? named[fate], date(now), ...(values ? [amountCell(values[was]), now < 0 ? null : amountCell(values[now])] : [])]), size: listed.length }];
}
