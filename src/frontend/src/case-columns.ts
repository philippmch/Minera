// Round LM-C69: the value each case has in the log's columns that tell cases
// apart (priority, customer group, region), as small arrays beside the flat
// cases (flat-cases.ts): a target can differ by them, also for the cases a
// filter leaves out and for a log opened earlier, whose own rows are gone.

import { namesMonths } from "./period-values";
import { judgedByTime } from "./time-columns";
import { onlyOffsets } from "./zoned-times";
import { amountKind } from "./case-amounts";
import { codesSteps, restatesDuration, saysNothing, saysStepBefore } from "./attribute-breakdown";
import { saysStepLength } from "./step-lengths";
import { holdsCodes, holdsWords, namesVariants } from "./column-doubles";
import { namesCases } from "./restarted-numbers";
import { cellAt, columnsOf, leanLog, namedColumns, type LeanCases, type LeanColumn } from "./lean-cases";
import { codedColumn } from "./event-codes";
import { cameWithAStep, stepItCameWith } from "./given-late";
import { inChunks, type Slices } from "./slices";
import { countsSteps, IS_NOT_SO, IS_SO, repeatsStepsSlices } from "./done-flags";
import { namesKinds } from "./kind-names";
import { DONE_WITH, isGivenUp, NOT_DONE, STILL_OPEN, VERDICT, WENT_RIGHT, WENT_WRONG } from "./verdict-words";
import type { Trace } from "./types";

export { DONE_WITH, isVerdict, NOT_DONE, STILL_OPEN, WENT_WRONG } from "./verdict-words";

export interface CaseColumn {
  /** The column's name ("Priority"). */
  label: string;
  values: readonly string[];
  /** Round LM-C286: the step its values came with, where not all cases come to it (given-late.ts): how an objection came in is known once there is one. */
  came?: number;
  /** Each case's place in `values`, NO_VALUE without one. */
  of: Uint8Array;
  /** The cases shown differ by it, (nearly) all keep one value, and it is not how long they took: a time can be promised by it. */
  tells: boolean;
  /** Round LM-C189: nearly all cases with a value have it in their last row and not in their first: it came of them ("score", in the row of the rating). */
  late?: true;
  /** Round LM-C303: some cases have another value in their last row than in their first ("app version"): `of` is where they are now. */
  changes?: true;
  /** Round TD: it only counts how often a step was done ("reopen_count"). */
  counts?: true;
  /** Round SH: its values are names that do a step as well, but only one or two of many: an insurer or a handling company, not whoever has the case in hand. */
  firm?: true;
}

/** By "case:Priority" (a case attribute) or "event:Priority" (a column of the rows), as the breakdowns name them. */
export type CaseColumns = ReadonlyMap<string, CaseColumn>;

export const NO_VALUE = 255;
/** A column of more values is no class of cases a time is promised to. */
export const MOST_VALUES = 20;
/** A column that changes within more of the cases than this describes their steps. */
export const CHANGING = 0.1;
/** Round LM-C296: the part of the cases from which on a column of the events is no one value a case. */
const ONE_VALUE = 0.01;

const OUTCOME = /(^|[^a-z])(outcomes?|results?|resultat|résultat|uitkomst|utfall|udfald|ergebnis|esito|risultato|resultado|wynik|status|state|sub[ _-]?stat(?:e|us)|stato|statut|estado|conclusion|decision|entscheid(ung)?|verdict|disposition|resolution|final)([^a-z]|$)|(^|[^a-z])(defects?|errors?|failure|fault|scrap|reject(ion)?|stop|termination|hang ?up|disconnect(ion)?|cancell?(ation)?|closure|churn|fehler|ausschuss)[ _]?(codes?|reasons?|types?|causes?|grund|art)([^a-z]|$)/i;
/**
 * Round LM-C291: what was decided or how it stands, as other languages say it: "Resolución", "Décision", "Besluit", "Situação". As a kind of case it made
 * "Since August cases with Resolución “Concedida” make up 71% of all, 83% before" of applications that were only not decided yet.
 */
