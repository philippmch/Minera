// Round LM-C339: cases the file itself calls still open (from watched-until.ts).
//
//   PERMIT_NUMBER, PLAN_REVIEW_COMPLETE_DATE, APPROVED_DATE, FINALED_DATE, STATUS_CURRENT
//   BP-2025-10812, 03/14/2025,                ,              ,             In Review
//
// Permits, tickets and claims are exported with how each stands on the day of the export beside its dates. One that has lain in review for half a year
// had been there far longer than the others, so it counted as one that "stops early", and "3% end with “Plan review complete”" was said of cases whose
// status is "In Review". They still run, however long ago their last step was.
import { csvHeaderNames, csvRecords, type CsvRoleColumns } from "./app-logic";
import { CellRows } from "./csv-cells";
import { forEachPieceOf } from "./csv-date-time";
import { closesDeal, dealOver, dealStage, isStageOfDeal } from "./csv-deals";
import { leftToPay } from "./left-to-pay";
import { holdsOpenItems, kindOfItem, namedOfOpen } from "./open-items";
import type { StillOpen } from "./still-open";
import { tableJob } from "./table-jobs";
import { isBeing, saysItIsOpen, saysItIsOver } from "./verdict-words";
export { saysItIsOpen };
import { element, EVENT, valueOf } from "./xes-text";
import { tracesRead } from "./xes-traces";

/** How a case stands: "Status", "STATUS_CURRENT", "Ticket status", "Case State"; not of a step or of something else ("Payment status", "Marital status"). */
const HOW_IT_STANDS = /^(?:(?:current|overall|latest|final|case|ticket|request|permit|application|claim|order|incident|issue|record|project|job|work ?order|file|aktueller?|vorgangs?|fall|antrags?|auftrags?|bearbeitungs)[ -]?)*(?:status|state|zustand|statut|estado|stato|stan)(?: (?:current|now|today|aktuell|actual|actuel|name|desc|description))?$/iu;
const plain = (text: string) => text.trim().replace(/[\s_]+/g, " ");
export const namesHowItStands = (name: string) => HOW_IT_STANDS.test(plain(name.replace(/([a-z\d])([A-Z])/g, "$1 $2")));
/** Different ways to stand at most; cases needed that are open and that are over; the part of the cases a column must say one thing of all along. */
const MOST = 30, FEWEST = 3, STEADY = 0.98;
/** Round LM-C360: steps a list of open items has at most. */
const FEW_STEPS = 4;
/** And kinds of bookings. */
const FEW_KINDS = 20;
/** The part of the open ones that may stand where most of the others are over: a status nobody keeps up says nothing. */
const AT_THE_END = 0.1;
const MOST_BYTES = 64 << 20;
/** Cases of a list that are all open, at least. */
const FEWEST_LISTED = 10;

/** The cases that a status calls open which stands on all rows of a case; null where the file has none, or it does not go with where the cases have come to. */
export async function statedOpenIn(file: File, delimiter: string, { caseColumn, activityColumn, timestampColumn, resourceColumn }: CsvRoleColumns, end: number): Promise<StillOpen | null> {
  if (file.size > MOST_BYTES) return null;
  const records = csvRecords(await file.slice(0, 1 << 16).text(), false, 400), names = csvHeaderNames(records[0] ?? "", delimiter), sample = records.slice(1).map((record) => csvHeaderNames(record, delimiter));
  const [id, step] = [caseColumn, activityColumn].map((name) => names.indexOf(name ?? ""));
  if (id < 0 || step < 0) return null;
  // Round LM-C359: a list with a single date has its status for the step: each ticket is "Open", "Pending" or "Waiting on customer" since it came in.
  if (namesHowItStands(names[step]) && new Set(sample.map((row) => row[id])).size === sample.length) {
    const found = await openBy(file, delimiter, [id, step, step], end, true, namedOfOpen(file.name));
    if (found) return { ...found, stated: names[step] };
  }
  // Round LM-C363: a list of open deals with the day each is to be closed by, and the stages of deals some of which are won or lost.
  if (isStageOfDeal(names[step]) && names.some(closesDeal) && new Set(sample.map((row) => row[id])).size === sample.length) { const found = await openBy(file, delimiter, [id, step, step], end, true, true); if (found) return { ...found, stated: names[step] }; }
  const stage = dealStage(names, sample);
  if (stage >= 0 && stage !== step) { const found = await openBy(file, delimiter, [id, step, stage], end, false, false, (value) => !dealOver(value)); if (found) return { ...found, stated: names[stage] }; }
  // Round LM-C360: nor has a ledger's list of open items anything that is paid.
  // Round LM-C361: unless a column says of some that nothing is left to pay.
  const left = names.findIndex((name) => leftToPay(name)), paid = left < 0 ? null : await leftOpen(file, delimiter, [id, left], end);
  if (paid) return { ...paid, stated: names[left] };
  if (holdsOpenItems(names, file.name)) { const items = await allAlike(file, delimiter, [id, step], end, kindOfItem(names[step])); if (items) return items; }
  for (const [at, name] of names.entries()) {
    if ([caseColumn, activityColumn, timestampColumn, resourceColumn].includes(name) || !namesHowItStands(name) || !steadyIn(sample, id, at)) continue;
    const found = await openBy(file, delimiter, [id, step, at], end);
    if (found) return { ...found, stated: name };
  }
  return null;
}

