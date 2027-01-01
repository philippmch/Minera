// Round LM-C363: what was paid of what fell due between two lists of open bills.
//
// Whoever pays bills, or waits to be paid, lays this week's list beside last week's and asks of what was to be paid by now: how much is, and what is still open.
// Compare said how many are past their day then and now, which mixes what was overdue already, what fell due since and what only came in since. Here the cases
// of the earlier list stand by when they were due: overdue already, due by the later list's day, due after it; and beside each how many are closed since, were
// given a later date, or are open still, with what they came to and what is left of it. Those to be done by now can be read by customer, or any other column.
import { amountCell, amountText, roughly } from "./amount-text";
import { saysNothing } from "./attribute-breakdown";
import { NO_VALUE } from "./case-columns";
import type { ChosenAmount } from "./case-amounts";
import type { ComparisonText } from "./compare";
import { spanText } from "./due-plan";
import type { FlatCases } from "./flat-cases";
import { leftToPay } from "./left-to-pay";
import { clockWall, type LogClock } from "./log-clock";
import type { DueAges } from "./open-ages";
import type { SheetTable } from "./sheet-export";
import { addsUp, oldChoices } from "./since-old";

/** What became of a case open then; "gone": it is not in the later export, and nothing says why. */
export type DueFate = "closed" | "later" | "open" | "gone";
/** A case open then, by its places in the joined table: in the earlier export and, where it is open still, in the later one (-1 otherwise). */
export interface DueCase { was: number; now: number; fate: DueFate; }
export type DueWhen = "over" | "between" | "ahead";
export interface DueSince {
  /** The column's name, and its id. */
  label: string; id: string;
  cases: Readonly<Record<DueWhen, readonly DueCase[]>>;
  /** "6 to 12 Jul 2026"; "between the two" (lists) of times of day. */
  span: string;
  /** They are due by days, not by times of day. */
  days: boolean;
}

const DAY = 86_400_000, MINUTE = 60_000, BETWEEN = "between the two";
/**
 * The cases open when the earlier export ends, by when they were due; null where none was due by the day of the later one.
 * `due`: of these `cases`, when the earlier one ends; `fateOf`: where each is in the later export, -1 for one closed, null for one it lacks.
 */
export function dueSince(cases: readonly number[], due: Pick<DueAges, "from" | "label" | "past" | "days">, dates: FlatCases["dates"], [then, now]: readonly [number, number], clock: LogClock, fateOf: (was: number) => number | null): DueSince | null {
  const day = (time: number) => Math.floor(clockWall(clock, time).getTime() / DAY), id = due.from.slice(4), at = dates?.get(id)?.at, passed = due.days ? 86_400 * (day(now) - day(then)) : (now - then) / 1000;
  const found: Record<DueWhen, DueCase[]> = { over: [], between: [], ahead: [] };
  cases.forEach((was, place) => {
    const past = due.past[place];
    if (Number.isNaN(past)) return;
    const own = fateOf(was), moved = own !== null && own >= 0 && at !== undefined && at[own] - at[was] > (due.days ? DAY / 2 : MINUTE);
    found[past > 0 ? "over" : past + passed > 0 ? "between" : "ahead"].push({ was, now: own ?? -1, fate: own === null ? "gone" : own < 0 ? "closed" : moved ? "later" : "open" });
  });
  return found.over.length + found.between.length ? { label: due.label, id, cases: found, span: due.days && day(now) > day(then) ? spanText(day(then), day(now) - 1) : BETWEEN, days: due.days } : null;
}

/** How many there were, what became of them, and, where an amount is added up, what they came to then, what was closed of it and what is left now. `settled`: of an amount still to pay, all that is paid of it, a part of a bill too. */
export interface DueSinceRow { name: string; none?: true; all: number; fates: Record<DueFate, number>; worth?: { then: number; closed: number; settled: number; left: number }; /** Those open still, by their places in the later export. */ still: number[]; }
const emptyRow = (name: string, worth: boolean, none = false): DueSinceRow => ({ name, ...(none ? { none: true as const } : {}), all: 0, fates: { closed: 0, later: 0, open: 0, gone: 0 }, ...(worth ? { worth: { then: 0, closed: 0, settled: 0, left: 0 } } : {}), still: [] });
function add(row: DueSinceRow, { was, now, fate }: DueCase, values: ArrayLike<number> | null): void {
  row.all++; row.fates[fate]++;
  if (now >= 0) row.still.push(now);
  if (!values || !row.worth) return;
  const of = (index: number) => index < 0 || Number.isNaN(values[index]) ? 0 : values[index], before = of(was), left = of(now);
  row.worth.then += before;
  if (fate === "closed") row.worth.closed += before;
  if (fate !== "gone") row.worth.settled += before - left;
  row.worth.left += left;
}

