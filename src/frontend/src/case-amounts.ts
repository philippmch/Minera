// Round LM-C94: how much the cases are worth. A log of purchases, invoices or
// claims carries an amount with each case, and "how much is it" was never
// answered: the amounts were ranges to split the cases by, not something to
// add up. The numbers each case has beside its events are kept here as arrays
// (as case-dates.ts keeps its dates), so that the cases of a value, of a group
// or of the whole log can be added up. One of them at a time is: the one whose
// name says it is an amount, or the one picked.

import { useSyncExternalStore } from "react";
import { amountText } from "./amount-text";
export { amountCell, amountShare, amountShort, amountText } from "./amount-text";
import { restatesDuration } from "./attribute-breakdown";
import { personNamed } from "./csv-column-guess";
import { areDates, areYears } from "./number-bands";
import { codedColumn, codedEvents, readColumns } from "./event-codes";
import { cellAt, leanLog } from "./lean-cases";
import { inChunks, sharedSlices, type Slices } from "./slices";
import { writtenAsCodes } from "./measures";
import { leftToPay } from "./left-to-pay";
import { onlyOpen } from "./still-open";
import { LIFECYCLE_COMPLETE, LIFECYCLE_START, findStartSource, SEEN_UNTIL } from "./step-durations";
import { readStored, writeStored } from "./storage";
import { middleOf } from "./timing-overview";
import type { Trace } from "./types";
import { ascending } from "./sorted";

/**
 * A case's amount when it changes on the way: the last one given, or all of them (each payment, each step's cost) added
 * up; of a column with money in and out, what came in or what went out alone.
 */
export type AmountHow = "last" | "added" | "in" | "out";

/** Round LM-C96: the two sides of an amount: above and below nothing, a debit and a credit column, or a column that says which. */
export interface AmountSides {
  /** What came in and what went out of each case, both above nothing; NaN for a case without any. */
  in: Float64Array;
  out: Float64Array;
  /** What is left of the two. */
  net: Float64Array;
  /** "Gross (money in)", "Gross (money out)", "Gross (in less out)"; "Debit", "Credit", "Debit less Credit". */
  names: { in: string; out: string; net: string; /** What is left, without the column's name: "in less out". */ left: string };
}
/** Round LM-C96: each number of a column with the case and the step it stands on, for the amount at one step ("Final payment"). */
export interface AmountSteps { names: readonly string[]; cases: Uint32Array; steps: Uint16Array; values: Float64Array; }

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
  sides?: AmountSides;
  /** A balance after each booking: a sum already, not one to add up. */
  running?: boolean;
  /** Round LM-C316: the units a quantity is counted in, where a column beside it names several. */
  units?: readonly string[];
  /** Round LM-C242: each event's number is what its column says, with no other column to tell its side. */
  alone?: true;
  /** Where the number differs along the way and several steps carry one. */
  steps?: AmountSteps;
  /** Round LM-C97: a difference of two of the others, each case's actual amount less what was planned; NaN where one is missing. */
  against?: PlannedActual;
}

/** What was planned (budgeted, ordered, asked for) of each case, and what it came to. */
export interface PlannedActual { ids: { planned: string; actual: string }; names: { planned: string; actual: string }; planned: Float64Array; actual: Float64Array; }

export interface CaseAmounts {
  /** Amounts of money first, then quantities, then the other numbers. */
  columns: readonly AmountColumn[];
  /** The currencies the log's currency column holds: several cannot be added up. */
  currencies: readonly string[];
  /** Round LM-C242: columns of numbers that are no amounts to look for unasked, but can be asked for in a table of one's own. */
  others?: readonly OtherNumbers[];
}

/** Minutes booked, a score, a rate: known by name only, its numbers are read where they are asked for. */
export interface OtherNumbers {
  id: string;
  label: string;
  /** Minutes add up; a score, a rate and a temperature do not. */
  sums: boolean;
  /** It differs along the way of a case: each step has its own. */
  bySteps: boolean;
}

export interface ChosenAmount { id: string; how: AmountHow; label: string; values: Float64Array; /** Only what this step carries. */ step?: string; /** Actual less planned: not a sum of money anywhere. */ difference?: boolean; }

/** What some cases come to: `cases` of them carry the amount. */
export interface AmountFigures { cases: number; total: number; median: number; mean: number; }

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
/** Cases read to find the columns of numbers, spread over the log; numbers kept at most. */
const SAMPLED = 400, COLUMNS = 8, MOST_OTHERS = 20;

/** "paymentAmount", "NET_VALUE", "Order value (EUR)" as words. */
/** Round LM-C375: "Cost (inc VAT)", "Betrag inkl. MwSt.": with or without the tax, it is an amount, not a tax's rate. */
const TAXED = /(?:^|[^\p{L}])(?:incl?|including|inkl|inklusive|excl?|excluding|exkl|exklusive|zzgl|ohne|before|after|without|with|net of|plus|ttc|hors|con|sin|incluido|comprese|esclusa)[.\s]*(?:of\s+)?(?:vat|tax(?:es)?|gst|sales tax|mwst|mehrwertsteuer|ust|umsatzsteuer|btw|moms|tva|iva)(?![\p{L}])/giu;
const wordsOf = (label: string) => label.replace(/^\w+:/u, "").replace(TAXED, " ").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").toLowerCase().split(/[^\p{L}%]+/u).filter(Boolean);
const MONEY = /^(?:money|mrr|acv|tcv|gmv|amounts?|amt|costs?|prices?|revenues?|sales|turnover|totals?|subtotal|sum|fees?|expenses?|payments?|paid|budget|worth|raised|funding|invested|investment|charges?|premium|salary|spend|cash|fines?|debits?|credits?|deposits?|withdrawals?|soll|haben|einnahmen?|ausgaben?|金額|金额|сумма|стоимость|tutar|částka|összeg|summa|suma|(?:\p{L}*(?:betrag|betrags|preis|preise|kosten|summe|umsatz|umsätze|erlös|erlöse|gebühr|gebühren|honorar|warenwert|auftragswert|bestellwert|nettowert|bruttowert|rechnungswert|gesamtwert|prämie|prämien|entschädigung|entschädigungen|erstattung|erstattungen|rückstellung|rückstellungen|bedrag|belopp|beløp|beløb|kostnad|kostnader))|(?:schadens?|kredit|darlehens|förder)höhe|(?:auftrags|bestell|kredit|darlehens|finanzierungs|förder)volumen|provision|reserves?|indemnity|indemnit[ée]s?|indemnización|incurred|payouts?|refunds?|settlements?|commissions?|presupuestos?|presupuestado|preventivo|orçamento|honorarios|montants?|co[uû]ts?|prix|importes?|precio|costes?|costos?|valor|bedrag|bedragen|kosten|prijs|importo|prezzo|costo|kwota|wartość|cena|belopp|beløb|beløp|valore|valori|oner[ei]|imponibile|totale|canone|spes[ae]|cuotas?|pre[çc]os?|custos?|loyers?|miete|kaution|rent|koszty?|náklady|värde|pris|priser|omzet|omkostninger|arvo|hinta|maksu|fiyatı?|tutarı|iznos|cijena|költség|valoare|preț|\p{L}*(?:金額|金额|価格|价格|売上高?|금액|가격))$/u;
/** "Value" may be a sensor's: only beside a word that says of what ("Order value", "Net value"). */
const VALUE = /^(?:value|wert)$/u, VALUE_OF = /^(?:net|gross|order|invoice|contract|purchase|deal|claim|case|item|total|po|document|transaction|asset|goods|estimated|expected|opportunity|project|insured|loan|policy|repair|quote|offer|shipment|customer|netto|brutto|eur|usd|gbp|chf)$/u;
/** Round LM-C282: weights, and the words for the load alone and for the load with what it came on. */
const WEIGHED = /(?:^|[^a-z])(?:kg|t|to|tonnes?|tons?|lbs?|weight|gewicht|poids|peso)(?:[^a-z]|$)|gewicht/i, NET = /(?:^|[^a-z])(?:net|nett|netto|neto|neta)(?:[^a-z]|$)|nettogewicht/i, GROSS = /(?:^|[^a-z])(?:gross|brutto|bruto|brut|bruta)(?:[^a-z]|$)|bruttogewicht/i,
  /** Round LM-C323: the empty lorry's, of which "15,668,918 kg in all" says nothing. */
  TARE = /(?:^|[^a-z])(?:tare|tara|empty|unladen|leer)(?:[^a-z]|$)|leergewicht/i;
