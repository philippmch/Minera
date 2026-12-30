// Round OW: a shop's sales, a row for each article of each invoice.
//
// "InvoiceNo, StockCode, Description, Quantity, InvoiceDate, UnitPrice, CustomerID, Country": the best known table of a
// web shop's sales, and what most tills and shops give out. No column says what happened, so each article was a step and
// each invoice a case, all of it in the same minute: 3,800 steps, and nothing to tell about any of them. What such a table
// does tell is who buys again, after how long, and who sends something back. A column beside it says so ("Purchase",
// "Return" where the quantity is below zero), and the customer is the case.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { CellRows } from "./csv-cells";
import { looksLikeDate, surelyStep } from "./csv-column-guess";
import { tableJob } from "./table-jobs";
import { fileRewrittenBy } from "./table-work";

/** The column added, and what it says. */
export const SALE_COLUMN = "Purchase or return", DID_COLUMN = "What was done", PURCHASE = "Purchase", RETURN = "Return";

const plain = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z\d]+/g, " ").trim();
const NUMBER = "(?: ?(?:no|nr|num|number|nummer|numero|id|code|key))";
const DOCUMENT = new RegExp(`^(?:invoice|receipt|bill|basket|sale|sales|sales order|order|transaction|till receipt|rechnungs?|beleg|bon|kassenbon|facture|ticket de caisse|factura|fattura|bon de caisse)${NUMBER}?$`);
const CUSTOMER = new RegExp(`^(?:customer|client|buyer|shopper|household|loyalty card|kunden?|cliente)${NUMBER}?$`);
const ARTICLE = /^(?:stock ?code|sku|upc|ean|gtin|barcode|(?:product|item|article|artikel|produkt|material|articulo|produit|produto)(?: ?(?:no|nr|num|number|nummer|id|code|key|name|description))?)$/;
const QUANTITY = /^(?:quantity|qty|units|units sold|quantity sold|sales qty|menge|anzahl|quantite|cantidad|quantita|quantidade)$/;
/** What says that the rows are more than sales: how each went, or where the goods are. */
const TOLD = /(^| )(?:status|state|type|typ|art|kind|event|action|activity|movement|step|stage|phase|reason)( |$)/;
const AMOUNT = /^-?\d+(?:[.,]\d+)?$/;

/** Rows there must be to tell by, and the share of the invoices with several articles. */
const ROWS = 30, SEVERAL = 0.3;

export interface SalesColumns { document: string; customer: string; quantity: string; date: string }

/** The columns of a table of sales, or null for any other table. */
export function salesColumns(names: readonly string[], rows: readonly (readonly string[])[]): SalesColumns | null {
  if (rows.length < ROWS || names.includes(SALE_COLUMN) || names.includes(DID_COLUMN) || names.some((name) => surelyStep(name) || TOLD.test(plain(name)))) return null;
  const find = (pattern: RegExp) => names.findIndex((name) => pattern.test(plain(name)));
  const document = find(DOCUMENT), customer = find(CUSTOMER), article = find(ARTICLE), quantity = find(QUANTITY);
  if (document < 0 || customer < 0 || article < 0 || quantity < 0) return null;
  const cells = (at: number) => rows.map((row) => (row[at] ?? "").trim());
  // One date, the invoice's: an order that is also shipped has steps of its own.
  const dates = names.flatMap((_, at) => { const filled = cells(at).filter(Boolean); return filled.length >= rows.length * 0.5 && filled.every(looksLikeDate) ? [at] : []; });
  if (dates.length !== 1 || !cells(quantity).every((value) => !value || AMOUNT.test(value)) || !cells(customer).some(Boolean)) return null;
  const invoices = new Map<string, { date: string; customer: string; rows: number }>();
  for (const row of rows) {
    const id = (row[document] ?? "").trim(), own = { date: (row[dates[0]] ?? "").trim(), customer: (row[customer] ?? "").trim() }, seen = invoices.get(id);
    if (!seen) { invoices.set(id, { ...own, rows: 1 }); continue; }
    if (seen.customer !== own.customer) return null;
    // Written minute by minute, the lines of a long invoice may go over into the next one.
    if (seen.date !== own.date && seen.date.split(" ")[0] !== own.date.split(" ")[0]) return null;
    seen.rows++;
  }
  const several = [...invoices.values()].filter((invoice) => invoice.rows > 1).length;
  return invoices.size > 1 && several >= invoices.size * SEVERAL ? { document: names[document], customer: names[customer], quantity: names[quantity], date: names[dates[0]] } : null;
}

