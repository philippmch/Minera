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
import type { StillOpen } from "./still-open";
import { DONE_WITH, isGivenUp, isRefusal, isVerdict, STILL_OPEN } from "./verdict-words";

/** How a case stands: "Status", "STATUS_CURRENT", "Ticket status", "Case State"; not of a step or of something else ("Payment status", "Marital status"). */
const HOW_IT_STANDS = /^(?:(?:current|overall|latest|final|case|ticket|request|permit|application|claim|order|incident|issue|record|project|job|work ?order|file|aktueller?|vorgangs?|fall|antrags?|auftrags?|bearbeitungs)[ -]?)*(?:status|state|zustand|statut|estado|stato|stan)(?: (?:current|now|today|aktuell|actual|actuel|name|desc|description))?$/iu;
/** That somebody is at it, or it waits for somebody, beside "Open", "Pending" and "In progress" (STILL_OPEN). */
const AT_IT = /^(?:(?:in|under|pending|awaiting|waiting(?: for| on)?) \p{L}+(?: \p{L}+){0,2}|(?:on|auf) hold|active|laufend|aktiv|wartend|wartet auf .+|in (?:prüfung|klärung|arbeit)|en (?:revisión|trámite|instruction|attente(?: .+)?)|in (?:lavorazione|attesa)|wacht op .+)$/iu;
/** In words like those, that it is over all the same: "in effect", "in service", "in force". */
const IN_FORCE = /^in (?:effect|force|service|use|stock|full|kraft|betrieb)$/iu;
const plain = (text: string) => text.trim().replace(/[\s_]+/g, " ");
export const saysItIsOpen = (value: string): boolean => { const said = plain(value); return (STILL_OPEN.test(said) || AT_IT.test(said)) && !IN_FORCE.test(said) && !saysItIsOver(value); };
const saysItIsOver = (value: string): boolean => { const said = plain(value); return isVerdict(said) || DONE_WITH.test(said) || isGivenUp(said) || isRefusal(said) || /^(?:final(?:i[sz])?ed|resolved|gelöst|expired)$/iu.test(said); };

/** Different ways to stand at most; cases needed that are open and that are over; the part of the cases a column must say one thing of all along. */
const MOST = 30, FEWEST = 3, STEADY = 0.98;
/** The part of the open ones that may stand where most of the others are over: a status nobody keeps up says nothing. */
const AT_THE_END = 0.1;
const MOST_BYTES = 64 << 20;

/** The cases that a status calls open which stands on all rows of a case; null where the file has none, or it does not go with where the cases have come to. */
export async function statedOpenIn(file: File, delimiter: string, { caseColumn, activityColumn, timestampColumn, resourceColumn }: CsvRoleColumns, end: number): Promise<StillOpen | null> {
  if (file.size > MOST_BYTES) return null;
  const records = csvRecords(await file.slice(0, 1 << 16).text(), false, 400), names = csvHeaderNames(records[0] ?? "", delimiter), sample = records.slice(1).map((record) => csvHeaderNames(record, delimiter));
  const [id, step] = [caseColumn, activityColumn].map((name) => names.indexOf(name ?? ""));
  if (id < 0 || step < 0) return null;
  for (const [at, name] of names.entries()) {
    if ([caseColumn, activityColumn, timestampColumn, resourceColumn].includes(name) || !HOW_IT_STANDS.test(plain(name.replace(/([a-z\d])([A-Z])/g, "$1 $2"))) || !steadyIn(sample, id, at)) continue;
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

async function openBy(file: File, delimiter: string, places: readonly [id: number, step: number, status: number], end: number): Promise<StillOpen | null> {
  const asked = [...new Set(places)].sort((a, b) => a - b), cells = places.map((place) => asked.indexOf(place)), cases = new Map<string, { status: string; steps: Set<string> }>(), values = new Set<string>();
  let changing = 0;
  await forEachPieceOf(file, (text) => {
    const rows = new CellRows(text, delimiter, asked);
    rows.next();
    while (rows.next()) {
      const [id, step, status] = cells.map((cell) => (rows.cell(cell) ?? "").trim());
      if (!id) continue;
      const own = cases.get(id);
      if (!own) { cases.set(id, { status, steps: new Set([step]) }); if (values.size <= MOST) values.add(status); } else { own.steps.add(step); if (own.status !== status) changing++; }
    }
    return values.size <= MOST;
  });
  if (values.size > MOST || changing > (1 - STEADY) * cases.size) return null;
  const isOpen = new Set([...values].filter(saysItIsOpen)), all = [...cases], open = all.filter(([, { status }]) => isOpen.has(status)), over = all.filter(([, { status }]) => saysItIsOver(status));
  if (open.length < FEWEST || over.length < FEWEST) return null;
  // Where those that are over have a step the open ones lack, the status is kept up.
  const share = (of: typeof all, step: string) => of.filter(([, { steps }]) => steps.has(step)).length / of.length;
  const steps = new Set(over.flatMap(([, { steps }]) => [...steps])), told = [...steps].some((step) => share(over, step) >= 0.5 && share(open, step) <= AT_THE_END);
  return told ? { ids: open.map(([id]) => id), until: open.map(() => null), end } : null;
}