/** Round LM-C95: "Brutto", "Net" as a column of its own (PayPal, payroll); beside another word ("Gross weight") that one tells. */
const ALONE = /^(?:eur|usd|gbp|chf|pln|sek|nok|dkk|czk|huf|brl|jpy|inr|cny|aud|cad|gross|net|brutto|netto|bruto|neto|brut|soll|haben)$/u;
/** Round LM-C111: what somebody earns a year is no amount of a case: 3,600 applicants' salaries add up to nothing. What is paid out ("Net salary", "Salary paid") is. */
const PAY = /^(?:salary|salaries|wage|jahresgehalt|gehalt|salaire|salario|salaris|salário|ordenado|sueldo|stipendio|wynagrodzenie|\p{L}*lohn|lön|månadslön|lønn|løn|wages|earnings?)$/u, PAID_OUT = /^(?:net|gross|netto|brutto|paid|monthly)$/u;
const PAY_SAID = /^(?:expectations?|expected|asked|requested|wished|desired|offer|offered|range|band)$/u;
const QUANTITY = /^(?:quantity|quantities|qty|units|pieces|pcs|weight|volume|hours|effort|\p{L}*(?:menge|stückzahl|gewicht|stunden|aufwand)|anzahl|quantité|cantidad|aantal|quantità)$/u;
/** Adding these up says nothing: a measurement or a questionnaire's score (round LM-C99), one unit's price, a share, an average, a limit, a number that names something. */
const NO_SUM = /^(?:hourly|daily|weekly|monthly|per|pro|each|unit|rate|rates|ratio|percent|percentage|pct|%|prozent|avg|average|mean|median|scores?|ratings?|punktzahl|temp|temperatures?|temperatur|pressure|druck|humidity|feuchte|speed|geschwindigkeit|voltage|spannung|ph|pulse|puls|bpm|bmi|spo|phq|gad|mmse|moca|gcs|sofa|nps|csat|min|max|minimum|maximum|limit|threshold|target|exchange|discount|interest|tax|vat|mwst|ust|steuersatz|index|factor|mileage|odometer|kilometerstand|laufleistung|kilométrage|kilometraje|chilometraggio|einzelpreis|stückpreis|einheitspreis|durchschnitt\p{L}*)$/u;
const NAMES = /^(?:at|ts|type|typ|kind|class|category|block|lot|epoch|timestamp|id|ids|uid|uuid|guid|parent|no|nr|num|number|nummer|numéro|numero|code|codes|room|bed|zimmer|raum|bett|plant|werk|site|station|box|zone|ward|precinct|battalion|centres?|centers?|centros?|centri|org|organi[sz]ation|office|group|region|district|team|department|dept|element|object|branch|filiale|standort|store|warehouse|depot|lager|key|year|jahr|month|monat|week|woche|day|tag|zip|plz|postal|postcode|phone|telefon|version|build|release|revision|latitude|longitude|lat|lon|lng|breitengrad|längengrad|laengengrad|latitud|longitud|latitudine|longitudine|breedtegraad|lengtegraad|age|alter|priority|priorität|severity|level|rank|line|row|zeile|position|pos|sequence|seq|step|vorgang|arbeitsgang|arbeitsfolge|operation|avo|opération|operación|status|flag|document|dokument|beleg|belegnummer|days?|minutes?|seconds?|duration|dauer|tage|minuten|time|zeit)$/u;
/** Round LM-C113: SAP's columns of numbers that name something: a company code "1000", a plant, a fiscal year, a vendor. */
/** Round LM-C326: "Zipcode of Incident", wherever in the name it says so. */
const POSTAL = /^(?:zip|zipcodes?|postcodes?|postleitzahl|plz)$/u;
const SAP_KEY = /^(?:mandt|bukrs|werks|gjahr|vkorg|vtweg|spart|ekorg|ekgrp|kokrs|gsber|kostl|prctr|hkont|saknr|lifnr|kunnr|matnr|ebeln|ebelp|vbeln|posnr|belnr|buzei|aufnr|banfn|bnfpo|bwart|lgort|objnr|vgbel|vgpos|cpudt|cputm)$/u;
/** How many steps must have an amount for the one all cases begin with to be left out of account: a sum asked for and one granted are two. */
const WORKS = 3;
/** Amounts that come one by one, each on its own event. */
const FLOWS = /^(?:costs?|fees?|expenses?|payments?|paid|charges?|debits?|credits?|deposits?|withdrawals?|soll|haben|einnahmen?|ausgaben?|\p{L}*(?:kosten|gebühr|gebühren|zahlung|zahlungen)|co[uû]ts?|costes?|costos?|costo|hours|stunden|effort|aufwand|labou?r)$/u;
/** Amounts that already are the sum so far, or what is left. */
const STANDING = /^(?:totals?|cumulative|cumulated|accumulated|balance|open|outstanding|remaining|saldo|offen|kumuliert|gesamt\p{L}*|restbetrag|requested|approved)$/u;
const TOTAL = /^(?:totals?|gesamt\p{L}*)$/u, RUNNING = /^(?:cumulative|cumulated|accumulated|balance|saldo|kumuliert)$/u;
const CURRENCY_NAME = /^(?:currency|curr|waers|währung|waehrung|devise|moneda|valuta|divisa)$/u;

/** Round LM-C361: "Amount in local currency", "Amount in doc. curr.": SAP's lists name their amounts so, and it was taken for the column that says which currency it is, its amounts for currencies. */
const inCurrency = (label: string): boolean => { const words = wordsOf(label), at = words.findIndex((word) => word === "in" || word === "en"); return at > 0 && words.slice(0, at).some((word) => MONEY.test(word) || VALUE.test(word) || /^(?:balance|saldo|amnt)$/u.test(word)); };
/** And one that is the same for all of a company's bookings, whatever the customers pay in. */
const IN_ONE = /(?:local|company code|group|house|functional|reporting|base) (?:currency|curr|crcy)|(?:haus|konzern)wahrung/;
const inOneCurrency = (label: string): boolean => IN_ONE.test(label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]+/g, " ")) && inCurrency(label);

/** Round LM-C315: what a quantity is counted in: 5 pieces and 40 kg are not 45 of anything ("Qty in Un. of Entry: 46,230 in all"). */
const UNIT_NAME = /^(?:eun|bun|oun|uom|um|me|meins|erfme|meinh|vrkme|bstme|gmein|units?|unit of (?:measure(?:ment)?|entry)|(?:base|order|sales|quantity|qty) unit(?: of measure)?|\p{L}*einheit|unité|unidad(?: de medida)?|unità di misura|eenheid)$/iu,
  UNIT = /^(?:st|stk|stück|pc|pcs|pce|pieces?|ea|each|un|szt|kg|kgs|g|gr|mg|t|to|tons?|lbs?|oz|l|ltr|lt|ml|hl|gal|m|cm|mm|km|m²|m³|m2|m3|qm|cbm|cdm|ft|pal|pallets?|car|kar|ktn|krt|ctn|cartons?|cs|cases?|box|bx|boxes|bag|bt|bottles?|rol|rolls?|set|sets|pak|pack|pa|h|hr|hrs|std|min|dz|doz|kwh)$/iu,
  COUNTED = /^(?:quantity|quantities|qty|units|\p{L}*(?:menge|stückzahl)|anzahl|quantité|cantidad|aantal|quantità)$/u;
/** Whether a log's quantities are in several units, by the rows looked at: a second one on one row of fifty at least. */
function severalUnits(rows: readonly Record<string, string | null | undefined>[]): string[] | null {
  for (const key of Object.keys(rows[0] ?? {})) {
    if (!UNIT_NAME.test(key.replace(/[._]+/g, " ").trim())) continue;
    const often = new Map<string, number>(), written = new Map<string, string>();
    for (const row of rows) { const text = row[key]?.trim(), value = text?.toLowerCase(); if (value) { often.set(value, (often.get(value) ?? 0) + 1); written.set(value, text!); } }
    if (often.size > 1 && often.size <= 20 && [...often.keys()].filter((value) => UNIT.test(value)).length >= 0.75 * often.size && [...often.values()].sort((a, b) => b - a)[1] >= 0.02 * rows.length) return [...often].sort((a, b) => b[1] - a[1]).map(([value]) => written.get(value)!);
  }
  return null;
}

/** Two columns that are one amount's sides, the first above nothing: the word that differs between their names. */
const SIDE_WORDS: readonly (readonly [string, string])[] = [
  ["debit", "credit"], ["debits", "credits"], ["soll", "haben"], ["débit", "crédit"], ["debe", "haber"], ["dare", "avere"], ["debet", "credit"],
  ["in", "out"], ["incoming", "outgoing"], ["deposit", "withdrawal"], ["deposits", "withdrawals"], ["receipts", "payments"], ["charges", "payments"], ["charge", "payment"], ["income", "expense"], ["income", "expenses"],
  ["einnahme", "ausgabe"], ["einnahmen", "ausgaben"], ["eingang", "ausgang"], ["zahlungseingang", "zahlungsausgang"], ["einzahlung", "auszahlung"], ["einzahlungen", "auszahlungen"], ["entrate", "uscite"],
];
/** A column beside the amount that says which side it is on: SAP's S and H, a bank's CRDT and DBIT. */
const SIDE_VALUES: readonly (readonly [string, string])[] = [
  ["s", "h"], ["d", "c"], ["dr", "cr"], ["db", "cr"], ["debit", "credit"], ["soll", "haben"], ["crdt", "dbit"], ["in", "out"], ["incoming", "outgoing"], ["income", "expense"], ["einnahme", "ausgabe"], ["eingang", "ausgang"], ["+", "-"],
];
/** From this share of a column's numbers on is a sign a side, and not a slip; and from this share of the larger side on is their sum mostly what cancels out. */
const A_SIDE = 0.01, OPPOSED = 0.5;
/** A deal's amount put right at each stage stays close to what it was; payments one after the other are as large as they are. */
const NEAR = 0.2;
/** Steps whose amounts can be picked one by one, at most. */
const MOST_STEPS = 40;