const DECIDED_ABROAD = /(^|[^a-z])(resolucion|decision|decisione|decisao|decyzja|rozstrzygniecie|besluit|beslissing|beslut|beslutning|afgorelse|avgorande|avgjorelse|paatos|karar|rozhodnuti|vysledek|eredmeny|rezultat|bescheid|entscheid(?:ung)?|zustand|etat|situacao|situacion|dictamen|veredicto|desenlace)([^a-z]|$)/;
const unaccented = (label: string): string => label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/ø/g, "o").replace(/æ/g, "ae").replace(/ł/g, "l");
/** Round LM-C162: "Accepted: true" by itself is one, "Approved by" and "Approved amount" are not. */
const CAME_OF_IT = /^(case:)?(is[ _]?)?(accepted|approved|rejected|refused|declined|cancell?ed|selected|withdrawn|granted|denied|won|lost|passed|failed|successful|bestanden)\??$/i;
/**
 * Round LM-C308: what a yes or a no beside a case says came of it, whatever it is called: "No-show", "Churned", "Readmitted", "Returned", a garage's
 * "Retorno". That 38% of the appointments booked two weeks ahead have No-show "Yes", 14% of the others, was nowhere, and that those with No-show
 * "Yes" had waited longer, which has it the wrong way round, was told in its place. Round LM-C322: and a kitchen's "Remake", a parcel's "Damaged".
 */
