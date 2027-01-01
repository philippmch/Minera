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

const plain = (name: string) => nameWords(name).join(" ").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Columns only a list of what is open has: what is left to pay, how often it was asked for, how late it is. */
const LEFT = /(?:^| )(?:open|outstanding|unpaid|offene[rs]?|openstaand|pendiente|restant|aperto) (?:amount|balance|items?|betrag|posten|saldo|bedrag|importe|montant|importo)(?: |$)|(?:^| )(?:balance due|amount outstanding|restbetrag|solde restant|saldo pendiente|dunning|mahn(?:stufe|stand|kennzeichen|status)|reminder level|days (?:overdue|past due|late|in arrears)|arrears|verzugstage|tage (?:uberfallig|in verzug))(?: |$)/;
const SUM = /(?:^| )(?:amount|betrag|summe|total|balance|saldo|montant|importe|importo|bedrag|belopp|belob|kwota|value|gross|brutto|netto|net)(?: |$)/;
/** Names of files that hold them. */
const NAMED = /(?:^|[^a-z])(?:open[ _-]?(?:items?|invoices?|receivables?|payables?|bills?)|offene?[ _-]?(?:posten|rechnungen|forderungen)|opos|unpaid|outstanding|(?:aged|open)[ _-]?(?:debtors?|creditors?|receivables?|payables?)|ag(?:e)?ing|openstaande|facturas?[ _-]pendientes?|factures?[ _-]impayees?)(?:[^a-z]|$)/;
/** Whether a table of a row a case holds open items alone, by its columns or what its file is called. */
export const holdsOpenItems = (names: readonly string[], fileName = ""): boolean => names.some((name) => LEFT.test(plain(name))) || NAMED.test(fileName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase());

/** Rows, and the part of them that must have a number, both days, and the due one not before the other. */
const FEWEST = 10, MOST_ROWS = 0.9;
/** The column of the number of each item, where the rows are such items: one day they were written on, another they are due by, and an amount. */
export function openItemColumn(names: readonly string[], rows: readonly (readonly string[])[], dates: readonly MilestoneDate[], ids: readonly { name: string; unique: boolean; filled: number }[], dayFirst: boolean): string | null {
  const most = MOST_ROWS * rows.length, written = dates.filter((date) => date.step && !date.notes), due = dates.filter((date) => date.why === "plan" && date.filled >= most);
  if (rows.length < FEWEST || written.length !== 1 || written[0].filled < most || !due.length || !names.some((name) => SUM.test(plain(name)) || LEFT.test(plain(name)))) return null;
  const [then, by] = [written[0].name, due[0].name].map((name) => names.indexOf(name)), inOrder = rows.filter((row) => changeTime((row[by] ?? "").trim(), dayFirst) >= changeTime((row[then] ?? "").trim(), dayFirst)).length;
  return inOrder >= most ? ids.find((id) => id.unique && !/\.\p{L}/u.test(id.name) && id.filled >= 0.95 * rows.length)?.name ?? null : null;
}