/**
 * Round LM-C97: what an amount's name says of how far along it is: asked for, estimated or budgeted, agreed on or ordered,
 * and what it came to. Two amounts of the same thing at two of these are compared: what was planned and what came of it.
 */
const STAGES: readonly RegExp[] = [
  /^(?:requested|claimed|asked|applied|beantragt\p{L}*|gefordert\p{L}*|demandé|solicitado|aangevraagd)$/u,
  /^(?:planned|plan|budget|budgeted|estimated|estimate|expected|forecast|forecasted|quoted|quote|soll|geplant\p{L}*|geschätzt\p{L}*|erwartet\p{L}*|angebots|prévu|estimé|previsto|estimado|presupuesto|begroot|gepland|geraamd)$/u,
  /^(?:approved|granted|authori[sz]ed|contracted|contract|agreed|ordered|order|po|bestell|bestellt\p{L}*|auftrags|genehmigt\p{L}*|bewilligt\p{L}*|commandé|aprobado|pedido|goedgekeurd|besteld)$/u,
  /^(?:actual|actuals|real|final|invoiced|invoice|billed|spent|paid|settled|delivered|received|ist|tatsächlich\p{L}*|rechnungs|berechnet\p{L}*|bezahlt\p{L}*|gezahlt\p{L}*|geliefert\p{L}*|réel|facturé|payé|facturado|pagado|gefactureerd|betaald|werkelijk\p{L}*)$/u,
];
/** "Istkosten", "Bestellwert": the stage and the thing in one word. */
const STAGE_COMPOUND = /^(plan|soll|ist|budget|bestell|auftrags|angebots|rechnungs)(\p{L}{4,})$/u;
/** Words that say no more than that it is an amount, or of what currency: "Order value" and "Invoiced amount (EUR)" are of the same thing. */
const PLAIN_AMOUNT = /^(?:amounts?|amt|values?|costs?|totals?|sum|price|spend|expenses?|budget|betrag|wert|kosten|summe|preis|aufwand|montant|coûts?|importe|valor|costes?|costos?|bedrag|hours|stunden|quantity|qty|menge|units|net|gross|netto|brutto|in|eur|usd|gbp|chf|inr|k|of|the)$/u;
/** An amount without a stage that is what was spent: "Cost" beside "Budget". */
const SPENT = /^(?:amounts?|costs?|spend|expenses?|kosten|aufwand|coûts?|costes?|costos?|hours|stunden)$/u;

/** How far along an amount is (-1 where its name does not say) and what it is of. */
function stageOf(label: string): { stage: number; thing: string; spent: boolean } {
  const words = wordsOf(label).flatMap((word) => { const parts = STAGE_COMPOUND.exec(word); return parts ? [parts[1], parts[2]] : [word]; });
  const stage = words.reduce((found, word) => found >= 0 ? found : STAGES.findIndex((stage) => stage.test(word)), -1);
  return { stage, thing: words.filter((word) => !PLAIN_AMOUNT.test(word) && !STAGES.some((stage) => stage.test(word))).sort().join(" "), spent: words.some((word) => SPENT.test(word)) };
}

/** At most this many differences are offered. */
const DIFFERENCES = 3;
/** Each amount against the one before it: "Cost less Budget", "Paid less Approved" and "Approved less Claimed". */
function differences(found: readonly { column: AmountColumn; kind: Kind }[]): { column: AmountColumn; kind: Kind }[] {
  const named = found.filter(({ column, kind }) => kind > 0 && !column.running && !column.id.includes("|")).map((item) => ({ ...item, ...stageOf(item.column.label) })), out: { column: AmountColumn; kind: Kind }[] = [];
  for (const { column: planned, kind, stage, thing } of named) {
    if (stage < 0) continue;
    const same = named.filter((other) => other.column !== planned && other.kind === kind && other.thing === thing);
    const next = same.filter((other) => other.stage > stage).sort((a, b) => a.stage - b.stage)[0] ?? (stage === 1 ? same.find((other) => other.stage < 0 && other.spent) : undefined);
    if (!next || out.length === DIFFERENCES) continue;
    const actual = next.column, before = amountValues(planned, { how: planned.likely ?? "last" }), after = amountValues(actual, { how: actual.likely ?? "last" });
    const last = after.map((value, index) => { const less = value - before[index]; return Math.abs(less) < 1e-9 * Math.abs(value) ? 0 : less; });
    if (!last.some((value) => value)) continue;
    out.push({ kind, column: { id: `less:${actual.id}|${planned.id}`, label: `${actual.label} less ${planned.label}`, last, added: null, likely: null, against: { ids: { planned: planned.id, actual: actual.id }, names: { planned: planned.label, actual: actual.label }, planned: before, actual: after } } });
  }
  return out;
}