const IT_HAPPENED = /^(?:case:)?(?:is |was |has |did |had )?(?:no ?shows?|no ?showed|churn(?:ed)?|attrition|attrited|readmi(?:ssion|tted)(?: .*)?|default(?:ed)?|fraud(?:ulent)?|chargeback|reopened|re ?opened|return(?:ed)?|came back|complained|complaint|converted|conversion|retorno|devolvid[oa]|devolucao|devolucion|devuelt[oa]|reclamacao|reclamacion|reclamo|reaberto|reabiert[oa]|reklamation|reklamiert|retour|retourniert|nicht erschienen|kundigung|gekundigt|reclamation|absent|absence|reclamo|reso|klacht|remakes?|remade|redone|redo|re ?work(?:ed)?|damaged?|defect(?:ive)?|scrapped|spoil(?:ed|t)|escalated|disputed|nacharbeit|nachgearbeitet|beschadigt|beanstandet|eskaliert|mangelhaft|endommage|litige|danneggiat[oa]|danad[oa]|beschadigd|wiedereroffnet|desistencia|evasao|falta|faltou)\??$/;
const itHappened = (label: string): boolean => IT_HAPPENED.test(unaccented(spaced(label)).replace(/[- ]+/g, " "));
/** Whether a column of these values says of each case whether that came of it. */
export function saysWhether(label: string, values: readonly (string | { value: string })[] | undefined): boolean {
  if (!values?.length || values.length > 3 || !itHappened(label)) return false;
  const texts = values.map((value) => typeof value === "string" ? value : value.value);
  return texts.some((value) => IS_SO.test(value)) && texts.every((value) => IS_SO.test(value) || IS_NOT_SO.test(value) || saysNothing(value));
}
/** Round LM-C201: what the customer thought of it, given once all was done: a rating only of theirs, as a borrower's, a hotel's or an employee's is there before. Round OY: a shop's "review_score" too. */
const OPINION = /(^|[^\p{L}])(satisfaction|satisfied|csat|nps|net promoter|ces|feedback|\p{L}*zufriedenheit|kunden(bewertung|feedback)|satisfacción|tevredenheid|soddisfazione)([^\p{L}]|$)|(^|[^\p{L}])(customer|client|guest|patient|user|visitor|passenger|buyer|survey|service|agent|driver|delivery|overall)s?['’]?s?\s+(ratings?|stars|scores?)([^\p{L}]|$)|^((order|product) )?reviews? (scores?|ratings?|stars)$/iu;
/** A "Rating" by itself: a loan's is known before anything else, a customer's after the last step. */
const RATING = /^(ratings?|rated|bewertung(en)?|valoración|note client|beoordeling|valutazione)(\s*\(.*\))?$/iu;
/** Round LM-C206: what was charged once the work was done: "Bill", "Amount billed", "Final cost", "Actual costs". A "Cost" or an invoice's amount may be there from the start, and decide who approves it. */
const BILLED = /(^|[^\p{L}])(bill|billed|charged|facturé|facturado|gefactureerd|fatturato|abgerechnet\p{L}*)([^\p{L}]|$)|(^|[^\p{L}])(final|actual) (costs?|charges?|price)([^\p{L}]|$)/iu;
/**
 * Round LM-C216: whether the case was in time: "made_sla", "SLA breached", "On time", "Late_delivery_risk", "Timely response?".
 * "Cases with made sla “FALSE” take longer" says nothing: that is what the column means. A "Delay reason" or the days of a delay
 * are not meant, nor an "SLA" by itself, which may name the agreement ("Gold").
 */
const IN_TIME = /(^|[^\p{L}])(sla (met|missed|breach(ed)?|made|kept|violat(ed|ion)|status)|(made|met|missed|breached|within|in|out of) (the )?sla|on ?time|in time|timely|(is |was )?(late|overdue|delayed)|p[üu]nktlich|termintreu|fristgerecht|versp[äa]tet|en retard|a tiempo|te laat|in ritardo)([^\p{L}]|$)/iu;
const ABOUT_IT = /(^|[^\p{L}])(reasons?|causes?|codes?|days?|hours?|minutes?|by|fees?|dates?|at|since|grund|gr[üu]nde|tage|raison|motivo)([^\p{L}]|$)/iu;
/** Round LM-C285: "Outcome", "Test result", "Ergebnis": what came of a case, not how far it has come by now, as a status may say. */
const HOW_IT_ENDED = /(^|[^\p{L}])(outcomes?|results?|resultat|résultat|uitkomst|utfall|udfald|ergebnis|esito|risultato|resultado|wynik|conclusion|verdict|disposition)([^\p{L}]|$)/iu;
/** Round LM-C291: and what was decided ("Decision", "Resolución", "Besluit"). */
const DECISION = /(^|[^a-z])(decisions?|resolutions?|resolucion|decisione|decisao|decyzja|rozstrzygniecie|besluit|beslissing|beslut|beslutning|afgorelse|avgorande|avgjorelse|paatos|karar|rozhodnuti|vysledek|eredmeny|rezultat|bescheid|entscheid(?:ung)?|dictamen|veredicto)([^a-z]|$)/;
export const saysHowItEnded = (label: string): boolean => (HOW_IT_ENDED.test(spaced(label)) || DECISION.test(unaccented(spaced(label)))) && !ABOUT_IT.test(spaced(label));
/** Whether a column says whether a case was in time. */
export const saysInTime = (label: string): boolean => IN_TIME.test(spaced(label)) && !ABOUT_IT.test(spaced(label));
/** Round OY: "ARR_DELAY", "NAS_DELAY", "Delay (min)", "Days overdue", "Verspätung in Minuten": how late it was. */
const HOW_LATE = /(^|[^\p{L}])(delay|lateness|tardiness|retard|ritardo|retraso|vertraging|versp[äa]tung(sminuten)?)( ?(in )?\(?(s|sec|secs|seconds?|m|min|mins|minutes?|h|hrs?|hours?|d|days?|sekunden|minuten|stunden|tagen?|jours?|giorni|d[íi]as?|dagen)\)?)?$|(^|[^\p{L}])(days|hours|minutes|mins?|tage) (late|overdue|delayed|past due|versp[äa]tet|[üu]berf[äa]llig)$/iu;
/**
 * Round OY: whether a column of numbers says how late a case was. "Cases with NAS_DELAY “0.00” typically wait 22 minutes from “Dep” to “Wheels
 * off”, the others 17" has it the wrong way round, and hid that the flights from Chicago do.
 */
export const saysDelay = (label: string): boolean => HOW_LATE.test(spaced(label)) && !BROUGHT_ALONG.test(spaced(label));
/** Round SH: "inbound_delay", "Previous delay (min)": a delay the case came with, which makes it miss its slot. */
const BROUGHT_ALONG = /(^|[^\p{L}])(inbound|incoming|previous|prior|upstream|feeder|initial)([^\p{L}])/iu;
/** Round LM-C217: "arrival_date_week_number", "Order month", "Quartal": which part of the year it was. */
const WHEN = /(^|[^\p{L}])(week|month|quarter|year|kw|kalenderwoche|woche|monat|quartal|jahr|semaine|mois|trimestre|ann[ée]e|semana|mes|a[ñn]o)( (number|no|nr|num|of (the )?year))?$/iu;
/** Whether a column only says when: "Since January 81% of the cases with week under 15 …" tells that January has the weeks under 15. */
export const saysWhen = (label: string): boolean => WHEN.test(spaced(label));
/** Not every customer says what they thought; a rating that decides what happens is given to (nearly) every case. */
const GIVEN_TO_ALL = 0.9;
const spaced = (label: string) => label.replace(/^\w+:/u, "").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").replace(/_+/gu, " ").trim();
/** Whether a column holds what the customers thought of their cases ("csat", "Customer rating"). */
export const saysOpinion = (label: string): boolean => OPINION.test(spaced(label));
/** Round OZ: the same in a log of `size` cases, `cases` of them with a value: a bare "rating" that many have none in was given once all was done. */
export const givesOpinion = (label: string, cases: number, size: number): boolean => saysOpinion(label) || RATING.test(spaced(label)) && cases < GIVEN_TO_ALL * size;
/** Round LM-C206: whether a column is an amount charged for what was done: it follows from the steps, and explains none of them. */
export const saysBilled = (label: string): boolean => BILLED.test(spaced(label)) && amountKind(label) === 2;
/**
 * Round LM-C117: what came of a case is no kind of it: among the rejected ones nobody rejects more than another.
 * Round LM-C201: nor is what the customer thought of it: "87% of the cases with Bewertung “2” go through “Nacharbeit”" has it the
 * wrong way round. That those with rework are rated lower is told by numbers-by-value.ts.
 * Round LM-C206: nor what it was billed: "92% of the cases with Bill of 244 or more go through “Surgery”".
 */
/** Round OX: "ViolationStatus" and "LoanStatus" as well. */
/** Round LM-C305: by its name alone, whatever its values say (kind-names.ts). */
export const namedOutcome = (label: string): boolean => OUTCOME.test(label) || OUTCOME.test(spaced(label)) || DECIDED_ABROAD.test(unaccented(spaced(label))) || CAME_OF_IT.test(label.trim()) || saysOpinion(label) || saysBilled(label) || saysInTime(label) || saysDelay(label) || judgedByTime(label);
export const saysOutcome = (label: string): boolean => !namesKinds(label) && namedOutcome(label);
/** Round LM-C201: the same of a column of a log of so many cases: a bare "Rating" or "Bewertung" is the customers' where many cases have none. */
export const cameOfCases = ({ key, cases, values }: { key: string; cases: number; values?: readonly { value: string }[] }, size: number): boolean => saysOutcome(key) || givesOpinion(key, cases, size) || verdicts(values) || saysWhether(key, values);

/**
 * Round LM-C296: whether a column says of each step whether it is done yet ("Status": Done, Waived or Open, of the tasks new starters have). "Since October cases
 * with Status “Open” make up 93% of all, none before" was the first line of such a list, and that a laptop comes late in "94% with Status “Done”, 0% without" stood in another.
 */
export const saysDoneYet = (label: string, values: readonly string[]): boolean => values.length <= MOST_VERDICTS && saysOutcome(label) && values.some((value) => STILL_OPEN.test(value.trim())) && values.some((value) => DONE_WITH.test(value.trim()));
/**
 * Round PF: that a pipeline's run is over sooner where its load failed and its test was never run ("upstream_failed") is no news: less of it
 * was done. Nor is it that those whose first step went well take longer. `took`, `others`: the typical times with the value and without.
 */
export const cutShort = (key: string, value: string, took: number, others: number): boolean =>
  saysOutcome(key) && (took < others ? NOT_DONE.test(value.trim()) || WENT_WRONG.test(value) : WENT_RIGHT.test(value.trim()));

/** Round LM-C320: nor that what was given up on the way ("status “cancelled”: typically 7.1 minutes, the others 33") took less time. */
export const givenUpSooner = (key: string, value: string, took: number, others: number): boolean => took < others && namedOutcome(key) && isGivenUp(value);

/** The column of how many rows one step was put together of, where nothing in the file says what they are. */
export const ROWS_COUNT = "rows (count)";

/** Values of a column that says what came of the cases at most, and how many of them must do so. */
const MOST_VERDICTS = 12, VERDICTS = 2;
/** Round OZ: whether a column's values say what came of the cases, whatever it is called: a city's parking tickets are "Paid", "Notice" or "Dismissed" in a "ticket_queue". */
export const verdicts = (values: readonly { value: string }[] | undefined): boolean => values !== undefined && values.length > 1 && values.length <= MOST_VERDICTS
  && new Set(values.flatMap(({ value }) => { const text = value.trim().toLowerCase(); return VERDICT.test(text) ? [text] : []; })).size >= VERDICTS;

/**
 * Round LM-C140: the columns that say what kind of case each is: not what came of it, and not in whose hands it is
 * ("Recruiter"): held against others with the same recruiter nobody has anyone beside them. `people`: in small letters.
 * Round SH: `firms`: also those that name a firm whose people do most of it (`withFirmsSlices`).
 */
export function kindColumns(columns: CaseColumns | undefined, people: readonly string[], firms = false): CaseColumn[] {
  const known = new Set(people);
  return [...columns?.values() ?? []].filter(({ label, values, firm, counts }) => values.length > 1 && !counts && !saysOutcome(label) && !saysWhether(label, values) && (firms && firm || 2 * values.filter((value) => known.has(value.trim().toLowerCase())).length < values.length));
}

/** The part of the steps of its cases a firm does at most, and the part others do at least. */
const A_FIRM_DOES = 0.25, OTHERS_DO = 0.5;
/**
 * Round SH: marks the columns that name a firm. Aircraft of one handling company wait 34 minutes to be cleaned between 5:00 and 8:00: as "Skyhand" pushes them back in its own name
 * the column "handler" was taken for whose hands they are in, and the wait was told in four lines of four of its teams.
 */
export function* withFirmsSlices(columns: CaseColumns, { offsets, people }: { offsets: ArrayLike<number>; people?: { names: readonly string[]; of: ArrayLike<number> } }): Slices<CaseColumns> {
  if (!people) return columns;
  const known = new Map(people.names.map((name, at) => [name, at])), out = new Map(columns);
  for (const [id, column] of columns) {
    const doers = column.values.map((value) => known.get(value.trim().toLowerCase()) ?? -1);
    if (!doers.length || 2 * doers.filter((doer) => doer >= 0).length < doers.length) continue;
    let all = 0, own = 0, others = 0;
    yield* inChunks(column.of.length, (from, to) => { for (let index = from; index < to; index++) {
      const doer = column.of[index] === NO_VALUE ? -1 : doers[column.of[index]];
      if (doer < 0) continue;
      all += offsets[index + 1] - offsets[index];
      for (let at = offsets[index]; at < offsets[index + 1]; at++) if (people.of[at] === doer) own++; else if (people.of[at] >= 0) others++;
    } });
    if (own > 0 && own <= A_FIRM_DOES * all && others >= OTHERS_DO * all) out.set(id, { ...column, firm: true });
  }
  return out;
}

const plain = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Round NT: goes through the columns of a big log's case at its first event and, where it is another one, at its last: `at` is the event to read the value of. */
function endRows(log: LeanCases): (index: number, visit: (key: string, column: LeanColumn, at: number, last: boolean) => void) => void {
  const { starts } = log.reader;
  return (index, visit) => {
    const first = starts[index], end = starts[index + 1];
    for (let turn = 0; turn < Math.min(2, end - first); turn++) {
      const at = log.headOf(turn ? end - 1 : first);
      if (at >= 0) for (const { key, column } of namedColumns(log.layoutAt(at)!)) visit(key, column, at, turn === 1);
    }
  };
}

/** Round NT: whether an event's value says something, and whether two events have different ones, by the numbers of the values where there are few. */
function saying(column: LeanColumn, says: (value: string | null) => boolean): { says: (at: number) => boolean; differ: (a: number, b: number) => boolean } {
  const { coded } = column, times = column.times?.times;
  if (coded) { const { codes, texts } = coded, known = Uint8Array.from([null, ...texts], (text) => Number(says(text))); return { says: (at) => known[codes[at]] === 1, differ: (a, b) => codes[a] !== codes[b] }; }
  // A whole time says something.
  if (times) return { says: (at) => !Number.isNaN(times[at]), differ: (a, b) => times[a] !== times[b] };
  return { says: (at) => says(column.at(at)), differ: (a, b) => column.at(a) !== column.at(b) };
}

/**
 * The columns with up to 20 values. The value is that of the case's last row, as the case stands now, or of its first one
 * where only that is filled. A target set by a column holds on when a filter leaves one of its values only.
 */
export function* caseColumnSlices(traces: readonly Trace[]): Slices<CaseColumns> {
  const size = traces.length;
  interface Found { label: string; values: Map<string, number>; of: Uint8Array; changing: number; /** Cases with a value, and those that did not have it in their first row. */ cases: number; late: number; }
  const found = new Map<string, Found | null>();
  // Round NK: by the column's name alone: an id put together for every value of every case took a second.
  const byKey = { case: new Map<string, Found | null>(), event: new Map<string, Found | null>() };
  const put = (level: "case" | "event", key: string, value: string | null | undefined, index: number, over: boolean) => {
    if (value === null || value === undefined || value === "" || (level === "case" && key === "concept:name")) return;
    let column = byKey[level].get(key);
    if (column === null) return;
    if (!column) {
      byKey[level].set(key, column = { label: key, values: new Map(), of: new Uint8Array(size).fill(NO_VALUE), changing: 0, cases: 0, late: 0 });
      found.set(`${level}:${key}`, column);
    }
    let place = column.values.get(value);
    if (place === undefined) {
      if (column.values.size === MOST_VALUES) { byKey[level].set(key, null); found.set(`${level}:${key}`, null); return; }
      column.values.set(value, place = column.values.size);
    }
    if (column.of[index] === NO_VALUE) { column.cases++; if (over && level === "event") column.late++; }
    else if (column.of[index] !== place) column.changing++;
    if (over || column.of[index] === NO_VALUE) column.of[index] = place;
  };
  const lean = leanLog(traces), rows = lean && endRows(lean);
  yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      if (rows) {
        const own = traces[index].attributes;
        if (own) for (const key in own) put("case", key, own[key], index, true);
        rows(index, (key, column, at, last) => { if (byKey.event.get(key) !== null) put("event", key, column.at(at), index, last); });
        continue;
      }
      const { attributes, events } = traces[index];
      if (attributes) for (const key in attributes) put("case", key, attributes[key], index, true);
      const first = events[0]?.attributes, last = events.length > 1 ? events[events.length - 1].attributes : null;
      if (first) for (const key in first) put("event", key, first[key], index, false);
      if (last) for (const key in last) put("event", key, last[key], index, true);
    }
  });
  // Round LM-C202: "Damaged pallets", written down where a shipment is delivered and not in the row of its invoice, was read of
  // the shipments that were not invoiced yet alone: Compare said "2: 33%, 49% of the others" of 35 cases. What some cases have
  // in one of the two rows is looked for in all rows of the others.
  // Round LM-C215: nor did those come with the last step: that the crane of a repair stands in the last row of the three under way made it what came of a long repair.
  for (const [key, column] of byKey.event) if (column && column.cases < size) {
    const { late } = column;
    yield* valuesBetween(traces, key, (index) => column.of[index] === NO_VALUE, (index, value) => put("event", key, value, index, true));
    column.late = late;
  }
  // Round LM-C203: and the grade of a return, which stands in the row of its inspection only: Compare had no such kind of cases at all.
  // It is no `late` one: the machine a part waited for did not come of the wait.
  for (const key of keysBetween(traces)) if (!byKey.event.has(key)) yield* valuesBetween(traces, key, () => byKey.event.get(key) !== null, (index, value) => { put("event", key, value, index, true); const column = byKey.event.get(key); if (column) column.late = 0; });
  const columns = new Map<string, CaseColumn>();
  for (const [id, column] of found) {
    if (!column) continue;
    const came = column.cases < size ? stepItCameWith(traces, { level: id.startsWith("case:") ? "case" : "event", key: column.label }) : null;
    const names = [...column.values.keys()];
    // Round LM-C160: "+02:00" in place of "+01:00" is summer in Berlin, not another kind of case.
    if (onlyOffsets(names)) continue;
    // Round LM-C299: nor of how many rows the app itself put a step together (csv-step-lines.ts).
    if (id.startsWith("event:") && column.label === ROWS_COUNT) continue;
    // Round LM-C188: nor is the stage a move left ("97% of them are cases with from “Shipped”"), which says again what they went through.
    if (id.startsWith("event:") && names.length > 1 && !numbers(names) && saysStepBefore(traces, column.label)) continue;
    if (id.startsWith("event:") && (namesCases(traces, column.label) || !numbers(names) && saysStepLength(traces, column.label))) continue;
    const order = names.map((_, place) => place).sort((a, b) => plain.compare(names[a], names[b]));
    const moved = new Uint8Array(names.length);
    order.forEach((place, at) => { moved[place] = at; });
    columns.set(id, { label: column.label, values: order.map((place) => names[place]), of: column.of.map((place) => place === NO_VALUE ? NO_VALUE : moved[place]), tells: names.length > 1 && !(id.startsWith("event:") && column.changing > ONE_VALUE * column.cases && saysDoneYet(column.label, names)) && !namesMonths({ values: names.map((value) => ({ value })) }) && column.changing <= CHANGING * size && !(numbers(names) && restatesDuration(traces, lastValue(id))), ...(column.late >= FROM_START * column.cases && !givenOnTheWay(traces, column.label) ? { late: true as const } : {}), ...(came === null ? {} : { came }), ...(id.startsWith("event:") && column.changing > 0 ? { changes: true as const } : {}) });
  }
  // Round LM-C227: a number whose word stands in another column says nothing by itself, nor does the variant a process mining tool wrote down.
  for (const [id, column] of columns) {
    const level = id.startsWith("case:") ? "case" : "event";
    if (countsSteps(traces, level, column.label)) { column.tells = false; column.counts = true; }
    if (!column.tells) continue;
    if (namesVariants(traces, level, column.label)) column.tells = false;
    // Round LM-C301: "Is Closed Won" says again who came to "Closed won".
    else if (yield* repeatsStepsSlices(traces, column.label, column.values.length, (index) => column.of[index] === NO_VALUE ? null : column.values[column.of[index]])) column.tells = false;
    else if (holdsCodes(column.label, column.values)) column.tells = !(level === "event" && codesSteps(traces, column.label)) && ![...columns].some(([other, words]) => other.startsWith(`${level}:`) && words.tells && holdsWords(words.values) && sameCases(column, words));
  }
  return columns;
}