export const DUE_BY_DAY = "due";
/** "Overdue on 6 Jul 2026", "Due 6 to 12 Jul 2026", "Due later". */
const whenText = (when: DueWhen, span: string, day: string): string => when === "over" ? `Overdue on ${day}` : when === "ahead" ? "Due later" : `Due ${span}`;
/** What the rows can be: when they were due, or the values of a column, of what was due by now. */
export const dueSinceChoices = (table: FlatCases, { cases }: DueSince): { id: string; label: string }[] =>
  [{ id: DUE_BY_DAY, label: "time they were due" }, ...(table.offsets ? oldChoices(table, { words: "", then: [...cases.over, ...cases.between].map(({ was }) => was), now: [] }).filter(({ id }) => table.columns?.has(id)) : [])];
/** The rows and all of them together; those of a column by how much, or how many, are open still. */
export function dueSinceRows(table: FlatCases, { cases, span }: DueSince, by: string, day: string, amount: ChosenAmount | null): { rows: DueSinceRow[]; all: DueSinceRow } {
  const values = addsUp(amount) ? amount!.values : null, all = emptyRow("All", values !== null), put = (row: DueSinceRow, item: DueCase) => { add(row, item, values); add(all, item, values); };
  if (by === DUE_BY_DAY) {
    const rows = (["over", "between", "ahead"] as const).filter((when) => cases[when].length).map((when) => { const row = emptyRow(whenText(when, span, day), values !== null); for (const item of cases[when]) put(row, item); return row; });
    return { rows, all };
  }
  const column = table.columns?.get(by), rows = new Map<string, DueSinceRow>();
  for (const item of [...cases.over, ...cases.between]) {
    const value = column?.of[item.was] ?? NO_VALUE, own = value === NO_VALUE ? "" : column!.values[value], name = saysNothing(own) ? "" : own;
    let row = rows.get(name);
    if (!row) rows.set(name, row = name ? emptyRow(name, values !== null) : emptyRow("(none given)", values !== null, true));
    put(row, item);
  }
  const open = ({ worth, still }: DueSinceRow) => worth ? worth.left : still.length;
  return { rows: [...rows.values()].sort((a, b) => Number(a.none ?? false) - Number(b.none ?? false) || open(b) - open(a) || b.all - a.all || a.name.localeCompare(b.name, "en", { numeric: true })), all };
}

const count = (value: number) => value.toLocaleString("en-US");
const FATES: readonly (readonly [DueFate, string])[] = [["closed", "Closed since"], ["later", "Given a later date"], ["open", "Still open"], ["gone", "Not in the later export"]];
/** The columns of what happened to any of them; how many are closed and how many are open still are always said. */
const fatesOf = ({ fates }: DueSinceRow) => FATES.filter(([fate]) => fate === "closed" || fate === "open" || fates[fate]);
/** What is closed of an amount, or of one still to pay what is settled, which a part of a bill may be. */
const doneOf = ({ closed, settled }: NonNullable<DueSinceRow["worth"]>, amount: ChosenAmount | null) => amount && leftToPay(amount.label) ? settled : closed;
const doneHead = (amount: ChosenAmount) => leftToPay(amount.label) ? "Settled since" : "Closed since";
export const dueSinceHeads = (all: DueSinceRow, head: string, day: string, later: string, amount: ChosenAmount | null): string[] =>
  [head, `Open on ${day}`, ...fatesOf(all).map(([, name]) => name), ...(all.worth ? [`${amount!.label}, ${day}`, doneHead(amount!), `Left on ${later}`] : [])];
export const dueSinceCells = ({ name, all, fates, worth }: DueSinceRow, whole: DueSinceRow, amount: ChosenAmount | null): string[] =>
  [name, count(all), ...fatesOf(whole).map(([fate]) => count(fates[fate])), ...(worth ? [worth.then, doneOf(worth, amount), worth.left].map((own) => own ? amountText(roughly(own)) : "–") : [])];
/** "What became of what was due". */
export const DUE_SINCE_PART = "What became of what was due";

/**
 * "Of the 30 cases whose “Due date” was 6 to 12 Jul 2026, 18 are closed. 12 are open still. Of 43,877 in “Open balance” 30,207 is settled, 6,016 of it on cases
 * open still. Of the 102 overdue already, 65 are closed."
 */
