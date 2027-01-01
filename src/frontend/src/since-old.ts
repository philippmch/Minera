// Round LM-C361: whose cases are past their day in this week's list and were not in last week's.
//
// Compare said of two lists of open invoices how many are past the day they were due, then and now, and not with whom: of 138 and 154 it takes two tables of
// Timing beside each other to see that Celik Bau went from 22 to 41 and Dorn SE from 30 to 12. Here they are counted by customer, by the step they stand at, or
// by any other column, with what they come to. Cases without such a day are counted from where they are old: "over 30 days".
import { amountCell, amountText, roughly } from "./amount-text";
import { saysNothing } from "./attribute-breakdown";
import { kindColumns, NO_VALUE } from "./case-columns";
import { amountKind, type ChosenAmount } from "./case-amounts";
import type { FlatCases } from "./flat-cases";
import { comesOfIt, severalHands, type AgeBand } from "./open-ages";
import type { SheetTable } from "./sheet-export";
import { changeText } from "./since-standing";

/** The open cases that are past their day, or old, when either export ends, by their places in the joined table. */
export interface OldSince { /** "past their “Due date”", "begun over 30 days before". */ words: string; then: readonly number[]; now: readonly number[]; }
const LONG = 30 * 86_400;
/** Of these cases and their ages those that are; null where no range parts them. */
export function oldSince(label: string | null, bands: readonly AgeBand[], then: { cases: readonly number[]; ages: ArrayLike<number> }, now: typeof then): OldSince | null {
  const late = label !== null, cut = late ? bands.findIndex(({ ahead }) => !ahead) : Math.max(1, bands.findIndex((band, at) => at > 0 && band.from >= LONG));
  if (cut < 0 || cut >= bands.length) return null;
  const old = ({ cases, ages }: typeof then) => cases.filter((_, place) => ages[place] >= bands[cut].from), found = { then: old(then), now: old(now) };
  return found.then.length + found.now.length ? { words: late ? `past their “${label}”` : `begun ${bands[cut].label.startsWith("over ") ? bands[cut].label : `over ${bands[cut - 1].label.replace(/^(?:up to|under) |^.* to /, "")}`} before`, ...found } : null;
}

export const OLD_BY_STEP = "stands";
/** Round LM-C364: who has each case, as sales, support and collections lists name somebody beside each; of cases that pass from hand to hand who did the last step. */
export const OLD_BY_PERSON = "person";
/** What they can be counted by: the columns that say what kind of case it is, names before numbers and those that come of being late last; then the step they stand at. */
export function oldChoices(table: Pick<FlatCases, "columns" | "people" | "names"> & Partial<FlatCases>, { then, now }: OldSince): { id: string; label: string }[] {
  const both = [...then, ...now], ids = new Map([...table.columns ?? []].map(([id, column]) => [column, id])), last = ({ label, values, tells }: ReturnType<typeof kindColumns>[number]) => Number(comesOfIt(label)) * 4 + Number(!tells) * 2 + Number(values.every((value) => /^[-+]?[\d.,\s]+$/.test(value)));
  const several = ({ of }: ReturnType<typeof kindColumns>[number]) => new Set(both.map((index) => of[index]).filter((value) => value !== NO_VALUE)).size > 1;
  const columns = kindColumns(table.columns, table.people?.names ?? []).filter(several).sort((a, b) => last(a) - last(b)).map((column) => ({ id: ids.get(column)!, label: column.label }));
  const whose = personOf(table as FlatCases), people = new Set(both.map(whose).filter((name) => name !== null)), hands = people.size > 1 && both.some((index) => severalHands(table as FlatCases, index));
  return [...columns, ...(people.size > 1 ? [{ id: OLD_BY_PERSON, label: hands ? "Who did the last step" : "Person" }] : []), ...(new Set(both.map((index) => lastStep(table as FlatCases, index))).size > 1 ? [{ id: OLD_BY_STEP, label: "Step they are at" }] : [])];
}
function lastPlace({ offsets, ends }: Pick<FlatCases, "offsets" | "ends">, index: number): number {
  let last = -1;
  for (let at = offsets[index]; at < offsets[index + 1]; at++) if (!Number.isNaN(ends[at]) && (last < 0 || ends[at] >= ends[last])) last = at;
  return last;
}
function lastStep(table: Pick<FlatCases, "offsets" | "ends" | "steps">, index: number): number { const last = lastPlace(table, index); return last < 0 ? -1 : table.steps[last]; }
/** Who did a case's last step, null for nobody. */
const personOf = (table: FlatCases) => (index: number): string | null => {
  const { people } = table, last = people ? lastPlace(table, index) : -1, who = last < 0 ? -1 : people!.of[last];
  return who < 0 ? null : people!.spelled?.[who] ?? people!.names[who];
};
/** What the rows are counted by, of each case: "" where it has none. */
export function rowNames(table: FlatCases, id: string): (index: number) => string {
  if (id === OLD_BY_STEP) return (index) => table.names[lastStep(table, index)] ?? "";
  if (id === OLD_BY_PERSON) { const whose = personOf(table); return (index) => whose(index) ?? ""; }
  const column = table.columns?.get(id);
  return (index) => { const value = column?.of[index] ?? NO_VALUE, name = value === NO_VALUE ? "" : column!.values[value]; return saysNothing(name) ? "" : name; };
}
/** " with Owner “Ann Lee”", " of Ann Lee", as the cases of a row are named. */
export const rowWords = ({ name, none }: { name: string; none?: true }, by: { id: string; label: string }): string =>
  by.id === OLD_BY_PERSON ? none ? " without a person" : ` of ${name}` : by.id === OLD_BY_STEP ? ` at “${name}”` : none ? ` without a value in “${by.label}”` : ` with ${by.label} “${name}”`;