/** Whether two columns split the cases the same way. */
function sameCases(one: CaseColumn, other: CaseColumn): boolean {
  if (one.values.length !== other.values.length) return false;
  const to = new Map<number, number>(), from = new Map<number, number>();
  return one.of.every((place, index) => {
    const there = other.of[index];
    if ((to.get(place) ?? there) !== there || (from.get(there) ?? place) !== place) return false;
    to.set(place, there); from.set(there, place);
    return true;
  });
}

/** The columns named in the rows between a case's first and last one, of a sample of the cases. */
function keysBetween(traces: readonly Trace[]): Set<string> {
  const keys = new Set<string>(), every = Math.max(1, Math.floor(traces.length / SAMPLED));
  for (let index = 0; index < traces.length; index += every) {
    const { events } = traces[index];
    for (let at = 1; at < events.length - 1; at++) { const own = columnsOf(events[at]); if (own) for (const key in own) keys.add(key); }
  }
  return keys;
}
/** Cases asked for the names of their columns. */
const SAMPLED = 2_000;

/**
 * Round LM-C274: whether most cases have a value of the column in the first half of their rows already, with two rows or more after it. The
 * "Queue" of a call stands on all of its rows but the first two, so "When “Abandoned” comes more than 10 minutes after “Queued”, “Queue” is
 * “Billing” in 3% of the cases" was told as what came of the wait.
 * Round SD: a big log's events name their columns apart from what stands in them (`columnsOf`), so of 118,000 parcels it still was.
 */
