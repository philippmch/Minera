// Round LM-C360: a ledger's open items: what customers owe, or what is owed to suppliers.
//
//   Belegnr.; Debitor;   Belegdatum; Fälligkeit; Betrag;   Mahnstufe
//   RE-10300; Celik Bau; 02.05.2026; 16.05.2026; 2.561,35; 2
//
// A row an invoice, the day it was written, the day it is due, and no status, as all of them are open. With one date alone it was no table of steps, and the
// customers were taken for them: "20% of the cases with Fälligkeit in July end with “Gerber OHG”". Its one step is that the invoice was written; what it is
// opened for is how far each is past its day (open-ages.ts).
import { nameWords } from "./csv-step-pairs";
import { changeTime } from "./csv-activity-join";
import type { MilestoneDate } from "./csv-milestones";
import { leftToPay } from "./left-to-pay";

const plain = (name: string) => nameWords(name).join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Columns only a list of what is open has: what is left to pay, how often it was asked for, how late it is. */
const LEFT = /(?:^| )(?:open|outstanding|unpaid|offene[rs]?|openstaand|pendiente|restant|aperto) (?:amount|balance|items?|betrag|posten|saldo|bedrag|importe|montant|importo)(?: |$)|(?:^| )(?:balance due|amount outstanding|restbetrag|solde restant|saldo pendiente|dunning|mahn(?:stufe|stand|kennzeichen|status)|reminder level|days (?:overdue|past due|late|in arrears)|arrears|verzugstage|tage (?:uberfallig|in verzug))(?: |$)/;
const SUM = /(?:^| )(?:amount|betrag|summe|total|balance|saldo|montant|importe|importo|bedrag|belopp|belob|kwota|value|gross|brutto|netto|net)(?: |$)/;
/** Names of files that hold them. */
const NAMED = /(?:^|[^a-z])(?:open[ _-]?(?:items?|invoices?|receivables?|payables?|bills?)|offene?[ _-]?(?:posten|rechnungen|forderungen)|opos|unpaid|outstanding|(?:aged|open)[ _-]?(?:debtors?|creditors?|receivables?|payables?)|ag(?:e)?ing|openstaande|facturas?[ _-]pendientes?|factures?[ _-]impayees?)(?:[^a-z]|$)/;
/** Whether a table of a row a case holds open items alone, by its columns or what its file is called. */
export const holdsOpenItems = (names: readonly string[], fileName = ""): boolean => names.some((name) => LEFT.test(plain(name)) || leftToPay(name) && !/\bdue\b/i.test(name)) || NAMED.test(fileName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase());