/** Whether the first cases have one value of a column each. */
function steadyIn(rows: readonly (readonly string[])[], id: number, at: number): boolean {
  const own = new Map<string, string>();
  let same = 0, other = 0;
  for (const row of rows) { const before = own.get(row[id]), value = row[at] ?? ""; if (before === undefined) own.set(row[id], value); else if (before === value) same++; else other++; }
  return same > 0 && other <= (1 - STEADY) * (same + other);
}

/** An amount that is nothing ("0,00", "€ 0.00"), and one that is something. */
const IS_NOTHING = /^[^1-9]*0[^1-9]*$/, IS_SOMETHING = /[1-9]/;
/** Round LM-C361: the cases of which something is left to pay, where that is so of some and not of others (Xero's list of all invoices has 0.00 as "Amount Due" of those paid). */
async function leftOpen(file: File, delimiter: string, places: readonly [id: number, left: number], end: number): Promise<StillOpen | null> {
  const asked = [...new Set(places)].sort((a, b) => a - b), cells = places.map((place) => asked.indexOf(place)), cases = new Map<string, boolean>();
  let rows = 0, told = 0;
  await forEachPieceOf(file, (text) => {
    const piece = new CellRows(text, delimiter, asked);
    piece.next();
    while (piece.next()) {
      const own = (piece.cell(cells[0]) ?? "").trim(), left = (piece.cell(cells[1]) ?? "").trim();
      if (!own) continue;
      rows++;
      if (IS_SOMETHING.test(left) || IS_NOTHING.test(left)) told++;
      // Of several rows the last one says what is left now.
      cases.set(own, IS_SOMETHING.test(left));
    }
    return true;
  });
  const open = [...cases].filter(([, left]) => left).map(([own]) => own);
  return told >= STEADY * rows && open.length >= FEWEST && cases.size - open.length >= FEWEST ? { ids: open, until: open.map(() => null), end } : null;
}

/** The cases of a table, all of them open, where each has the same steps (written, posted) and none of them ends a case; null else. `kinds`: the step is what kind of booking a row is, and an invoice has parts paid and credits beside it, or is a credit itself. */
async function allAlike(file: File, delimiter: string, places: readonly [id: number, step: number], end: number, kinds = false): Promise<StillOpen | null> {
  const asked = [...new Set(places)].sort((a, b) => a - b), cells = places.map((place) => asked.indexOf(place)), cases = new Map<string, number>(), steps = new Map<string, number>();
  let over = false;
  await forEachPieceOf(file, (text) => {
    const rows = new CellRows(text, delimiter, asked);
    rows.next();
    while (rows.next()) {
      const own = (rows.cell(cells[0]) ?? "").trim(), name = (rows.cell(cells[1]) ?? "").trim();
      if (!own || !name) continue;
      let step = steps.get(name);
      if (step === undefined) { steps.set(name, step = steps.size); if (step >= (kinds ? FEW_KINDS : FEW_STEPS) || saysItIsOver(name)) { over = true; return false; } }
      cases.set(own, (cases.get(own) ?? 0) | 1 << step);
    }
    return true;
  });
  const every = (1 << steps.size) - 1;
  return over || cases.size < FEWEST_LISTED || !kinds && [...cases.values()].some((own) => own !== every) ? null : { ids: [...cases.keys()], until: Array.from(cases, () => null), end, listed: true };
}

interface Standing { status: string; steps: Set<string> }
async function openBy(file: File, delimiter: string, places: readonly [id: number, step: number, status: number], end: number, /** Whether only a list of open cases, a row each, is asked for. */ listed = false, /** Round LM-C363: and the file is called one ("open_orders.csv"). */ named = false, isOpen = saysItIsOpen): Promise<StillOpen | null> {
  const asked = [...new Set(places)].sort((a, b) => a - b), cells = places.map((place) => asked.indexOf(place)), cases = new Map<string, Standing>(), values = new Set<string>();
  let changing = 0, twice = false;
  await forEachPieceOf(file, (text) => {
    const rows = new CellRows(text, delimiter, asked);
    rows.next();
    while (rows.next()) {
      const [id, step, status] = cells.map((cell) => (rows.cell(cell) ?? "").trim());
      if (!id) continue;
      const own = cases.get(id);
      if (own && listed) { twice = true; return false; }
      if (!own) { cases.set(id, { status, steps: new Set([step]) }); if (values.size <= MOST) values.add(status); } else { own.steps.add(step); if (own.status !== status) changing++; }
    }
    return values.size <= MOST;
  });
  const found = twice ? null : openOf(cases, values, changing, end, named, isOpen);
  return listed && !found?.listed ? null : found;
}