function givenOnTheWay(traces: readonly Trace[], key: string): boolean {
  const every = Math.max(1, Math.floor(traces.length / SAMPLED));
  let cases = 0, early = 0;
  for (let index = 0; index < traces.length; index += every) {
    const { events } = traces[index], first = events.findIndex((event) => Boolean(cellAt(event, key)));
    if (first < 0) continue;
    cases++;
    if (2 * first < events.length && events.length - 1 - first >= 2) early++;
  }
  return 2 * early > cases;
}

/** Tells the last value of a column in the rows of each case asked for, and before it one that differs, where there is one. */
function* valuesBetween(traces: readonly Trace[], key: string, asked: (index: number) => boolean, tell: (index: number, value: string) => void): Slices<void> {
  const coded = codedColumn(traces, key);
  // A big log's column of too many values to number is none that tells cases apart.
  if (!coded && leanLog(traces)) return;
  yield* inChunks(traces.length, (from, to) => {
    for (let index = from; index < to; index++) {
      if (!asked(index)) continue;
      let last: string | null = null, other: string | null = null;
      const see = (value: string | null | undefined) => { if (!value) return; if (last === null) last = value; else if (value !== last) other = value; };
      if (coded) { const { starts, codes, texts } = coded; for (let at = starts[index + 1] - 1; at >= starts[index] && other === null; at--) if (codes[at]) see(texts[codes[at] - 1]); }
      else { const { events } = traces[index]; for (let at = events.length - 1; at >= 0 && other === null; at--) see(events[at].attributes?.[key]); }
      if (other !== null) tell(index, other);
      if (last !== null) tell(index, last);
    }
  });
}

