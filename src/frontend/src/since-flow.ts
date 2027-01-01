// Round LM-C364: why the open cases are worth more or less than in the export before.
//
// Whoever sells, buys or collects money lays this week's list beside last week's and asks one thing first: the open deals stood at 1.2 million and stand at 1.1,
// so what came in, what was won, what was lost, and what was only changed? Compare counted the cases and had two sums nobody could get from one to the other.
// Here the one sum leads to the other: what the open ones came to then, plus what came in, less what was closed, by how it ended, and what was added to or
// taken off those open still. For all of them, or a row for each customer, owner or other column.
import { amountCell, amountText, roughly } from "./amount-text";
import type { ChosenAmount } from "./case-amounts";
import type { ComparisonText } from "./compare";
import type { FlatCases } from "./flat-cases";
import { leftToPay } from "./left-to-pay";
import type { SheetTable } from "./sheet-export";
import { addsUp, OLD_BY_STEP, oldChoices, rowNames } from "./since-old";

/** A case open when the earlier export ends, by its places in the joined table, and what it came to; `now`: -1 where the later export lacks it; `end`: its last step where it is over and that is known, else -1. */
export interface Became { was: number; now: number; fate: "open" | "closed" | "gone"; end: number; }
/** A case that was not open then: open now, or come in and over since. */
export interface Came { now: number; open: boolean; end: number; }
/** What the later export tells of both. */
export interface Flow { became: readonly Became[]; came: readonly Came[]; }

/** Ends named one by one, and the part of the closed cases that must have come to one of them. */
const ENDS = 3, NEARLY_ALL = 0.9;
const WON = /\b(?:won|gewonnen|gagn[ée]e?s?|ganad[oa]s?|vint[oa]s?|gewonnene?)\b/iu, LOST = /\b(?:lost|verloren|perdue?s?|perdid[oa]s?|pers[oa])\b/iu;
/** The last steps by which closed cases are told apart ("Closed Won", "Closed Lost"), won before lost, else the most frequent first; none where all ended alike, or nearly each its own way. */
export function endsNamed(names: readonly string[], ends: readonly number[]): number[] {
  const held = new Map<number, number>();
  for (const end of ends) if (end >= 0) held.set(end, (held.get(end) ?? 0) + 1);
  const rank = (end: number) => WON.test(names[end]) ? 0 : LOST.test(names[end]) ? 1 : 2, found = [...held].sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1] || a[0] - b[0]).map(([end]) => end);
  const most = [...held].sort((a, b) => b[1] - a[1]).slice(0, ENDS), kept = new Set(most.map(([end]) => end));
  if (!ends.length || found.length < 2 && !found.some((end) => rank(end) < 2) || most.reduce((sum, [, cases]) => sum + cases, 0) < NEARLY_ALL * ends.length) return [];
  return found.filter((end) => kept.has(end));
}

export type FlowKind = "then" | "came" | "closed" | "gone" | "more" | "less" | "now";
export interface FlowPart { kind: FlowKind; /** The step they ended with. */ end?: number; what: string; cases: number; /** Above nothing, whichever way it counts. */ amount: number; /** Those of the later export, by their places in the table. */ held: number[]; }
/** Which way a part counts: +1 what came in, -1 what was closed, 0 the sums at either end. */
export const flowSign = (kind: FlowKind): -1 | 0 | 1 => kind === "came" || kind === "more" ? 1 : kind === "then" || kind === "now" ? 0 : -1;

/** What one case adds to each part: the sums of the parts lead from the first to the last. */
type Put = (kind: FlowKind, amount: number, end?: number) => void;
function eachMove(flow: Flow, { label, values }: ChosenAmount, /** `index`: its place, in the later export where that has it; `now`: -1 where it has not. */ put: (index: number, now: number) => Put): void {
  const paid = leftToPay(label), of = (index: number) => index < 0 || Number.isNaN(values[index]) ? 0 : values[index];
  for (const { was, now, fate, end } of flow.became) {
    const to = put(now < 0 ? was : now, now), before = of(was), known = now >= 0 && !Number.isNaN(values[now]), after = fate === "open" ? of(now) : known && !paid ? values[now] : before, more = after - before;
    to("then", before);
    // Of a bill that is paid nothing is left to pay: that is no change of it.
    if (Math.abs(more) > 0.005) to(more > 0 ? "more" : "less", Math.abs(more));
    if (fate === "open") to("now", after); else to(fate, after, end);
  }
  for (const { now, open, end } of flow.came) { const to = put(now, now), own = of(now); to("came", own); if (open) to("now", own); else to("closed", own, end); }
}

const flowText = (kind: FlowKind, day: string, later: string, paid: boolean): string => ({ then: `Open on ${day}`, came: "Came in since", closed: "Closed since", gone: "Not in the later export", more: "Went up since", less: paid ? "Paid in part since" : "Went down since", now: `Open on ${later}` })[kind];
const closedText = (names: readonly string[], end: number | undefined) => end === undefined ? "Closed since" : names[end];