const AMOUNT_NAME = /(?:^| )(?:quantity|qty|units|items|number of [a-z]+|no of [a-z]+|amount|value|price|total|sales?|revenue|spend|spent|menge|anzahl|betrag|wert|umsatz|summe|montant|importe|monto|valor|importo|bedrag)(?: |$)/;
/** What the day is called for, where that says what a customer did on it ("payment_date", "Visit date"); a purchase for want of it. */
const DONE_THEN: readonly (readonly [RegExp, string])[] = [[/payment|paid|zahlung|paiement|pago|pagamento/, "Payment"], [/visit|besuch|visite|visita/, "Visit"], [/donat|gift|spende|don(?: |$)/, "Donation"], [/book|reserv|buchung/, "Booking"]];

export interface PurchaseColumns { customer: string; amount: string; date: string; done: string }
/**
 * Round LM-C308: customers and the days they bought on ("customer_id, date, number_of_cds, dollar_value"), as the tables are that a shop's
 * customers are studied by. Nothing but numbers beside them, so how many somebody bought was the step: "56% of the cases end with “1”".
 */
export function purchaseColumns(names: readonly string[], rows: readonly (readonly string[])[]): PurchaseColumns | null {
  if (rows.length < ROWS || names.length < 3 || names.includes(SALE_COLUMN) || names.includes(DID_COLUMN) || names.some((name) => surelyStep(name) || TOLD.test(plain(name)))) return null;
  const cells = (at: number) => rows.map((row) => (row[at] ?? "").trim()), customer = names.findIndex((name) => CUSTOMER.test(plain(name)));
  if (customer < 0) return null;
  const who = cells(customer), days = names.flatMap((_, at) => { const filled = cells(at).filter(Boolean); return at !== customer && filled.length >= rows.length * 0.5 && filled.every(looksLikeDate) ? [at] : []; });
  if (days.length !== 1 || new Set(who).size > who.length * COME_BACK) return null;
  let amount = -1;
  for (let at = 0; at < names.length; at++) {
    if (at === customer || at === days[0]) continue;
    const own = cells(at), filled = own.filter(Boolean);
    if (DOCUMENT.test(plain(names[at])) || new Set(filled).size === rows.length && !filled.every((value) => /[.,]\d/.test(value))) continue;
    if (filled.every((value) => AMOUNT.test(value))) { if (amount < 0 && AMOUNT_NAME.test(plain(names[at]))) amount = at; continue; }
    // What the customer is (a country, a segment) stays the same; anything else may be what happened.
    const of = new Map<string, string>();
    if (own.some((value, row) => value && (of.get(who[row]) ?? (of.set(who[row], value), value)) !== value)) return null;
  }
  return amount < 0 ? null : { customer: names[customer], amount: names[amount], date: names[days[0]], done: DONE_THEN.find(([word]) => word.test(plain(names[days[0]])))?.[1] ?? PURCHASE };
}
/** Different customers there may be for each row: some come back within the rows looked at. */
const COME_BACK = 0.95;

const read = new WeakMap<File, string>();
export function keepSalesLines(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const salesLinesText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const salesJob = tableJob("sales lines", ({ delimiter, at, width, done = PURCHASE }: { delimiter: string; at: number; width: number; done?: string }) => (text) => {
  const rows = new CellRows(text, delimiter, at === width - 1 ? [at] : [at, width - 1]);
  while (rows.next()) {
    if (rows.index === 0) rows.insert([done === PURCHASE ? SALE_COLUMN : DID_COLUMN]);
    // A remark or a total between the rows stays as it is.
    else if (rows.single || rows.cell(0) === undefined) rows.keep();
    else rows.insert([rows.cell(0)!.trim().startsWith("-") && done === PURCHASE ? RETURN : done]);
  }
  return rows.written();
});

/** The table with what each row was; null for one that is not of sales. */
export async function fileWithSalesLines(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter);
  const cells = lines.map((line) => csvHeaderNames(line, delimiter)), sales = salesColumns(names, cells);
  if (sales) {
    const written = await fileRewrittenBy(file, salesJob, { delimiter, at: names.indexOf(sales.quantity), width: names.length });
    read.set(written, `No column says what happened, so “${SALE_COLUMN}” is added: “${RETURN}” where “${sales.quantity}” is below zero, else “${PURCHASE}”. A case is what one customer bought over time; choose “${sales.document}” as the case and the article as the activity to see what is bought together instead.`);
    return written;
  }
  const bought = purchaseColumns(names, cells);
  if (!bought) return null;
  const written = await fileRewrittenBy(file, salesJob, { delimiter, at: names.indexOf(bought.amount), width: names.length, done: bought.done });
  read.set(written, `No column says what happened, so “${bought.done === PURCHASE ? SALE_COLUMN : DID_COLUMN}” is added: every row is a “${bought.done}”${bought.done === PURCHASE ? `, or a “${RETURN}” where “${bought.amount}” is below zero` : ""}. A case is what one customer did over time.`);
  return written;
}
