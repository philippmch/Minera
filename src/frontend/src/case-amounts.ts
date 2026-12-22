// Round LM-C94: how much the cases are worth. A log of purchases, invoices or
// claims carries an amount with each case, and "how much is it" was never
// answered: the amounts were ranges to split the cases by, not something to
// add up. The numbers each case has beside its events are kept here as arrays
// (as case-dates.ts keeps its dates), so that the cases of a value, of a group
// or of the whole log can be added up. One of them at a time is: the one whose
// name says it is an amount, or the one picked.

import { useSyncExternalStore } from "react";
export { amountCell, amountShort, amountText } from "./amount-text";
import { restatesDuration } from "./attribute-breakdown";
import { inChunks, type Slices } from "./slices";
import { readStored, writeStored } from "./storage";
import { middleOf } from "./timing-overview";
import type { Trace } from "./types";

/** A case's amount when it changes on the way: the last one given, or all of them (each payment, each step's cost) added up. */
export type AmountHow = "last" | "added";

export interface AmountColumn {
  /** "case:Amount" or "event:Amount", as the breakdowns name columns. */
  id: string;
  label: string;
  /** Each case's last one, NaN without any. */
  last: Float64Array;
  /** Each case's added up; null for a column that never changes within a case, whose value would count once an event. */
  added: Float64Array | null;
  /** What its name and its values say it is; null for a number that may be anything ("Priority", "Age"). */
  likely: AmountHow | null;
}

export interface CaseAmounts {
  /** Amounts of money first, then quantities, then the other numbers. */
  columns: readonly AmountColumn[];
  /** The currencies the log's currency column holds: several cannot be added up. */
  currencies: readonly string[];
}

export interface ChosenAmount { id: string; how: AmountHow; label: string; values: Float64Array; }

/** What some cases come to: `cases` of them carry the amount. */
export interface AmountFigures { cases: number; total: number; median: number; mean: number; }

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
/** Cases read to find the columns of numbers, spread over the log; numbers kept at most. */
const SAMPLED = 400, COLUMNS = 8;

/** "paymentAmount", "NET_VALUE", "Order value (EUR)" as words. */
const wordsOf = (label: string) => label.replace(/^\w+:/u, "").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").toLowerCase().split(/[^\p{L}%]+/u).filter(Boolean);
const MONEY = /^(?:amounts?|amt|costs?|prices?|revenues?|sales|turnover|totals?|subtotal|sum|fees?|expenses?|payments?|paid|budget|worth|charges?|premium|salary|spend|cash|fines?|debit|credit|金額|金额|сумма|стоимость|tutar|částka|összeg|summa|suma|(?:\p{L}*(?:betrag|betrags|preis|preise|kosten|summe|umsatz|umsätze|erlös|erlöse|gebühr|gebühren|honorar|warenwert|auftragswert|bestellwert|nettowert|bruttowert|rechnungswert|gesamtwert|schadenshöhe))|montants?|co[uû]ts?|prix|importes?|precio|costes?|costos?|valor|bedrag|bedragen|kosten|prijs|importo|prezzo|costo|kwota|wartość|cena|belopp|beløb|beløp)$/u;
/** "Value" may be a sensor's: only beside a word that says of what ("Order value", "Net value"). */
const VALUE = /^(?:value|wert)$/u, VALUE_OF = /^(?:net|gross|order|invoice|contract|purchase|deal|claim|case|item|total|po|document|transaction|asset|goods|estimated|expected|opportunity|project|insured|loan|policy|repair|quote|offer|shipment|customer|netto|brutto|eur|usd|gbp|chf)$/u;
/** Round LM-C95: "Brutto", "Net" as a column of its own (PayPal, payroll); beside another word ("Gross weight") that one tells. */
const ALONE = /^(?:gross|net|brutto|netto|bruto|neto|brut|soll|haben)$/u;
const QUANTITY = /^(?:quantity|quantities|qty|units|pieces|pcs|weight|volume|hours|effort|\p{L}*(?:menge|stückzahl|gewicht|stunden|aufwand)|anzahl|quantité|cantidad|aantal|quantità)$/u;
/** Adding these up says nothing: one unit's price, a share, an average, a limit, a number that names something. */
const NO_SUM = /^(?:hourly|daily|weekly|monthly|per|pro|each|unit|rate|rates|ratio|percent|percentage|pct|%|prozent|avg|average|mean|median|score|rating|min|max|minimum|maximum|limit|threshold|target|exchange|discount|interest|tax|vat|mwst|ust|steuersatz|index|factor|einzelpreis|stückpreis|einheitspreis|durchschnitt\p{L}*)$/u;
const NAMES = /^(?:id|ids|no|nr|num|number|nummer|numéro|numero|code|codes|key|year|jahr|month|monat|week|woche|day|tag|zip|plz|postal|postcode|phone|telefon|version|latitude|longitude|lat|lon|lng|age|alter|priority|priorität|severity|level|rank|line|row|zeile|position|pos|sequence|step|status|flag|days?|minutes?|seconds?|duration|dauer|tage|minuten|time|zeit)$/u;
/** Amounts that come one by one, each on its own event. */
const FLOWS = /^(?:costs?|fees?|expenses?|payments?|paid|charges?|debit|credit|soll|haben|\p{L}*(?:kosten|gebühr|gebühren|zahlung|zahlungen)|co[uû]ts?|costes?|costos?|costo|hours|stunden|effort|aufwand)$/u;
/** Amounts that already are the sum so far, or what is left. */
const STANDING = /^(?:totals?|cumulative|cumulated|accumulated|balance|open|outstanding|remaining|saldo|offen|kumuliert|gesamt\p{L}*|restbetrag|requested|approved)$/u;
const CURRENCY_NAME = /^(?:currency|curr|waers|währung|waehrung|devise|moneda|valuta|divisa)$/u;