/** Round LM-C164: by the same ids, 1 for each case without a value in the column, null where every case has one. */
export type CaseGaps = ReadonlyMap<string, Uint8Array | null>;

/** A column is told from the start where nearly all that have a value have it in their first row. */
const FROM_START = 0.95;
/** Longer texts say something: no need to look at them twice. */
const NOTHING_LONG = 16;

/**
 * Round LM-C164: which cases have no value in which column, kept beside the flat cases: Compare says "71% of them are cases
 * with no Energy certificate" also of the cases a filter leaves out and of a log opened earlier, whose rows are gone. A
 * column that is filled in on the way, or that says something of the steps, is not among them.
 */
export function* caseGapSlices(traces: readonly Trace[]): Slices<CaseGaps> {
  const size = traces.length;
  interface Seen { given: Uint8Array; cases: number; first: number; changing: number; }
  const seen = { case: new Map<string, Seen>(), event: new Map<string, Seen>() };
  const says = (value: string | null | undefined): value is string => Boolean(value) && (value!.length > NOTHING_LONG || !saysNothing(value!));
  const give = (level: "case" | "event", key: string, index: number, first: boolean) => {
    let column = seen[level].get(key);
    if (!column) seen[level].set(key, column = { given: new Uint8Array(size), cases: 0, first: 0, changing: 0 });
    if (!column.given[index]) { column.given[index] = 1; column.cases++; if (first) column.first++; }
    return column;
  };
  const lean = leanLog(traces), rows = lean && endRows(lean), read = new Map<LeanColumn, ReturnType<typeof saying> & { first: number }>();
  if (rows) yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      const { attributes } = traces[index];
      if (attributes) for (const key in attributes) if (key !== "concept:name" && says(attributes[key])) give("case", key, index, true);
      const begin = lean.reader.starts[index];
      rows(index, (key, column, at, last) => {
        let own = read.get(column);
        if (!own) read.set(column, own = { ...saying(column, says), first: -1 });
        if (!own.says(at)) return;
        const given = give("event", key, index, !last);
        // `first`: where the first event has its value, as long as the case is this one's.
        if (!last) own.first = at; else if (own.first >= begin && own.differ(own.first, at)) given.changing++;
      });
    }
  });
  else yield* inChunks(size, (from, to) => {
    for (let index = from; index < to; index++) {
      const { attributes, events } = traces[index], first = events[0]?.attributes, last = events.length > 1 ? events[events.length - 1].attributes : null;
      if (attributes) for (const key in attributes) if (key !== "concept:name" && says(attributes[key])) give("case", key, index, true);
      if (first) for (const key in first) if (says(first[key])) give("event", key, index, true);
      if (last) for (const key in last) if (says(last[key])) { const column = give("event", key, index, false); if (first && says(first[key]) && first[key] !== last[key]) column.changing++; }
    }
  });
  const gaps = new Map<string, Uint8Array | null>();
  for (const level of ["case", "event"] as const) for (const [key, { given, cases, first, changing }] of seen[level])
    // Round LM-C212: nor one written into every row of a case once it is over: "100% of them are cases with no stars", of the orders cancelled, said that nobody rates these.
    if (first >= FROM_START * cases && changing <= CHANGING * cases && !(cases < size && cameWithAStep(traces, { level, key }))) gaps.set(`${level}:${key}`, cases === size ? null : given.map((one) => 1 - one));
  return gaps;
}