/** From what the open cases came to then to what they do now; null where no amount of money is added up, or nothing was open at either end. */
export function flowParts(table: FlatCases, flow: Flow | undefined, day: string, later: string, amount: ChosenAmount | null): FlowPart[] | null {
  if (!flow || !addsUp(amount)) return null;
  const paid = leftToPay(amount!.label), ends = endsNamed(table.names, [...flow.became, ...flow.came.filter(({ open }) => !open)].filter((own) => !("fate" in own) || own.fate === "closed").map(({ end }) => end));
  const make = (kind: FlowKind, end?: number): FlowPart => ({ kind, ...(end === undefined ? {} : { end }), what: kind === "closed" ? closedText(table.names, end) : flowText(kind, day, later, paid), cases: 0, amount: 0, held: [] });
  const closed = ends.map((end) => make("closed", end)), other = make("closed"), rest = Object.fromEntries((["then", "came", "gone", "more", "less", "now"] as const).map((kind) => [kind, make(kind)])) as Record<FlowKind, FlowPart>;
  if (ends.length) other.what = "Closed otherwise";
  eachMove(flow, amount!, (_, now) => (kind, own, end) => { const part = kind === "closed" ? closed.find((item) => item.end === end) ?? other : rest[kind]; part.cases++; part.amount += own; if (now >= 0) part.held.push(now); });
  if (!rest.then.cases || !rest.now.cases || !rest.then.amount && !rest.now.amount) return null;
  return [rest.then, rest.came, ...closed, other, rest.gone, rest.more, rest.less, rest.now].filter(({ kind, cases }) => cases || flowSign(kind) === 0);
}

const count = (value: number) => value.toLocaleString("en-US"), money = (value: number) => amountText(roughly(value));
/** "+4,500", "−1,200"; the sums at either end without a sign. */
export const flowAmount = ({ kind, amount }: Pick<FlowPart, "kind" | "amount">): string => { const own = money(amount); return own === "0" ? "0" : `${["−", "", "+"][flowSign(kind) + 1]}${own}`; };
export const FLOW_PART = "What the open cases are worth, then and now";
export const flowHeads = (amount: ChosenAmount): string[] => ["", "Cases", amount.label];
export const flowCells = (part: FlowPart): string[] => [part.what, count(part.cases), flowAmount(part)];

/** The cases of a part as a filter names them: "cases that ended with “Closed Won” since 6 Jul 2026". */
export const flowCases = ({ kind, what, end }: FlowPart, { label }: ChosenAmount, day: string): string => ({ then: `cases open on ${day}`, came: `cases come in since ${day}`, closed: end === undefined ? `cases closed since ${day}` : `cases that ended with “${what}” since ${day}`, gone: "", more: `cases whose “${label}” went up since ${day}`, less: leftToPay(label) ? `cases paid in part since ${day}` : `cases whose “${label}” went down since ${day}`, now: "open cases" })[kind];