type Kind = 0 | 1 | 2;
/** 2 for money, 1 for a quantity, 0 for another number; null for one that names something or cannot be added up. */
export function amountKind(label: string): Kind | null {
  const words = wordsOf(label);
  if (words.some((word) => NO_SUM.test(word))) return null;
  // "Cost code" and "Payment no", but "Line total": the last word, before any unit in brackets, is what the column is.
  const own = wordsOf(label.replace(/[([].*$/u, "")), end = own[own.length - 1] ?? "";
  if (NAMES.test(end)) return null;
  if (own.length === 1 && ALONE.test(end)) return 2;
  if (words.some((word) => MONEY.test(word)) || (words.some((word) => VALUE.test(word)) && words.some((word) => VALUE_OF.test(word)))) return 2;
  if (words.some((word) => QUANTITY.test(word))) return 1;
  return words.some((word) => NAMES.test(word)) ? null : 0;
}

const filled = (value: string | null | undefined): value is string => value !== null && value !== undefined && value !== "";

export function* caseAmountSlices(traces: readonly Trace[]): Slices<CaseAmounts> {
  const size = traces.length, seen = new Map<string, { level: "case" | "event"; key: string; filled: number; numbers: number; kind: Kind }>();
  const money = new Map<string, { level: "case" | "event"; key: string }>(), skipped = new Set<string>();
  const see = (level: "case" | "event", key: string, value: string | null | undefined) => {
    if (!filled(value) || key === "concept:name") return;
    const id = `${level}:${key}`;
    if (skipped.has(id)) return;
    let column = seen.get(id);
    if (!column) {
      if (wordsOf(key).some((word) => CURRENCY_NAME.test(word))) { money.set(id, { level, key }); skipped.add(id); return; }
      const kind = amountKind(key);
      if (kind === null) { skipped.add(id); return; }
      seen.set(id, column = { level, key, filled: 0, numbers: 0, kind });
    }
    column.filled++;
    if (NUMBER.test(value.trim())) column.numbers++;
  };
  const step = Math.max(1, Math.floor(size / SAMPLED));
  for (let index = 0; index < size; index += step) {
    const { attributes, events } = traces[index];
    if (attributes) for (const key in attributes) see("case", key, attributes[key]);
    // Long cases by some of their events: a payment comes late, an amount first.
    const stride = Math.max(1, Math.floor(events.length / 40));
    for (let at = 0; at < events.length; at += stride) { const own = events[at].attributes; if (own) for (const key in own) see("event", key, own[key]); }
  }
  yield;
  const picked = [...seen].filter(([, column]) => column.numbers >= 0.95 * column.filled)
    // A case's own amount before the same one on its events.
    .filter(([, column]) => column.level === "case" || !seen.has(`case:${column.key}`))
    .sort(([, a], [, b]) => b.kind - a.kind).slice(0, COLUMNS);
  const found: { column: AmountColumn; kind: Kind }[] = [];
  for (const [id, { level, key, kind }] of picked) {
    const last = new Float64Array(size).fill(NaN), sums = level === "event" ? new Float64Array(size).fill(NaN) : null;
    // Neighbouring values within a case, those that are the same, and events with one on a step that had one before.
    let pairs = 0, same = 0, again = 0, events = 0, cells = 0, whole = true;
    const values = new Set<number>(), steps = new Set<number>();
    const read = (text: string) => { const value = Number(text); if (values.size < 5000) values.add(value); if (!Number.isInteger(value)) whole = false; return value; };
    yield* inChunks(size, (from, to) => {
      for (let index = from; index < to; index++) {
        const trace = traces[index];
        if (!sums) {
          const text = trace.attributes?.[key]?.trim();
          if (text && NUMBER.test(text)) { last[index] = read(text); cells++; }
          continue;
        }
        let before = NaN, sum = 0;
        steps.clear();
        events += trace.events.length;
        for (const event of trace.events) {
          const text = event.attributes?.[key]?.trim();
          if (!text || !NUMBER.test(text)) continue;
          const value = read(text);
          cells++; sum += value;
          if (!Number.isNaN(before)) { pairs++; if (value === before) same++; }
          if (steps.has(event.activity)) again++; else steps.add(event.activity);
          before = value;
        }
        if (!Number.isNaN(before)) { last[index] = before; sums[index] = sum; }
      }
    });
    const words = wordsOf(key), flows = words.some((word) => FLOWS.test(word)) && !words.some((word) => STANDING.test(word));
    // The same fee charged for each reminder: all of them count, though it never changes.
    const charged = flows && cells < 0.8 * events && pairs > 0 && again >= 0.5 * pairs, varies = pairs > same || charged;
    // One number everywhere (a version, all zeros) adds up to a count of the cases.
    if (values.size < 2 && !charged) continue;
    // Whole numbers of their own in nearly every case name it (an order's number): no amount unless called one.
    if (kind === 0 && whole && values.size >= 0.9 * Math.min(cells, 5000) && cells > 12) continue;
    if (kind < 2 && restatesDuration(traces, (trace) => trace.attributes?.[key] ?? lastOf(trace, key))) continue;
    const comes = charged || !words.some((word) => STANDING.test(word)) && same < 0.5 * pairs && (flows || cells >= 0.8 * events || again >= 0.5 * pairs);
    found.push({ kind, column: { id, label: key.replace(/^\w+:/u, ""), last, added: varies ? sums : null, likely: kind ? varies && comes ? "added" : "last" : null } });
  }
  const currencies = new Set<string>();
  for (const { level, key } of money.values()) yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      const { attributes, events } = traces[index];
      if (level === "case") { const value = attributes?.[key]?.trim(); if (value) currencies.add(value); } else for (const event of events) { const value = event.attributes?.[key]?.trim(); if (value) currencies.add(value); }
    }
  });
  // Of the amounts, the one that most cases carry: the invoice before the reminder fee.
  const carried = ({ last }: AmountColumn) => last.reduce((sum, value) => sum + (Number.isNaN(value) ? 0 : 1), 0);
  return { columns: found.map((item) => ({ ...item, cases: carried(item.column) })).sort((a, b) => b.kind - a.kind || b.cases - a.cases).map(({ column }) => column), currencies: [...currencies].sort() };
}