export interface OldRow { name: string; none?: true; then: number; now: number; /** What they come to, where an amount of money is added up. */ worth?: [then: number, now: number]; /** Those of the later export. */ cases: number[]; }
/** A row for each value, those with the most of them now first. */
export function oldRows(table: FlatCases, { then, now }: OldSince, id: string, amount: ChosenAmount | null): { rows: OldRow[]; all: OldRow } {
  const nameOf = rowNames(table, id), worth = addsUp(amount) ? amount!.values : null, rows = new Map<string, OldRow>(), make = (name: string, none = false): OldRow => ({ name, ...(none ? { none: true as const } : {}), then: 0, now: 0, ...(worth ? { worth: [0, 0] as [number, number] } : {}), cases: [] }), all = make("All");
  for (const [side, cases] of [then, now].entries()) for (const index of cases) {
    const name = nameOf(index);
    let row = rows.get(name);
    if (!row) rows.set(name, row = name ? make(name) : make("(none given)", true));
    for (const own of [row, all]) { if (side) { own.now++; own.cases.push(index); } else own.then++; if (worth && !Number.isNaN(worth[index])) own.worth![side] += worth[index]; }
  }
  return { rows: [...rows.values()].sort((a, b) => Number(a.none ?? false) - Number(b.none ?? false) || b.now - a.now || b.then - a.then || a.name.localeCompare(b.name, "en", { numeric: true })), all };
}
/** Whether an amount is added up in such a table. */
export const addsUp = (amount: ChosenAmount | null): boolean => amount !== null && !amount.difference && amountKind(amount.label) === 2;

export const oldHeads = (label: string, day: string, later: string, amount: ChosenAmount | null): string[] => [label, day, later, "Change", ...(addsUp(amount) ? [`${amount!.label}, ${day}`, `${amount!.label}, ${later}`, "Change"] : [])];
export const oldCells = ({ name, then, now, worth }: OldRow): string[] => [name, String(then.toLocaleString("en-US")), now.toLocaleString("en-US"), changeText({ then, now }), ...(worth ? [...worth.map((own) => own ? amountText(roughly(own)) : "–"), worthChange(worth)] : [])];
const worthChange = ([then, now]: readonly [number, number]): string => { const less = now < then, by = amountText(roughly(Math.abs(now - then))); return by === "0" ? "0" : `${less ? "−" : "+"}${by}`; };
/** "Open cases past their “Due date”, then and now". */
export const oldTitle = ({ words }: OldSince): string => `Open cases ${words}, then and now`;
export function oldSheet(table: FlatCases, old: OldSince, by: { id: string; label: string }, day: string, later: string, amount: ChosenAmount | null): SheetTable {
  const { rows, all } = oldRows(table, old, by.id, amount), heads = oldHeads(by.label, day, later, amount).filter((head) => head !== "Change");
  return { name: "Late or old, then and now", about: `${oldTitle(old)}.`, columns: heads.map((header, at) => at === 1 || at === 2 ? { header, kind: "count" as const } : { header }), rows: [...rows, all].map(({ name, then, now, worth }) => [name, then, now, ...(worth ? worth.map(amountCell) : [])]) };
}