type Kind = 0 | 1 | 2;
const IN_MONEY = /[(\[（](?:원|円|元|[$€£₹₩¥₽₺₴₫฿₪]|руб\.?|грн\.?|zł|Kč|Ft|лв\.?)[)\]）]\s*$/u;
const TIME = /^(?:days?|weeks?|months?|years?|hours?|minutes?|seconds?|tage?|wochen?|monate?|jahre?|stunden|minuten|time|zeit)$/u;
/** Round LM-C242: "Minutes", "Duration (min)", "time_spent_seconds", "Talk Time": how long something took, written as a number. */
const LASTED = /^(?:hours?|hrs?|h|days?|nights?|minutes?|mins?|min|seconds?|secs?|sec|ms|millis|milliseconds|duration|dauer|stunden|std|minuten|sekunden|tage|time|zeit|\p{L}*(?:dauer|zeit|zeiten|minuten))$/u;
/** A name of the day or the clock is none: "Day of week", "Start time", "Hour of the day", "Timestamp". */
const CLOCK_NAMED = /(?:^| )(?:(?:hour|day|minute|week)s? of|(?:start|end|begin|finish|arrival|departure|unix|epoch|time|start|end|beginn|ende)(?: ?time| ?stamp| ?zeit)$|epoch)/u;
/** Whether a column that is no amount holds numbers a table can be asked for, and whether they add up. */
function otherNumbers(label: string): Pick<OtherNumbers, "sums"> | null {
  const words = wordsOf(label), plain = words.join(" ");
  if (words.some((word) => SAP_KEY.test(word) || POSTAL.test(word)) || words.length > 1 && /^(?:is|has|was)$/u.test(words[0]) || CLOCK_NAMED.test(plain)) return null;
  if (words.some((word) => NO_SUM.test(word) && !/^(?:min|per)$/u.test(word))) return { sums: false };
  const own = wordsOf(label.replace(/[([].*$/u, "")), end = own[own.length - 1] ?? "";
  if (LASTED.test(end) || words.length > own.length && LASTED.test(words[words.length - 1])) return { sums: true };
  return /^(?:age|alter)$/u.test(end) ? { sums: false } : null;
}
/** What a name says there are so many of, by its words: ["pages"] of "Number of pages"; null for one that says so of nothing. */
function countedThings(words: readonly string[]): readonly string[] | null {
  const [first = "", second = ""] = words;
  if (words.length > 2 && /^(?:number|no|nr|num|count)$/u.test(first) && second === "of") return words.slice(2);
  if (words.length > 1 && /^(?:num|nbr|n)$/u.test(first) && /[^su]s$/u.test(words[words.length - 1])) return words.slice(1);
  return words.length > 1 && /^counts?$/u.test(words[words.length - 1]) ? words.slice(0, -1) : null;
}
/** Round LM-C326: a price that does not say of what ("Price", "LastPx", "Preis"): of one piece, where another column says how many. */
const PRICE_ALONE = /^(?:(?:last|limit|stop|order|exec|execution|fill|trade|item|sell|sale|sales|selling|buy|purchase|list|net) )?(?:price|px|preis|prix|precio|prezzo|prijs|preço)$/u;
const PIECES = /^(?:quantity|quantities|qty|units|pieces|pcs|shares|menge|stückzahl|anzahl|quantité|cantidad|aantal|quantità|quantidade)$/u;
const priceAlone = (label: string): boolean => PRICE_ALONE.test(wordsOf(label.replace(/[([].*$/u, "")).join(" "));
/** 2 for money, 1 for a quantity, 0 for another number; null for one that names something or cannot be added up. */
export function amountKind(label: string): Kind | null {
  // Round LM-C361: "Open balance", "Outstanding GBP".
  if (leftToPay(label)) return 2;
  const words = wordsOf(label);
  // Round LM-C114: "is_customer_notified" is yes or no, whatever number says it.
  if (words.some((word) => NO_SUM.test(word) || SAP_KEY.test(word) || POSTAL.test(word)) || words.length > 1 && /^(?:is|has|was)$/u.test(words[0])) return null;
  // Round LM-C207: "Number of pages", "num_items", "No. of boxes" and "Line count" say how many, whatever of; "Number of days" is how long.
  const things = countedThings(words);
  if (things) return things.some((word) => TIME.test(word)) ? null : things.some((word) => QUANTITY.test(word)) ? 1 : 0;
  // "Cost code" and "Payment no", but "Line total": the last word, before any unit in brackets, is what the column is.
  const own = wordsOf(label.replace(/[([].*$/u, "")), end = own[own.length - 1] ?? "";
  // Round LM-C335: the value of a reference is a number that names something: a container's bookings ("documentReferenceValue") came to 91,202,232,310.
  if (/^(?:value|wert)$/u.test(end) && /^(?:reference|ref|references|referenz|identifier|key|id|barcode|tag|field|attribute|property)$/u.test(own[own.length - 2] ?? "")) return null;
  // Round LM-C180: "Cost centre" was added up to 6,193,800; it is written "Centre de coûts" and "Centro de coste", too.
  if (NAMES.test(end) || /^cent(?:re|er|ro)$/u.test(own[0] ?? "") || /#\s*$/u.test(label)) return null;
  // Round RG: "Salary expectation" was added up to 201,645,000: what somebody asks for or is offered is pay, too.
  const paid = PAY_SAID.test(end) ? own[own.length - 2] ?? "" : end;
  if (PAY.test(paid) && !own.some((word) => PAID_OUT.test(word))) return null;
  // "Total time in phase Payment (days)" is how long, not how much; "Hours" and "Effort" are.
  const long = own.some((word) => /^(?:time|duration|zeit|dauer)$/u.test(word));
  if (long && (/[([](?:days?|hours?|hrs?|h|minutes?|mins?|seconds?|secs?|s|tagen?|stunden|std|minuten|sekunden)[)\]]\s*$/iu.test(label) || !own.some((word) => MONEY.test(word) && !/^(?:totals?|sum|summe)$/u.test(word)))) return null;
  // Round LM-C238: nor are "Hours left" before each step was due, of which some are below zero, to be added up unasked.
  if (/^(?:hours?|days?|minutes?|stunden|tage|minuten) (?:left|late|early|overdue|until|to|before|after|zu|vor|nach)(?: |$)/u.test(own.join(" "))) return 0;
  if (own.length === 1 && ALONE.test(end)) return 2;
  // Round LM-C207: "Total pallets" are no money, "Total sales", "Order total" and "Total (EUR)" are.
  if (/^totals?$/u.test(own[0] ?? "") && own.length > 1 && !own.slice(1).some((word) => MONEY.test(word) || ALONE.test(word) || VALUE.test(word)) && (QUANTITY.test(end) || /[^su]s$/u.test(end))) return QUANTITY.test(end) ? 1 : 0;
  if (end === "size" && /^(?:deal|loan|contract|ticket|claim)$/u.test(own[own.length - 2] ?? "")) return 2;
  if (words.some((word) => MONEY.test(word)) || (words.some((word) => VALUE.test(word)) && words.some((word) => VALUE_OF.test(word)))) return 2;
  // Round LM-C304: "수리비 (원)", "金額 (円)": the unit csv-amounts.ts wrote behind the name says what the name's own language does.
  if (IN_MONEY.test(label)) return 2;
  if (words.some((word) => QUANTITY.test(word))) return 1;
  // Round LM-C206: a clinic's "Bill" and "Vet bill".
  if (end === "bill" && own[own.length - 2] !== "way") return 2;
  return words.some((word) => NAMES.test(word)) ? null : 0;
}

/** Round LM-C196: `amountText` for an amount of this name: money keeps its cents ("7.40"), a weight or a distance has none ("typically 7.4 a case"). */
export const amountTextOf = (label: string): (value: number) => string => amountKind(label) === 2 ? amountText : (value) => amountText(value).replace(/(\.\d*?)0+$/u, "$1").replace(/\.$/u, "");

/**
 * Round LM-C185: a share or a score: nobody adds them up, but they go from little to much. Of discounts of 0, 5, 10, 15, 20 and 25 percent each was a
 * kind of its own, so that quotes to new customers "with Discount % “20”" were refused more often, and nothing was said of 25.
 */
const SHARE = /^(?:percent|percentage|pct|%|prozent|pourcent\p{L}*|procent|porcentaje|percentuale|discount|rabatt|rabat|korting|remise|descuento|desconto|sconto|scores?|ratings?|punktzahl|punkte)$/u;
export const shareNamed = (label: string): boolean => { const words = wordsOf(label), own = wordsOf(label.replace(/[([].*$/u, "")); return words.some((word) => SHARE.test(word)) && !NAMES.test(own[own.length - 1] ?? "") && !SAP_KEY.test(own[own.length - 1] ?? ""); };

/** Round LM-C97: the column csv-amounts.ts keeps an amount's side in, where the file wrote it behind the number: "Amount Dr/Cr". */
export const SIDE_COLUMN = /^(.+) (?:dr|db|debit|d|s|soll)\/(?:cr|credit|c|h|haben)$/iu;

const filled = (value: string | null | undefined): value is string => value !== null && value !== undefined && value !== "";

const ID_WORD = /^(?:id|ids|mrn|npi|nr|no|number|nummer|numero|zip|plz|postcode|phone|telefon)$/u;
/** Whether the numbers have five digits or more, each the same count of them: numbers that name something. */
function sameLength(values: ReadonlySet<number>): boolean {
  let digits = 0;
  for (const value of values) { const own = String(Math.abs(value)).length; if (own < 5 || digits && own !== digits) return false; digits = own; }
  return digits > 0;
}

interface Seen { level: "case" | "event"; key: string; filled: number; numbers: number; kind: Kind; /** As written, some of them. */ texts: Set<string> }
/** Round LM-C379: so many are looked at for whether they are written as codes are: a ferry's sailings "0630", "0900" and "1300" went in the range "900 – 1,499". */
const TEXTS = 200;
/** Where an amount stands: a column, or two that are its sides, and how a case's or an event's cells read. */
interface Source { id: string; level: "case" | "event"; key: string; kind: Kind; words: readonly string[]; read: (cells: Record<string, string | null | undefined>) => number; names?: AmountSides["names"]; /** What its column says, and nothing else. */ alone?: true }

export const numberIn = (value: string | null | undefined): number => { const text = value?.trim(); return text && NUMBER.test(text) ? Number(text) : NaN; };
/** "Gross (money in)", "Amount ($, money in)": one pair of brackets. */
const sided = (label: string, words: string) => label.endsWith(")") ? `${label.slice(0, -1)}, ${words})` : `${label} (${words})`;
const sideNames = (label: string, first: string, second: string, left = `${first} less ${second}`): AmountSides["names"] => ({ in: sided(label, first), out: sided(label, second), net: sided(label, left), left });
const labelOf = (key: string) => key.replace(/^\w+:/u, "");

/** "Debit" and "Credit", "Money in" and "Money out": the columns whose names differ by the side alone, the first side first. */
function sidePairs(columns: readonly Seen[]): [Seen, Seen][] {
  const pairs: [Seen, Seen][] = [], taken = new Set<Seen>();
  for (const [one, other] of SIDE_WORDS) for (const first of columns) {
    const words = wordsOf(first.key), at = words.indexOf(one);
    if (at < 0 || taken.has(first)) continue;
    const wanted = words.map((word, place) => place === at ? other : word).join(" ");
    const second = columns.find((column) => column.level === first.level && !taken.has(column) && column !== first && wordsOf(column.key).join(" ") === wanted);
    if (second) { pairs.push([first, second]); taken.add(first).add(second); }
  }
  return pairs;
}

/** Round LM-C324: cases looked at for how long their last state was seen: such a log has a row where a state changes (csv-snapshots.ts). */
const STATES_SEEN = 200;
export function* caseAmountSlices(traces: readonly Trace[], activities: readonly string[] = []): Slices<CaseAmounts> {
  const size = traces.length, seen = new Map<string, Seen>(), ofStates = traces.slice(0, STATES_SEEN).some(({ events }) => events.some((event) => filled(cellAt(event, SEEN_UNTIL))));
  const money = new Map<string, { level: "case" | "event"; key: string }>(), skipped = new Set<string>();
  const others = new Map<string, { level: "case" | "event"; key: string; sums: boolean; filled: number; numbers: number; values: Set<string>; before: string; of: number; varies: boolean }>();
  // Columns of two words at most that name a side ("S", "H"), by the words they hold.
  const words = new Map<string, { level: "case" | "event"; key: string; values: Map<string, string> } | null>();
  const see = (level: "case" | "event", key: string, value: string | null | undefined, of: number) => {
    if (!filled(value) || key === "concept:name") return;
    const id = `${level}:${key}`;
    const side = words.get(id);
    if (side !== null) {
      const text = value.trim(), own = side ?? { level, key, values: new Map<string, string>() };
      own.values.set(text.toLowerCase(), text);
      words.set(id, text.length <= 9 && own.values.size <= 2 ? own : null);
    }
    const other = others.get(id);
    if (other) {
      const text = value.trim();
      other.filled++;
      if (NUMBER.test(text)) other.numbers++;
      if (other.values.size < 2) other.values.add(text);
      if (other.of === of && other.before !== text) other.varies = true;
      other.before = text; other.of = of;
      return;
    }
    if (skipped.has(id)) return;
    let column = seen.get(id);
    if (!column) {
      if (wordsOf(key).some((word) => CURRENCY_NAME.test(word)) && !inCurrency(key)) { money.set(id, { level, key }); skipped.add(id); return; }
      const kind = amountKind(key);
      if (kind === null) {
        const own = otherNumbers(key);
        if (own) { others.set(id, { level, key, ...own, filled: 0, numbers: 0, values: new Set(), before: "", of: -1, varies: false }); see(level, key, value, of); } else skipped.add(id);
        return;
      }
      seen.set(id, column = { level, key, filled: 0, numbers: 0, kind, texts: new Set() });
    }
    column.filled++;
    const own = value.trim();
    if (NUMBER.test(own)) column.numbers++;
    if (column.texts.size < TEXTS) column.texts.add(own);
  };
  const step = Math.max(1, Math.floor(size / SAMPLED)), sampled: Record<string, string | null | undefined>[] = [];
  for (let index = 0; index < size; index += step) {
    const { attributes, events } = traces[index];
    if (attributes) for (const key in attributes) see("case", key, attributes[key], index);
    // Long cases by some of their events: a payment comes late, an amount first.
    const stride = Math.max(1, Math.floor(events.length / 40));
    for (let at = 0; at < events.length; at += stride) { const own = events[at].attributes; if (own) { if (sampled.length < 5000) sampled.push(own); for (const key in own) see("event", key, own[key], index); } }
  }
  yield;
  // Round LM-C326: "Price" beside "OrderQty" is what one share costs: "Price: 562,480 in all" added up the prices of 6,000 orders.
  const ofEach = [...seen.values()].some(({ key, kind }) => kind === 1 && wordsOf(key).some((word) => PIECES.test(word)));
  const numbers = [...seen].filter(([, column]) => column.numbers >= 0.95 * column.filled && !(ofEach && priceAlone(column.key)) && !(column.kind === 0 && writtenAsCodes(column.key, [...column.texts])))
    // A case's own amount before the same one on its events.
    .filter(([, column]) => column.level === "case" || !seen.has(`case:${column.key}`)).map(([, column]) => column);
  // Which side an amount is on, where another column says so and the amounts themselves have no sign.
  const allSides = [...words.values()].flatMap((column) => {
    const pair = column?.level === "event" ? SIDE_VALUES.find((pair) => [...column.values.keys()].every((value) => pair.includes(value))) : undefined;
    return column && pair ? [{ key: column.key, pair, names: pair.map((value) => column.values.get(value) ?? value.toUpperCase()) }] : [];
  });
  // Round LM-C97: "Amount Dr/Cr" is the side of "Amount" alone (csv-amounts.ts); a balance has its sign.
  const ofColumn = new Map(allSides.flatMap((side) => { const own = SIDE_COLUMN.exec(side.key)?.[1]; return own && numbers.some((column) => column.key === own) ? [[own, side] as const] : []; }));
  const sideFor = (key: string) => wordsOf(key).some((word) => RUNNING.test(word)) ? undefined : ofColumn.get(key) ?? allSides.find((side) => ![...ofColumn.values()].includes(side));
  const sources: Source[] = [], paired = new Set<Seen>();
  for (const [first, second] of sidePairs(numbers)) {
    // One of the two on each row (or a nothing): a revenue beside its cost is two amounts.
    const rows = first.level === "event" ? sampled : traces.slice(0, 5000).map((trace) => trace.attributes ?? {});
    let either = 0, both = 0;
    for (const row of rows) { const a = numberIn(row[first.key]) || 0, b = numberIn(row[second.key]) || 0; if (a || b) either++; if (a && b) both++; }
    if (!either || both > 0.05 * either) continue;
    paired.add(first).add(second);
    const names = [labelOf(first.key), labelOf(second.key)];
    sources.push({ id: `${first.level}:${first.key}|${second.key}`, level: first.level, key: `${first.key} and ${second.key}`, kind: 2, words: [...wordsOf(first.key), ...wordsOf(second.key)],
      read: (cells) => { const a = numberIn(cells[first.key]), b = numberIn(cells[second.key]); return Number.isNaN(a) && Number.isNaN(b) ? NaN : Math.abs(a || 0) - Math.abs(b || 0); },
      names: { in: names[0], out: names[1], net: `${names[0]} less ${names[1]}`, left: `${names[0]} less ${names[1]}` } });
  }
  for (const column of numbers) {
    if (paired.has(column)) continue;
    const { level, key, kind } = column, label = labelOf(key), plain: Source = { id: `${level}:${key}`, level, key, kind, words: wordsOf(key), read: (cells) => numberIn(cells[key]), alone: true };
    const side = sideFor(key);
    if (!side || level !== "event" || !kind || sampled.some((cells) => numberIn(cells[key]) < 0)) { sources.push(plain); continue; }
    sources.push({ ...plain, alone: undefined, read: (cells) => { const value = numberIn(cells[key]); return value && cells[side.key]?.trim().toLowerCase() === side.pair[1] ? -value : value; },
      names: sideNames(label, side.names[0], side.names[1]) });
  }
  const found: { column: AmountColumn; kind: Kind }[] = [], inUnits = severalUnits(sampled), startsApart = sources.some(({ level }) => level === "event") && findStartSource(traces)?.kind === "lifecycle";
  for (const { id, level, key, kind, words: own, read, names, alone } of sources.sort((a, b) => b.kind - a.kind).slice(0, COLUMNS)) {
    const last = new Float64Array(size).fill(NaN), sums = level === "event" ? new Float64Array(size).fill(NaN) : null;
    const came = new Float64Array(size).fill(NaN), went = new Float64Array(size).fill(NaN), up = new Float64Array(size).fill(NaN), down = new Float64Array(size).fill(NaN);
    // Neighbouring values within a case, those that are the same, those on two sides, and events with one on a step that had one before.
    let pairs = 0, same = 0, near = 0, rises = 0, falls = 0, flips = 0, again = 0, events = 0, cells = 0, whole = true, above = 0, below = 0;
    const values = new Set<number>(), steps = new Set<number>(), all = new Set<number>();
    // Round LM-C98: a number each step has its own of ("0010" beside "Sawing") is the step's, no amount.
    const codes = kind === 0 ? new Map<number, number>() : null;
    // Round LM-C331: the cases that begin with a step without one, by that step.
    const opened = new Map<number, number>();
    let coded = codes !== null;
    const note = (value: number) => { if (values.size < 5000) values.add(value); if (!Number.isInteger(value)) whole = false; cells++; if (value > 0) above++; else if (value < 0) below++; };
    const eachEvent = eventNumbers(traces, level === "event" && alone ? key : null, read), eventsOf = startsApart && level === "event" ? stepNumbers(traces, eachEvent) : eachEvent;
    const each = function* (visit: (value: number, index: number, activity: number) => void): Slices<void> {
      yield* inChunks(size, (from, to) => { for (let index = from; index < to; index++) eventsOf(index, (value, activity) => { if (!Number.isNaN(value)) visit(value, index, activity); }); });
    };
    yield* inChunks(size, (from, to) => {
      for (let index = from; index < to; index++) {
        const trace = traces[index];
        if (!sums) {
          const value = trace.attributes ? read(trace.attributes) : NaN;
          if (!Number.isNaN(value)) { last[index] = value; if (value > 0) up[index] = value; else if (value < 0) down[index] = -value; note(value); }
          continue;
        }
        let before = NaN, sum = 0, first = true;
        steps.clear();
        events += eventsOf(index, (value, activity) => {
          if (first) { first = false; if (Number.isNaN(value)) opened.set(activity, (opened.get(activity) ?? 0) + 1); }
          if (Number.isNaN(value)) return;
          note(value); sum += value;
          if (coded) { const own = codes!.get(activity); if (own === undefined) codes!.set(activity, value); else if (own !== value) coded = false; }
          if (value > 0) { came[index] = (came[index] || 0) + value; up[index] = value; } else if (value < 0) { went[index] = (went[index] || 0) - value; down[index] = -value; }
          if (!Number.isNaN(before)) { pairs++; if (value === before) same++; else if (value * before < 0) flips++; if (value > before) rises++; else if (value < before) falls++; if (value * before > 0 && Math.abs(value - before) <= NEAR * Math.max(Math.abs(value), Math.abs(before))) near++; }
          if (steps.has(activity)) again++; else steps.add(activity);
          all.add(activity);
          before = value;
        });
        if (!Number.isNaN(before)) { last[index] = before; sums[index] = sum; }
      }
    });
    const flows = own.some((word) => FLOWS.test(word)) && !own.some((word) => STANDING.test(word));
    // The same fee charged for each reminder: all of them count, though it never changes.
    const charged = flows && cells < 0.8 * events && pairs > 0 && again >= 0.5 * pairs, varies = pairs > same || charged;
    // One number everywhere (a version, all zeros) adds up to a count of the cases.
    if (values.size < 2 && !charged) continue;
    // Whole numbers of their own in nearly every case name it (an order's number): no amount unless called one.
    if (coded && whole && codes!.size > 1 && cells > 2 * codes!.size) continue;
    if (kind === 0 && whole && values.size >= 0.9 * Math.min(cells, 5000) && cells > 12) continue;
    // Round LM-C107: nor are ids that come back ("MRN 101850", a patient's second visit): all of them as long as each other.
    if (kind === 0 && whole && (own.some((word) => ID_WORD.test(word)) || values.size >= 30 && sameLength(values))) continue;
    // Round LM-C224: nor do the numbers of colleagues ("changed_by" 109).
    if (kind === 0 && whole && /(?:^|[^a-z])(?:by|to)$/i.test(key.trim()) && personNamed(key)) continue;
    // Round LM-C183: nor do the years lifts were built in add up to anything.
    if (kind === 0 && whole && areYears([...values])) continue;
    // Round LM-C340: nor days written as one number ("event_date" 20251103).
    if (whole && areDates([...values])) continue;
    // Round LM-C310: nor the weights of a survey, by which each person asked counts for more or less than one: they come to as many as were asked.
    if (kind === 1 && !whole && /^(?:weights?|gewicht|poids|peso)$/u.test(own[own.length - 1] ?? "")) {
      let sum = 0, weighed = 0;
      for (const value of last) if (!Number.isNaN(value)) { sum += value; weighed++; }
      if (weighed >= 100 && Math.abs(sum / weighed - 1) < 0.02) continue;
    }
    if (kind < 2 && restatesDuration(traces, (trace) => trace.attributes?.[key] ?? lastOf(trace, key))) continue;
    // What is paid in and paid out again comes one by one, even where two payments are the same.
    // Round LM-C100: a visit's cost goes up and down with the visits, though many cost the same, and so does each one's
    // "total cost"; a total of the case so far does not fall, and one put right stays near.
    const swings = own.some((word) => FLOWS.test(word)) && !own.some((word) => STANDING.test(word) && !TOTAL.test(word)) && rises >= 0.1 * pairs && falls >= 0.1 * pairs && near - same < 0.5 * (rises + falls);
    // Round LM-C331: that a case came in ("Booked In") costs nothing: a garage's labour stands on each piece of work, and came to half of what it was, the last one of each job.
    const works = all.size < WORKS ? events : events - [...opened].reduce((sum, [step, times]) => all.has(step) ? sum : sum + times, 0);
    // Round LM-C324: nor does what a customer pays a month add up over the months in which its state changed.
    const comes = !(ofStates && level === "event") && (charged || swings || !own.some((word) => STANDING.test(word)) && (flips >= 0.25 * pairs && flips > 0 || same < 0.5 * pairs && (flows || near < 0.5 * pairs) && (flows || cells >= 0.8 * works || again >= 0.5 * pairs)));
    const units = kind === 1 && inUnits && own.some((word) => COUNTED.test(word)) ? inUnits : null, likely = kind && !units ? varies && comes ? "added" as const : "last" as const : null, label = labelOf(key);
    let sides: AmountSides | undefined;
    if (kind && (names || Math.min(above, below) >= A_SIDE * cells && below > 0 && above > 0)) {
      // An amount that stands on every row, and as a refund on the last ones: the last of each side.
      const [first, second] = likely === "last" ? [up, down] : [came, went];
      sides = { in: first, out: second, net: first.map((value, index) => Number.isNaN(value) && Number.isNaN(second[index]) ? last[index] : (value || 0) - (second[index] || 0)), names: names ?? (kind === 2 ? sideNames(label, "money in", "money out", "in less out") : sideNames(label, "in", "out")) };
    }
    // A balance after each booking is a sum already.
    const running = level === "event" && ofStates || own.some((word) => RUNNING.test(word));
    const sum = (list: Float64Array) => list.reduce((total, value) => total + (value || 0), 0), inAll = sides ? sum(sides.in) : 0, outAll = sides ? sum(sides.out) : 0;
    const opposed = likely === "added" && sides && Math.min(inAll, outAll) >= OPPOSED * Math.max(inAll, outAll);
    let atSteps: AmountSteps | undefined;
    if (sums && varies && kind && all.size > 1 && all.size <= MOST_STEPS && [...all].every((activity) => activities[activity] !== undefined)) {
      const ordered = [...all].sort((a, b) => a - b), place = new Map(ordered.map((activity, at) => [activity, at]));
      atSteps = { names: ordered.map((activity) => activities[activity]), cases: new Uint32Array(cells), steps: new Uint16Array(cells), values: new Float64Array(cells) };
      let at = 0;
      yield* each((value, index, activity) => { atSteps!.cases[at] = index; atSteps!.steps[at] = place.get(activity)!; atSteps!.values[at++] = value; });
    }
    found.push({ kind, column: { id, label, last, added: varies ? sums : null, ...(running ? { running } : {}), ...(units ? { units } : {}), ...(alone ? { alone } : {}), likely: !likely && kind ? null : opposed || names && !sums ? "in" : sides ? "added" : likely, ...(sides ? { sides } : {}), ...(atSteps ? { steps: atSteps } : {}) } });
  }
  const currencies = new Set<string>();
  for (const { level, key } of money.values()) {
    const coded = level === "event" ? codedColumn(traces, key) : null;
    // Round NT: its values were numbered in the order they come.
    if (coded) for (const text of coded.texts) { const value = text.trim(); if (value) currencies.add(value); }
    else yield* inChunks(size, (from, to) => {
      for (let index = from; index < to; index++) {
        const { attributes, events } = traces[index];
        if (level === "case") { const value = attributes?.[key]?.trim(); if (value) currencies.add(value); } else for (const event of events) { const value = cellAt(event, key)?.trim(); if (value) currencies.add(value); }
      }
    });
  }
  const asked = [...others].filter(([, { level, key, filled, numbers, values }]) => numbers >= 0.95 * filled && values.size > 1 && (level === "case" || !others.has(`case:${key}`)))
    .slice(0, MOST_OTHERS).map(([id, { level, key, sums, varies }]): OtherNumbers => ({ id, label: labelOf(key), sums, bySteps: level === "event" && varies }));
  // Round LM-C282: and of two weights the load without the lorry it came on: "Brutto: 56,206,320 kg in all" was mostly lorries.
  const loaded = (label: string) => WEIGHED.test(label) ? Number(NET.test(label)) - Number(GROSS.test(label)) - 2 * Number(TARE.test(label)) : 0;
  // Of the amounts, the one that most cases carry: the invoice before the reminder fee.
  const carried = ({ last }: AmountColumn) => last.reduce((sum, value) => sum + (Number.isNaN(value) ? 0 : 1), 0);
  return { columns: [...found.map((item) => ({ ...item, cases: carried(item.column) })).sort((a, b) => b.kind - a.kind || b.cases - a.cases || loaded(b.column.label) - loaded(a.column.label)), ...differences(found)].map(({ column }) => column), currencies: [...currencies].sort(), ...(asked.length ? { others: asked } : {}) };
}

/** Tells the number each event of a case has, NaN without, with its step, and returns how many events there are. Round NS: in a column whose values were numbered while the cases were read (`key`) each text is read once, and no event is looked at. */
export function eventNumbers(traces: readonly Trace[], key: string | null, read: Source["read"]): (index: number, tell: (value: number, activity: number) => void) => number {
  const known = key === null ? null : codedEvents(traces, [key]), columns = key === null || known ? null : readColumns(traces), byCase = columns?.byCase.get(key!);
  // Round NT: a column with one value through each case, of too many to number them.
  if (columns && byCase) { const { starts, steps } = columns; return (index, tell) => { const value = numberIn(byCase[index]); for (let at = starts[index]; at < starts[index + 1]; at++) tell(value, steps[at]); return starts[index + 1] - starts[index]; }; }
  // Round OR: one that has more numbers than that within its cases.
  const own = columns && key !== null ? leanLog(traces)?.amounts(key) : null;
  if (columns && own) { const { starts, steps } = columns, { values } = own; return (index, tell) => { for (let at = starts[index]; at < starts[index + 1]; at++) tell(values[at], steps[at]); return starts[index + 1] - starts[index]; }; }
  if (!known) return (index, tell) => { const { events } = traces[index]; for (const event of events) tell(event.attributes ? read(event.attributes) : NaN, event.activity); return events.length; };
  const { starts, steps } = known, { codes, texts } = known.columns.get(key!)!, numbers = Float64Array.from([null, ...texts], numberIn);
  return (index, tell) => { for (let at = starts[index]; at < starts[index + 1]; at++) tell(numbers[codes[at]], steps[at]); return starts[index + 1] - starts[index]; };
}

/** Round LM-C242: the same of each step, where some have their start on a row of its own: what stands on both rows of a step is one number, that of its completion. */
function stepNumbers(traces: readonly Trace[], eventsOf: ReturnType<typeof eventNumbers>): ReturnType<typeof eventNumbers> {
  const values: number[] = [], of: number[] = [], begun = new Map<number, number[]>();
  return (index, tell) => {
    values.length = of.length = 0; begun.clear();
    let count = eventsOf(index, (value, activity) => { values.push(value); of.push(activity); }), at = 0;
    for (const { lifecycle = "complete" } of traces[index].events) {
      const own = at++, waiting = begun.get(of[own]);
      if (LIFECYCLE_START.test(lifecycle)) { if (waiting) waiting.push(own); else begun.set(of[own], [own]); }
      else if (waiting?.length && LIFECYCLE_COMPLETE.test(lifecycle)) { const start = waiting.shift()!; if (!Number.isNaN(values[own])) { values[start] = NaN; count--; } }
    }
    for (let place = 0; place < values.length; place++) tell(values[place], of[place]);
    return count;
  };
}

const lastOf = (trace: Trace, key: string) => { for (let at = trace.events.length - 1; at >= 0; at--) { const value = cellAt(trace.events[at], key); if (filled(value)) return value; } return null; };

/** What each case comes to: one reading of a column, of all its steps or of one. */
function readingOf(column: AmountColumn, how: AmountHow, step?: string): Float64Array {
  if (step === undefined || !column.steps) return how === "last" ? column.last : column.sides?.[how === "added" ? "net" : how] ?? column.added ?? column.last;
  const { names, cases, steps, values } = column.steps, wanted = names.indexOf(step), out = new Float64Array(column.last.length).fill(NaN);
  for (let at = 0; at < cases.length; at++) {
    if (steps[at] !== wanted) continue;
    const value = values[at], index = cases[at];
    if (how === "last") out[index] = value;
    else if (how === "added") out[index] = (out[index] || 0) + value;
    else if (how === "in" ? value > 0 : value < 0) out[index] = (out[index] || 0) + Math.abs(value);
  }
  return out;
}
const readings = new WeakMap<AmountColumn, Map<string, Float64Array>>();
/** The same reading of a column each time it is asked for: views keep what they added up by it. */
export function amountValues(column: AmountColumn, { how, step }: { how: AmountHow; step?: string }): Float64Array {
  if (step === undefined || !column.steps) return readingOf(column, how);
  let own = readings.get(column);
  if (!own) readings.set(column, own = new Map());
  const key = `${how} ${step}`;
  let values = own.get(key);
  if (!values) own.set(key, values = readingOf(column, how, step));
  return values;
}

const amountsRead = sharedSlices<CaseAmounts>();
/**
 * The amounts of a log's cases, read once. Round NA: by the views that ask at the same time together. Each read its own,
 * and whatever was added up by the first one's values was worked out again for the last one's.
 */
export const amountsOfLogSlices = (traces: readonly Trace[], activities: readonly string[]): Slices<CaseAmounts> =>
  amountsRead(traces, [], () => caseAmountSlices(traces, activities));

function joinSteps(a: AmountSteps, b: AmountSteps, offset: number): AmountSteps {
  const names = [...new Set([...a.names, ...b.names])], place = b.names.map((name) => names.indexOf(name)), size = a.cases.length;
  const cases = new Uint32Array(size + b.cases.length), steps = new Uint16Array(cases.length), values = new Float64Array(cases.length);
  cases.set(a.cases); steps.set(a.steps); values.set(a.values); values.set(b.values, size);
  for (let at = 0; at < b.cases.length; at++) { cases[size + at] = b.cases[at] + offset; steps[size + at] = place[b.steps[at]]; }
  return { names, cases, steps, values };
}

/** Two logs' amounts as one, the second log's cases after the first's: the columns both have. */
export function joinAmounts(a: CaseAmounts | undefined, b: CaseAmounts | undefined): CaseAmounts {
  const join = (first: Float64Array, second: Float64Array) => { const all = new Float64Array(first.length + second.length); all.set(first); all.set(second, first.length); return all; };
  const columns = (a?.columns ?? []).flatMap((first): AmountColumn[] => {
    const second = b?.columns.find((column) => column.id === first.id) ?? b?.columns.find((column) => column.label === first.label);
    // One that changes within the cases of one log only: there added up, in the other what it is.
    if (!second) return [];
    const { sides, steps, against, ...own } = first, nothing = (like: Float64Array) => new Float64Array(like.length).fill(NaN);
    return [{ ...own, last: join(first.last, second.last), added: first.added || second.added ? join(first.added ?? first.last, second.added ?? second.last) : null,
      ...(sides ? { sides: { names: sides.names, in: join(sides.in, second.sides?.in ?? second.added ?? second.last), out: join(sides.out, second.sides?.out ?? nothing(second.last)), net: join(sides.net, second.sides?.net ?? second.added ?? second.last) } } : {}),
      ...(against && second.against ? { against: { ...against, planned: join(against.planned, second.against.planned), actual: join(against.actual, second.against.actual) } } : {}),
      ...(steps && second.steps ? { steps: joinSteps(steps, second.steps, first.last.length) } : {}) }];
  });
  return { columns, currencies: [...new Set([...a?.currencies ?? [], ...b?.currencies ?? []])].sort() };
}

/** What was picked to add up, the latest first: a column and how, or (`how` null) none of the columns named. */
export type AmountPick = { ids: readonly string[]; how: AmountHow | null; /** Only what this step carries. */ step?: string };
const PICKS = "minera.amounts", HOWS: readonly AmountHow[] = ["last", "added", "in", "out"];
let picks: readonly AmountPick[] | null = null;
const listeners = new Set<() => void>();
/** The picks kept: the same list until another is made. */
export function amountPicks(): readonly AmountPick[] {
  if (picks) return picks;
  try {
    const kept: unknown = JSON.parse(readStored(PICKS) ?? "[]");
    picks = Array.isArray(kept) ? kept.filter((item): item is AmountPick => Array.isArray(item?.ids) && item.ids.every((id: unknown) => typeof id === "string") && (item.how === null || HOWS.includes(item.how)) && (item.step === undefined || typeof item.step === "string")) : [];
  } catch { picks = []; }
  return picks;
}
/** The picks of the page, for a helper thread of it: it has no storage to read them from. */
export function picksGiven(given: readonly AmountPick[]): void { if (JSON.stringify(given) !== JSON.stringify(amountPicks())) picks = given; }
export function pickAmount(pick: AmountPick): void {
  picks = [pick, ...amountPicks().filter((other) => other.ids.join("\n") !== pick.ids.join("\n"))].slice(0, 50);
  writeStored(PICKS, JSON.stringify(picks));
  for (const listener of listeners) listener();
}
/** Round LM-C236: the picks of a column by the name it has now, before those they were (another log may have a column of the old name). */
export function followAmountPicks(follow: (picks: readonly AmountPick[]) => readonly AmountPick[]): void {
  const own = amountPicks(), led = follow(own), found = led.filter((pick, at) => pick !== own[at]);
  if (!found.length) return;
  picks = led.flatMap((pick, at) => pick === own[at] ? [pick] : [pick, own[at]]).slice(0, 50);
  writeStored(PICKS, JSON.stringify(picks));
  for (const listener of listeners) listener();
}
export const useAmountPicks = (): readonly AmountPick[] => useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, amountPicks, amountPicks);

/** The amount to add up: the one picked last of those the log has, else the one its name says; null for none. */
export function chosenAmount(amounts: CaseAmounts | null | undefined, picked: readonly AmountPick[] = amountPicks()): ChosenAmount | null {
  if (!amounts?.columns.length) return null;
  for (const { ids, how, step } of picked) {
    if (how === null) { if (amounts.columns.every((column) => ids.includes(column.id))) return null; continue; }
    const column = amounts.columns.find((item) => item.id === ids[0]);
    // A step or a side the log does not have: what was picked before, or what the name says.
    if (column && (step === undefined || column.steps?.names.includes(step)) && (how === "last" || how === "added" || column.sides)) return take(column, how, step);
  }
  // Round LM-C361: of a list of open invoices what is left to pay, not what was billed.
  const likely = onlyOpen() && amounts.columns.find((column) => column.likely && leftToPay(column.label)) || amounts.columns.find((column) => column.likely);
  // Round LM-C361: invoices in dollars and in francs, and what each is in the company's own currency.
  const own = amounts.currencies.length < 2 ? undefined : amounts.columns.find((column) => column.likely && inOneCurrency(column.label));
  if (own) return take(own, own.likely!);
  return likely && amounts.currencies.length < 2 ? take(likely, likely.likely!) : null;
}

/** Round LM-C361: the amount to add up of open cases alone: what is left to pay of them, unless another one was picked. */
export function openAmount(amounts: CaseAmounts | null | undefined, amount: ChosenAmount | null, picked: readonly AmountPick[] = amountPicks()): ChosenAmount | null {
  const columns = amounts?.columns ?? [], own = picked.some(({ ids }) => columns.some((column) => ids.includes(column.id)));
  const left = amount && !own && amounts!.currencies.length < 2 ? columns.find((column) => column.likely && leftToPay(column.label)) : undefined;
  return left && left.id !== amount!.id ? take(left, left.likely!) : amount;
}

/** What tells one chosen amount from another: each view makes its own object of it (its values are kept). */
export const amountKey = (amount: ChosenAmount | null | undefined): readonly unknown[] => amount ? [amount.id, amount.how, amount.label, amount.values, amount.difference] : [null];

const take = (column: AmountColumn, how: AmountHow, step?: string): ChosenAmount => ({ id: column.id, how, label: `${readingName(column, how)}${step === undefined ? "" : ` at “${step}”`}`, values: amountValues(column, { how, step }), ...(step === undefined ? {} : { step }), ...(column.against ? { difference: true } : {}) });

/** Round LM-C106: the other columns of a log whose name says they are an amount ("Freight cost" beside "Order value"), each as its name says, in the order the log's columns are offered. */
export const furtherAmounts = (amounts: CaseAmounts | null | undefined, { id }: Pick<ChosenAmount, "id">): ChosenAmount[] =>
  amounts?.columns.flatMap((column) => column.likely && !column.running && column.id !== id ? [take(column, column.likely)] : []) ?? [];

/** What a reading of a column is called: a side by its own name. */
const readingName = ({ label, sides }: AmountColumn, how: AmountHow) => !sides || how === "last" ? label : sides.names[how === "added" ? "net" : how];

export function amountFigures(values: ArrayLike<number>, holds?: (index: number) => boolean): AmountFigures {
  const own: number[] = [];
  let total = 0;
  for (let index = 0; index < values.length; index++) if (!Number.isNaN(values[index]) && (!holds || holds(index))) { own.push(values[index]); total += values[index]; }
  const sorted = ascending(own);
  return { cases: own.length, total, median: sorted.length ? middleOf(sorted) : NaN, mean: sorted.length ? total / sorted.length : NaN };
}

/** "The last Amount of each case", for the pick: how a column's values within a case become one. */
export function amountOptions({ columns }: CaseAmounts): { column: AmountColumn; how: AmountHow; words: string }[] {
  return columns.flatMap((column) => {
    const { sides, added, label } = column, option = (how: AmountHow, words: string) => ({ column, how, words });
    const net = sides ? [option("in", sides.names.in), option("out", sides.names.out), option("added", sides.names.net)] : [];
    // Two columns have no last one of their own.
    if (sides && column.id.includes("|")) return net;
    return added ? [option("last", `${label}: the last one of each case`), ...(column.running ? [] : sides ? net : [option("added", `${label}: all of a case added up`)])] : [option("last", label), ...net];
  });
}

/** Round LM-C242: one reading of a column by its key ("added event:Minutes"), as a table's figure names it; null for one the log has not. */
export const readingKey = ({ column, how }: { column: Pick<AmountColumn, "id">; how: AmountHow }): string => `${how} ${column.id}`;
export function readingBy(amounts: CaseAmounts | undefined, key: string | undefined): (ChosenAmount & { column: AmountColumn }) | null {
  const found = amounts && key ? amountOptions(amounts).find((option) => readingKey(option) === key) : undefined;
  return found ? { ...take(found.column, found.how), column: found.column } : null;
}
/** The readings of the numbers that are no amounts, by the same keys. */
export const otherOptions = (amounts: CaseAmounts | undefined): { key: string; column: OtherNumbers; how: AmountHow; words: string }[] => (amounts?.others ?? []).flatMap((column) => {
  const option = (how: AmountHow, words: string) => ({ key: readingKey({ column, how }), column, how, words });
  return column.bySteps ? [...(column.sums ? [option("added", `${column.label}: all of a case added up`)] : []), option("last", `${column.label}: the last one of each case`)] : [option("last", column.label)];
});
/** The columns whose numbers belong to the steps, not to their case: minutes booked, the amount of each payment. */
export const stepAmounts = (amounts: CaseAmounts | undefined): readonly AmountColumn[] => amounts?.columns.filter(({ id, added, alone, running, against }) => id.startsWith("event:") && added && alone && !running && !against) ?? [];

/** "Amount, all of a case added up": said once where a column changes within its cases, so that nobody takes one reading for the other. */
export function amountReading(amounts: CaseAmounts, amount: ChosenAmount): string {
  const column = amounts.columns.find((item) => item.id === amount.id);
  return !column?.added || column.sides && amount.how !== "last" ? "" : amount.how === "added" ? "all of a case added up" : "the last one of each case";
}

/** The amount's column in a table of the cases; null where the table has it already, as each case has one. */
export function amountHeader(amounts: CaseAmounts, amount: ChosenAmount): string | null {
  const column = amounts.columns.find((item) => item.id === amount.id), reading = amountReading(amounts, amount);
  return reading ? `${amount.label} (${reading})` : column?.against || column?.sides && amount.how !== "last" || amount.step !== undefined ? amount.label : null;
}

/** The other side of an amount with two, and what is left between them: "Credit" and "Debit less Credit" beside "Debit". */
export function otherSide(amounts: CaseAmounts, amount: ChosenAmount): { label: string; total: number; net: { label: string; total: number } } | null {
  const column = amounts.columns.find((item) => item.id === amount.id), { how, step } = amount;
  if (!column?.sides || how !== "in" && how !== "out") return null;
  const other = amountFigures(amountValues(column, { how: how === "in" ? "out" : "in", step })), own = amountFigures(amount.values);
  return other.cases ? { label: column.sides.names[how === "in" ? "out" : "in"], total: other.total, net: { label: column.sides.names.left, total: how === "in" ? own.total - other.total : other.total - own.total } } : null;
}

/** Round LM-C97: an amount beside the one it was planned (or came) to: over the cases that have both. */
export interface AgainstPlan {
  names: { planned: string; actual: string; difference: string };
  /** The difference's id, to add it up by. */
  id: string;
  cases: number;
  planned: number;
  actual: number;
  /** Cases that came to more than planned, and to less. */
  more: number;
  less: number;
  /** Round LM-C98: the cases a tenth or more past their plan (or short of it, where all together came to less), the furthest first; a small order 80% over is lost in a sum. */
  far: { past: boolean; cases: number[] };
}
/** From how far apart a case is told: a tenth of its plan. */
const FAR = 0.1;
export function againstPlan(amounts: CaseAmounts, amount: ChosenAmount): AgainstPlan | null {
  if (amount.step !== undefined) return null;
  // Of an amount in the middle ("Approved"), what it came to before what it came from.
  const pairs = amounts.columns.filter((column) => column.against), column = pairs.find((item) => item.id === amount.id) ?? pairs.find((item) => item.against!.ids.planned === amount.id) ?? pairs.find((item) => item.against!.ids.actual === amount.id);
  if (!column) return null;
  const { names, planned, actual } = column.against!, sums = { cases: 0, planned: 0, actual: 0, more: 0, less: 0 };
  column.last.forEach((less, index) => {
    if (Number.isNaN(less)) return;
    sums.cases++; sums.planned += planned[index]; sums.actual += actual[index];
    if (less > 0) sums.more++; else if (less < 0) sums.less++;
  });
  const past = sums.actual >= sums.planned, off = Float64Array.from(planned, (plan, index) => plan > 0 ? (past ? 1 : -1) * column.last[index] / plan : NaN), far: number[] = [];
  for (let index = 0; index < column.last.length; index++) if (off[index] >= FAR - 1e-9) far.push(index);
  far.sort((a, b) => off[b] - off[a] || Math.abs(column.last[b]) - Math.abs(column.last[a]) || a - b);
  return sums.cases ? { names: { ...names, difference: column.label }, id: column.id, ...sums, far: { past, cases: far } } : null;
}

/** What one case was planned to come to, and came to. */
export function caseAgainstPlan(amounts: CaseAmounts, plan: AgainstPlan, index: number): Pick<AgainstPlan, "planned" | "actual"> {
  const { planned, actual } = amounts.columns.find((column) => column.id === plan.id)!.against!;
  return { planned: planned[index], actual: actual[index] };
}

/** "12% more", "under 1% less"; "as much" where they are the same. */
export function againstWords({ planned, actual }: Pick<AgainstPlan, "planned" | "actual">): string {
  const gap = actual - planned, share = 100 * Math.abs(gap) / Math.abs(planned);
  return Math.abs(gap) < 1e-9 * Math.abs(planned) || !gap ? "as much" : `${!planned ? amountText(Math.abs(gap)) : share < 1 ? "under 1%" : share >= 1000 ? `${amountText(Math.abs(actual / planned))} times as` : `${Math.round(share)}%`} ${gap > 0 ? "more" : "less"}`.replace("times as more", "times as much");
}

/** Round LM-C316: "in PC, KG and L", of a quantity whose units a column beside it names. */
export const unitsText = (units: readonly string[]): string => units.length > 4 ? `${units.slice(0, 4).join(", ")} and ${units.length - 4} more units` : `${units.slice(0, -1).join(", ")} and ${units[units.length - 1]}`;