const lastOf = (trace: Trace, key: string) => { for (let at = trace.events.length - 1; at >= 0; at--) { const value = trace.events[at].attributes?.[key]; if (filled(value)) return value; } return null; };

const known = new WeakMap<readonly Trace[], CaseAmounts>();
/** The amounts of a log's cases, read once. */
export function* amountsOfLogSlices(traces: readonly Trace[]): Slices<CaseAmounts> {
  let amounts = known.get(traces);
  if (!amounts) known.set(traces, amounts = yield* caseAmountSlices(traces));
  return amounts;
}

/** Two logs' amounts as one, the second log's cases after the first's: the columns both have. */
export function joinAmounts(a: CaseAmounts | undefined, b: CaseAmounts | undefined): CaseAmounts {
  const join = (first: Float64Array, second: Float64Array) => { const all = new Float64Array(first.length + second.length); all.set(first); all.set(second, first.length); return all; };
  const columns = (a?.columns ?? []).flatMap((first): AmountColumn[] => {
    const second = b?.columns.find((column) => column.id === first.id) ?? b?.columns.find((column) => column.label === first.label);
    // One that changes within the cases of one log only: there added up, in the other what it is.
    return second ? [{ ...first, last: join(first.last, second.last), added: first.added || second.added ? join(first.added ?? first.last, second.added ?? second.last) : null }] : [];
  });
  return { columns, currencies: [...new Set([...a?.currencies ?? [], ...b?.currencies ?? []])].sort() };
}