/** "“Amount” of the open cases went from 215,300 to 198,100, 17,200 less: 45,000 came in, 30,100 ended with “Closed Won” and 25,000 with “Closed Lost”, and 7,100 came off those open still." */
export function flowSentence(parts: readonly FlowPart[], amount: ChosenAmount): ComparisonText[] {
  const first = parts[0], last = parts[parts.length - 1], by = last.amount - first.amount, paid = leftToPay(amount.label), even = money(Math.abs(by)) === "0", named = parts.some(({ end }) => end !== undefined);
  let ended = false;
  const said = parts.slice(1, -1).filter(({ amount: own }) => money(own) !== "0").map(({ kind, end, what, amount: own }) => {
    if (kind === "closed" && end !== undefined) { const again = ended; ended = true; return `${money(own)} ${again ? "" : "ended "}with “${what}”`; }
    return `${money(own)} ${kind === "came" ? "came in" : kind === "closed" ? named ? "was closed otherwise" : "was closed" : kind === "gone" ? "is not in the later export" : kind === "more" ? "was added to cases already open" : paid ? "was paid in part" : "was taken off cases already open"}`;
  });
  return [`“${amount.label}” of the open cases ${even ? "is as it was, " : `went from ${money(first.amount)} to `}`, { b: money(last.amount) }, even ? "" : `, ${money(Math.abs(by))} ${by > 0 ? "more" : "less"}`, said.length ? `: ${said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}` : said[0]}.` : "."];
}

export interface FlowRow { name: string; none?: true; /** What each of the columns comes to, with its sign. */ amounts: number[]; }
/** What the rows can be: the columns that say what kind of case it is. */
export const flowChoices = (table: FlatCases, { became, came }: Flow): { id: string; label: string }[] =>
  table.offsets ? oldChoices(table, { words: "", then: became.map(({ was }) => was), now: came.map(({ now }) => now) }).filter(({ id }) => id !== OLD_BY_STEP) : [];
/** A row for each value of a column, those worth the most now first: what was open, what came in, what was closed and changed, what is open. */
export function flowRows(table: FlatCases, flow: Flow, by: string, parts: readonly FlowPart[], amount: ChosenAmount): { heads: string[]; rows: FlowRow[]; all: FlowRow } {
  const changed = parts.some(({ kind }) => kind === "more" || kind === "less"), columns = parts.filter(({ kind }) => kind !== "more" && kind !== "less" && kind !== "now"), width = columns.length + Number(changed) + 1;
  const nameOf = rowNames(table, by), held = new Map<string, FlowRow>(), make = (name: string, none = false): FlowRow => ({ name, ...(none ? { none: true as const } : {}), amounts: new Array<number>(width).fill(0) }), all = make("All");
  const otherwise = columns.findIndex(({ kind, end }) => kind === "closed" && end === undefined), placeOf = (kind: FlowKind, end?: number): number => {
    if (kind === "now") return width - 1;
    if (kind === "more" || kind === "less") return width - 2;
    if (kind !== "closed") return columns.findIndex((part) => part.kind === kind);
    const own = columns.findIndex((part) => part.kind === "closed" && part.end === end && end !== undefined);
    return own < 0 ? otherwise : own;
  };
  eachMove(flow, amount, (index) => {
    const name = nameOf(index);
    let row = held.get(name);
    if (!row) held.set(name, row = name ? make(name) : make("(none given)", true));
    return (kind, worth, end) => { const place = placeOf(kind, end), signed = (flowSign(kind) || 1) * worth; row.amounts[place] += signed; all.amounts[place] += signed; };
  });
  const last = ({ amounts }: FlowRow) => amounts[width - 1];
  return { heads: [...columns.map(({ what }) => what), ...(changed ? ["Changed since"] : []), parts[parts.length - 1].what], all, rows: [...held.values()].filter(({ amounts }) => amounts.some((own) => Math.abs(own) > 0.005)).sort((a, b) => Number(a.none ?? false) - Number(b.none ?? false) || last(b) - last(a) || b.amounts[0] - a.amounts[0] || a.name.localeCompare(b.name, "en", { numeric: true })) };
}
/** The cells of such a row: the sums at either end as they are, what lies between with its sign. */
export const flowRowCells = ({ name, amounts }: FlowRow): string[] => [name, ...amounts.map((own, at) => { const text = money(Math.abs(own)); return text === "0" ? "–" : at === 0 || at === amounts.length - 1 ? money(own) : `${own < 0 ? "−" : "+"}${text}`; })];

/** Columns that have a sheet each in the workbook. */
const BY_SHEETS = 3;
/** For the workbook: from the one sum to the other, for each customer, and each case by itself. */
export function flowSheets(table: FlatCases, flow: Flow, day: string, later: string, amount: ChosenAmount | null): SheetTable[] {
  const parts = flowParts(table, flow, day, later, amount);
  if (!parts) return [];
  const choices = flowChoices(table, flow), [by] = choices, nameOf = by ? rowNames(table, by.id) : null, named = new Set(parts.map(({ end }) => end)), { values, label } = amount!;
  const whatOf = (fate: Became["fate"], end: number) => fate === "open" ? "Open still" : fate === "gone" ? "Not in the later export" : named.has(end) ? table.names[end] : "Closed since", cell = (index: number) => index < 0 ? null : amountCell(values[index]);
  const line = (index: number, what: string, was: number, now: number) => [table.ids[index], ...(nameOf ? [nameOf(index) || null] : []), what, cell(was), cell(now)];
  return [
    { name: "Worth then and now", about: `From what the open cases came to on ${day} to what they do on ${later}: each line is added or taken off.`, columns: [{ header: "" }, { header: "Cases", kind: "count" }, { header: label }], rows: parts.map((part) => [part.what, part.cases, amountCell((flowSign(part.kind) || 1) * part.amount)]) },
    ...choices.slice(0, BY_SHEETS).map((own) => ({ own, found: flowRows(table, flow, own.id, parts, amount!) })).filter(({ found }) => found.rows.length > 1).map(({ own, found }): SheetTable => ({ name: `Worth by ${own.label}`, about: `“${label}” of the open cases, then and now.`, columns: [{ header: own.label }, ...found.heads.map((header) => ({ header }))], rows: [...found.rows, found.all].map(({ name, amounts }) => [name, ...amounts.map(amountCell)]) })),
    { name: "Worth, one by one", about: `Each case open on ${day} or come in since.`, columns: [{ header: "Case" }, ...(nameOf ? [{ header: by.label }] : []), { header: "Since" }, { header: `${label}, ${day}` }, { header: `${label}, ${later}` }],
      rows: [...flow.became.map(({ was, now, fate, end }) => line(now < 0 ? was : now, whatOf(fate, end), was, now)), ...flow.came.map(({ now, open, end }) => line(now, open ? "Came in since" : `Came in since: ${end >= 0 ? table.names[end] : "closed"}`, -1, now))], size: flow.became.length + flow.came.length },
  ];
}