function openOf(cases: ReadonlyMap<string, Standing>, values: ReadonlySet<string>, changing: number, end: number, named = false, calledOpen = saysItIsOpen): StillOpen | null {
  if (values.size > MOST || changing > (1 - STEADY) * cases.size) return null;
  const isOpen = new Set([...values].filter(calledOpen)), all = [...cases], open = all.filter(([, { status }]) => isOpen.has(status)), over = all.filter(([, { status }]) => dealOver(status));
  // Round LM-C357: of a list of open tickets that is all it says. Customers and contracts are "active" whatever is done.
  // Round LM-C363: orders that are "Confirmed" or "Shipped" are open where the file is called so, and none is at an end.
  if (all.length >= FEWEST_LISTED && named && !over.length) return { ids: all.map(([id]) => id), until: all.map(() => null), end, listed: true };
  if (all.length >= FEWEST_LISTED && open.length === all.length && ![...values].some((value) => isBeing(value))) return { ids: open.map(([id]) => id), until: open.map(() => null), end, listed: true };
  if (open.length < FEWEST || over.length < FEWEST) return null;
  // Where those that are over have a step the open ones lack, the status is kept up.
  const share = (of: typeof all, step: string) => of.filter(([, { steps }]) => steps.has(step)).length / of.length;
  const steps = new Set(over.flatMap(([, { steps }]) => [...steps])), apart = [...steps].filter((step) => share(open, step) <= AT_THE_END), told = apart.some((step) => share(over, step) >= 0.5) || calledOpen !== saysItIsOpen && over.filter(([, { steps: own }]) => apart.some((step) => own.has(step))).length >= 0.5 * over.length;
  return told ? { ids: open.map(([id]) => id), until: open.map(() => null), end } : null;
}

/** Round LM-C340: the traces of a part of an XES log, how each stands by the attributes asked for, on the trace or on its events. */
interface TraceStanding { id: string; steps: string[]; statuses: { status: string; changes: boolean }[] }
const standingJob = tableJob<{ step: string; statuses: readonly string[] }, TraceStanding[]>("how traces stand", ({ step, statuses }) => {
  const name = element("concept:name"), what = element(step), asked = statuses.map(element);
  return (piece) => (piece.match(/<trace\b[^>]*>[\s\S]*?<\/trace>/g) ?? []).map((trace) => {
    const events = trace.match(EVENT) ?? [], first = trace.search(/<event\b/), own = first < 0 ? trace : trace.slice(0, first);
    return {
      id: valueOf(own, name).trim(), steps: [...new Set(events.map((event) => valueOf(event, what).trim()))],
      statuses: asked.map((key) => {
        if (key.test(own)) return { status: valueOf(own, key).trim(), changes: false };
        const values = events.map((event) => valueOf(event, key).trim());
        return { status: values[0] ?? "", changes: values.some((value) => value !== values[0]) };
      }),
    };
  });
});

/**
 * Round LM-C340: the same of an XES log. A list of permits saved as XES and opened again no longer said that 58 of them are open: "13 cases stop early" stood
 * in its place, as a table alone was looked at. `attributes`: the names of what the log's cases and events carry.
 */
export async function statedOpenInXes(file: File, attributes: readonly string[], step: string, end: number): Promise<StillOpen | null> {
  const statuses = [...new Set(attributes)].filter((name) => name !== step && namesHowItStands(name));
  if (!statuses.length || file.size > MOST_BYTES) return null;
  // The log is open already: where it cannot be read once more, nothing is said of how its cases stand.
  const traces = (await tracesRead(file, standingJob, { step, statuses }).catch(() => [])).flat().filter(({ id }) => id);
  for (const [at, name] of statuses.entries()) {
    const cases = new Map(traces.map(({ id, steps, statuses: own }) => [id, { status: own[at].status, steps: new Set(steps) }]));
    const found = openOf(cases, new Set([...cases.values()].map(({ status }) => status)), traces.filter(({ statuses: own }) => own[at].changes).length, end);
    if (found) return { ...found, stated: name };
  }
  return null;
}