/** What was picked to add up, the latest first: a column and how, or (`how` null) none of the columns named. */
export type AmountPick = { ids: readonly string[]; how: AmountHow | null };
const PICKS = "minera.amounts";
let picks: readonly AmountPick[] | null = null;
const listeners = new Set<() => void>();
function storedPicks(): readonly AmountPick[] {
  if (picks) return picks;
  try {
    const kept: unknown = JSON.parse(readStored(PICKS) ?? "[]");
    picks = Array.isArray(kept) ? kept.filter((item): item is AmountPick => Array.isArray(item?.ids) && item.ids.every((id: unknown) => typeof id === "string") && (item.how === null || item.how === "last" || item.how === "added")) : [];
  } catch { picks = []; }
  return picks;
}
export function pickAmount(pick: AmountPick): void {
  picks = [pick, ...storedPicks().filter((other) => other.ids.join("\n") !== pick.ids.join("\n"))].slice(0, 50);
  writeStored(PICKS, JSON.stringify(picks));
  for (const listener of listeners) listener();
}
export const useAmountPicks = (): readonly AmountPick[] => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, storedPicks, storedPicks);

/** The amount to add up: the one picked last of those the log has, else the one its name says; null for none. */
export function chosenAmount(amounts: CaseAmounts | null | undefined, picked: readonly AmountPick[] = storedPicks()): ChosenAmount | null {
  if (!amounts?.columns.length) return null;
  const take = (column: AmountColumn, how: AmountHow): ChosenAmount => ({ id: column.id, how, label: column.label, values: how === "added" ? column.added ?? column.last : column.last });
  for (const { ids, how } of picked) {
    if (how === null) { if (amounts.columns.every((column) => ids.includes(column.id))) return null; continue; }
    const column = amounts.columns.find((item) => item.id === ids[0]);
    if (column) return take(column, how);
  }
  const likely = amounts.columns.find((column) => column.likely);
  return likely && amounts.currencies.length < 2 ? take(likely, likely.likely!) : null;
}

export function amountFigures(values: ArrayLike<number>, holds?: (index: number) => boolean): AmountFigures {
  const own: number[] = [];
  let total = 0;
  for (let index = 0; index < values.length; index++) if (!Number.isNaN(values[index]) && (!holds || holds(index))) { own.push(values[index]); total += values[index]; }
  const sorted = Float64Array.from(own).sort();
  return { cases: own.length, total, median: sorted.length ? middleOf(sorted) : NaN, mean: sorted.length ? total / sorted.length : NaN };
}

/** "The last Amount of each case", for the pick: how a column's values within a case become one. */
export function amountOptions({ columns }: CaseAmounts): { column: AmountColumn; how: AmountHow; words: string }[] {
  return columns.flatMap((column) => column.added ? [
    { column, how: "last" as const, words: `${column.label}: the last one of each case` }, { column, how: "added" as const, words: `${column.label}: all of a case added up` },
  ] : [{ column, how: "last" as const, words: column.label }]);
}

/** "Amount, all of a case added up": said once where a column changes within its cases, so that nobody takes one reading for the other. */
export const amountReading = (amounts: CaseAmounts, amount: ChosenAmount): string =>
  !amounts.columns.find((column) => column.id === amount.id)?.added ? "" : amount.how === "added" ? "all of a case added up" : "the last one of each case";