/** Round LM-C363: "open_orders_2026-07-06.csv", "Offene Aufträge.xlsx", "sales order backlog.csv"; not "open data". */
const OF_OPEN = /(?:^| )(?:open(?! (?:data|source|access))|outstanding|unpaid|unfulfilled|undelivered|overdue|pending|backlog|offene[nrs]?|uberfallige?|openstaande?|pendientes?|en cours|ouverte?s?|(?:auftrags|order)bestand)(?= |$)/;
export const namedOfOpen = (fileName: string): boolean => OF_OPEN.test(plain(fileName.replace(/\.[^.]*$/, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[^\p{L}\p{M}]+/gu, " ")));
/** What a booking is, in a ledger's list: "Bill", "Vendor Credit", "RV", "Teilzahlung". */
const KIND_OF_ITEM = /^(?:(?:transaction|document|doc|voucher|item|entry|posting|invoice) ?(?:type|kind|class|code)|type|trans(?:action)?|beleg ?art|buchungsart|vorgangsart|art|type de (?:piece|document)|tipo(?: de)? documento|documenttype|boekingstype)$/;
export const kindOfItem = (name: string): boolean => KIND_OF_ITEM.test(plain(name).trim());
const DUE = /(?:^| )(?:due|falligkeit|faellig|fallig(?: am)?|echeance|vencimiento|scadenza|verval(?:datum|dag)|zahlbar bis)(?: |$)/;
/** The number of an invoice, which may come back: "Rechnungsnummer", "Bill no", "Num", "N° facture". */
const ITEM_NUMBER = /^(?:(?:invoice|bill|document|doc|voucher|rechnungs?|beleg|faktura?|factuur|facture|factura|fattura)[ .-]?(?:no|nr|num|number|nummer|id|#|ref)?\.?|num|(?:n°|nº|no|nr|num(?:ero)?)\.? (?:de |di )?(?:la )?(?:facture|factura|fattura|piece|documento?))$/;
/** Whose invoice it is. */
const PARTY = /^(?:vendor|supplier|customer|client|contact|debtor|creditor|debitor|kreditor|kunde|lieferant|konto|geschaftspartner|business partner|partner|account|payee|fournisseur|cliente|proveedor|klant|leverancier|company|firma|name)(?: (?:name|no|nr|number|id|code|account))?$/;
/** Round LM-C362: "Vendor", "Kunde", "Customer name". */
export const isParty = (name: string): boolean => PARTY.test(plain(name).trim());
/** Numbers that come back, and the part of these that are each another party's, for the party to belong to the number; numbers so many bookings have at least. */
const COME_BACK = 3, ANOTHER = 0.5, OF_ITS_OWN = 0.6;
/**
 * Round LM-C361: suppliers number their bills each for themselves, so that "1042" in a list of unpaid bills is one of Birk's and one of Adler's: both were one
 * bill. The column that says whose it is, where most numbers that come back come with another one; null where they do not.
 */
export function itemBeside(names: readonly string[], rows: readonly (readonly string[])[], caseColumn: string): string | null {
  const id = names.indexOf(caseColumn), cell = (row: readonly string[], at: number) => (row[at] ?? "").trim(), held = rows.filter((row) => cell(row, id));
  if (id < 0 || PARTY.test(plain(caseColumn).trim()) || !names.some((name) => DUE.test(plain(name))) || !names.some((name) => SUM.test(plain(name)) || LEFT.test(plain(name)))) return null;
  for (const [at, name] of names.entries()) {
    if (at === id || !PARTY.test(plain(name).trim()) || held.filter((row) => cell(row, at)).length < MOST_ROWS * held.length) continue;
    const parties = new Map<string, { rows: number; who: Set<string> }>(), pairs = new Set<string>();
    for (const row of held) { const no = cell(row, id), who = cell(row, at); let own = parties.get(no); if (!own) parties.set(no, own = { rows: 0, who: new Set() }); own.rows++; own.who.add(who); pairs.add(`${no}\0${who}`); }
    const back = [...parties.values()].filter((own) => own.rows > 1), others = back.filter(({ who }) => who.size > 1);
    if (others.length >= COME_BACK && others.length >= ANOTHER * back.length && pairs.size >= OF_ITS_OWN * held.length) return name;
  }
  return null;
}

/** Round LM-C362: whether a column has the numbers of the items of such a table, of which a row may have none. */
export const itemNumberOf = (names: readonly string[], column: string): boolean => (ITEM_NUMBER.test(plain(column).trim()) || /^ref(?:erence)?$/.test(plain(column).trim())) && names.some((name) => DUE.test(plain(name))) && names.some((name) => SUM.test(plain(name)) || LEFT.test(plain(name)));
/** Columns that tell an item without a number from the others, and stay as they are from one week's list to the next: the day it was written on and its amount. */
export function itemMarks(names: readonly string[], dated: (column: number) => boolean): number[] {
  const on = (of: (name: string) => boolean) => names.findIndex((name) => of(plain(name))), due = (name: string) => DUE.test(name), date = names.findIndex((name, at) => !due(plain(name)) && dated(at)), sum = on((name) => SUM.test(name) && !LEFT.test(name) && !due(name));
  return [date < 0 ? on(due) : date, sum < 0 ? on((name) => SUM.test(name) || LEFT.test(name)) : sum].filter((at) => at >= 0);
}
/** Rows, and the part of them that must have a number, both days, and the due one not before the other. */
const FEWEST = 10, MOST_ROWS = 0.9;
/**
 * The column of the number of each item, where the rows are such items: one day they were written on, another they are due by, and an amount. Round LM-C361: a
 * part paid of it may stand on a row of its own under the same number, and suppliers may use the same numbers (`beside`: the column that says whose it is).
 */
export function openItemColumn(names: readonly string[], rows: readonly (readonly string[])[], dates: readonly MilestoneDate[], ids: readonly { name: string; unique: boolean; filled: number }[], dayFirst: boolean): { caseColumn: string; beside?: string } | null {
  const most = MOST_ROWS * rows.length, written = dates.filter((date) => date.step && !date.notes), due = dates.filter((date) => date.why === "plan" && date.filled >= most);
  if (rows.length < FEWEST || written.length !== 1 || written[0].filled < most || !due.length || !names.some((name) => SUM.test(plain(name)) || LEFT.test(plain(name)))) return null;
  const [then, by] = [written[0].name, due[0].name].map((name) => names.indexOf(name)), inOrder = (of: typeof rows) => of.filter((row) => changeTime((row[by] ?? "").trim(), dayFirst) >= changeTime((row[then] ?? "").trim(), dayFirst)).length >= MOST_ROWS * of.length;
  const own = ids.find((id) => id.unique && !/\.\p{L}/u.test(id.name) && id.filled >= 0.95 * rows.length);
  if (own) return inOrder(rows) ? { caseColumn: own.name } : null;
  // Where a column says which row is the invoice and which a payment, that is the step.
  if (names.some(kindOfItem)) return null;
  for (const name of names) {
    if (!ITEM_NUMBER.test(plain(name).trim())) continue;
    const held = rows.map((row) => (row[names.indexOf(name)] ?? "").trim()).filter(Boolean), distinct = new Set(held).size;
    if (held.length < 0.95 * rows.length) continue;
    const beside = itemBeside(names, rows, name), at = names.indexOf(name), seen = new Set<string>();
    if (beside !== null) { if (inOrder(rows)) return { caseColumn: name, beside }; continue; }
    // What was paid of it came after it was written, if not after it was due.
    const first = [...rows].sort((a, b) => changeTime((a[then] ?? "").trim(), dayFirst) - changeTime((b[then] ?? "").trim(), dayFirst)).filter((row) => { const no = (row[at] ?? "").trim(); return no !== "" && !seen.has(no) && Boolean(seen.add(no)); });
    if (distinct >= OF_ITS_OWN * rows.length && inOrder(first)) return { caseColumn: name };
  }
  return null;
}