/** Two logs' cases without a value, the second log's after the first's: of the columns both have. */
export function joinGaps(a: CaseGaps | undefined, b: CaseGaps | undefined, sizeA: number, sizeB: number): CaseGaps {
  const joined = new Map<string, Uint8Array | null>();
  for (const [id, first] of a ?? []) {
    const second = b?.get(id);
    if (second === undefined) continue;
    if (!first && !second) { joined.set(id, null); continue; }
    const lacks = new Uint8Array(sizeA + sizeB);
    if (first) lacks.set(first);
    if (second) lacks.set(second, sizeA);
    joined.set(id, lacks);
  }
  return joined;
}

const numbers = (names: readonly string[]) => names.length >= 5 && names.every((name) => name.trim() !== "" && Number.isFinite(Number(name)));

/** A case's value in the column `id` as the columns above read it: that of its last row, else of its first. */
const lastValue = (id: string) => {
  const level = id.slice(0, id.indexOf(":")), key = id.slice(id.indexOf(":") + 1);
  return (trace: Trace) => level === "case" ? trace.attributes?.[key] : trace.events[trace.events.length - 1]?.attributes?.[key] || trace.events[0]?.attributes?.[key];
};

/** Two logs' columns as one, the second log's cases after the first's: those both have. */
export function joinColumns(a: CaseColumns | undefined, b: CaseColumns | undefined): CaseColumns {
  const joined = new Map<string, CaseColumn>();
  for (const [id, first] of a ?? []) {
    const second = b?.get(id);
    if (!second) continue;
    const values = [...first.values], place = second.values.map((value) => { const at = values.indexOf(value); return at >= 0 ? at : values.push(value) - 1; });
    if (values.length >= NO_VALUE) continue;
    const of = new Uint8Array(first.of.length + second.of.length);
    of.set(first.of);
    second.of.forEach((value, index) => { of[first.of.length + index] = value === NO_VALUE ? NO_VALUE : place[value]; });
    joined.set(id, { label: first.label, values, of, tells: first.tells, ...(first.firm && second.firm ? { firm: true as const } : {}) });
  }
  return joined;
}