export function dueSinceText(since: DueSince, day: string, amount: ChosenAmount | null): ComparisonText[] {
  const { cases: { over, between }, label, span } = since, values = addsUp(amount) ? amount!.values : null, sum = (cases: readonly DueCase[]) => { const row = emptyRow("", values !== null); for (const item of cases) add(row, item, values); return row; };
  const { all, fates: { closed, later, open }, worth } = sum(between.length ? between : over), when = !between.length ? `past their “${label}” on ${day}` : span === BETWEEN ? `whose “${label}” lay between the two` : `whose “${label}” was ${/^\p{L}/u.test(span) ? "on " : ""}${span}`;
  const money = (own: number) => amountText(roughly(own)), are = (own: number, of: number) => own === of ? of === 1 ? "it is closed" : "all are closed" : own ? `${count(own)} ${own === 1 ? "is" : "are"} closed` : "none is closed";
  const paid = worth && worth.then > 0 && leftToPay(amount!.label) ? worth : null, part = paid ? paid.settled - paid.closed : 0, before = between.length ? sum(over) : null;
  return [`Of the ${count(all)} case${all === 1 ? "" : "s"} ${when}, `, { b: are(closed, all) }, !paid && closed && worth && worth.then ? `: ${money(worth.closed)} of ${money(worth.then)} in “${amount!.label}”.` : ".",
    ...(later ? [` ${count(later)} ${later === 1 ? "was" : "were"} given a later date.`] : []), ...(closed && open ? [` ${count(open)} ${open === 1 ? "is" : "are"} open still.`] : []),
    ...(paid && paid.settled > 0 ? [` Of ${money(paid.then)} in “${amount!.label}” ${money(paid.settled)} is settled${part > 0.005 && closed ? `, ${money(part)} of it on cases open still` : ""}.`] : []),
    ...(before?.all ? [` Of the ${count(before.all)} overdue already, ${are(before.fates.closed, before.all)}.`] : [])];
}
/** The ones of a row that are open still, as a filter names them: "cases open on 6 Jul 2026, due 6 to 12 Jul 2026 and open still". */
export const dueStillCases = (row: DueSinceRow, by: { id: string; label: string }, { label, span }: DueSince, [day, later]: readonly [string, string], all: boolean): string => {
  const kind = by.id === DUE_BY_DAY ? all ? "" : row.name.startsWith("Overdue") ? ` past their “${label}”` : row.name === "Due later" ? ` and due later` : `, due ${span},` : `${all ? "" : row.none ? ` without a value in “${by.label}”` : ` with ${by.label} “${row.name}”`}, due before ${later},`;
  return `cases open on ${day}${kind} and open still`;
};

/** For the workbook: by when they were due, by customer, and each case by itself. */
export function dueSinceSheets(table: FlatCases, since: DueSince, day: string, later: string, amount: ChosenAmount | null, wall?: (time: number) => number): SheetTable[] {
  const sheet = (by: { id: string; label: string }, name: string, about: string): SheetTable => {
    const { rows, all } = dueSinceRows(table, since, by.id, day, amount), fates = fatesOf(all);
    return { name, about, columns: dueSinceHeads(all, by.label, day, later, amount).map((header, at) => at && at <= fates.length + 1 ? { header, kind: "count" as const } : { header: at === fates.length + 3 ? `${amount!.label}, ${doneHead(amount!).toLowerCase()}` : at === fates.length + 4 ? `${amount!.label}, left on ${later}` : header }),
      rows: [...rows, ...(rows.length > 1 ? [all] : [])].map((row) => [row.name, row.all, ...fates.map(([fate]) => row.fates[fate]), ...(row.worth ? [row.worth.then, doneOf(row.worth, amount), row.worth.left].map(amountCell) : [])]) };
  };
  const [first, other] = dueSinceChoices(table, since), values = addsUp(amount) ? amount!.values : null, at = table.dates?.get(since.id)?.at, date = (index: number) => {
    const time = index < 0 || !at || Number.isNaN(at[index]) ? NaN : wall ? wall(at[index]) : at[index];
    return Number.isNaN(time) ? null : since.days ? Math.floor(time / DAY) * DAY : time;
  };
  const listed = (["over", "between", "ahead"] as const).flatMap((when) => since.cases[when].map((item) => ({ ...item, when }))), named = Object.fromEntries(FATES), column = other && table.columns?.get(other.id);
  return [sheet({ id: first.id, label: "Due" }, "What was due then", `The cases open on ${day}, by their “${since.label}”, and what became of them by ${later}.`), ...(other ? [sheet(other, `What was due by ${other.label}`, `The cases open on ${day} that were due by ${later}.`)] : []),
    { name: "What was due, one by one", about: `Each case open on ${day}, and what became of it by ${later}.`,
      columns: [{ header: "Case" }, ...(column ? [{ header: other.label }] : []), { header: since.label, kind: "date" }, { header: "Due" }, { header: "Since" }, { header: `${since.label} now`, kind: "date" }, ...(values ? [{ header: `${amount!.label}, ${day}` }, { header: `${amount!.label}, ${later}` }] : [])],
      rows: listed.map(({ was, now, fate, when }) => [table.ids[was], ...(column ? [column.of[was] === NO_VALUE ? null : column.values[column.of[was]]] : []), date(was), whenText(when, since.span, day), named[fate], date(now), ...(values ? [amountCell(values[was]), now < 0 ? null : amountCell(values[now])] : [])]), size: listed.length }];
}
