// Round LM-C217: lists whose rows are the cases, with nothing to call them by.
//
// A workshop's list of repairs has the machine, the fault and the days it was reported, begun and done; a list of
// calls or of a hotel's bookings has a dozen columns and one date. No column names the row, so the nearest one that
// comes back was the case: all repairs of "Motor heiß" in one, all calls that took 215 seconds, all guests of week 42.
// Each row is a case of its own here, called by its place in the table.
import { csvHeaderLine, csvHeaderNames, csvRecords } from "./app-logic";
import { caseNamed, looksLikeDate, subjectNamed, surelyStep } from "./csv-column-guess";
import { fileRewrittenInPieces } from "./csv-date-time";
import { changeTime } from "./csv-activity-join";

/** As the case column: none, each row of the table is a case. */
export const EACH_ROW = "\u0000row";

const cellsOf = (rows: readonly (readonly string[])[], at: number) => rows.map((row) => (row[at] ?? "").trim()).filter(Boolean);
const words = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** How long, how much or which week: a number under such a name comes back by chance. */
const MEASURE = /(^|[^a-z])(?:amount|price|cost|total|sum|quantity|qty|weight|score|rating|duration|age|percent|rate|nights|hours?|minutes?|seconds?|hrs?|mins?|secs?|betrag|preis|kosten|summe|menge|gewicht|dauer|alter|stunden|minuten|sekunden|eur|usd|gbp|chf)([^a-z]|$)|(^|[^a-z])(?:year|month|week|day|jahr|monat|woche|tag)(?:[ _-]*(?:number|no|nr|num|of[ _-].*))?$/;

/** Also a column whose amounts were read as numbers, their currency in its name: "Bill (£)", "Value (EUR)". */
const IN_MONEY = /\((?:\p{Sc}|[A-Z]{3}|US\$)\)\s*$/u;
const MONEY = /^(?=.*\p{Sc})(?=.*\d)[\p{Sc}\s\d.,'-]+$/u;
/** Whether a column guessed as the case only measures something, so that its values come back by chance. */
export function measuresOnly(names: readonly string[], rows: readonly (readonly string[])[], column: string | undefined): boolean {
  const at = column === undefined ? -1 : names.indexOf(column);
  if (at < 0) return false;
  const values = cellsOf(rows, at), most = (test: (value: string) => boolean) => values.length > 0 && values.filter(test).length >= values.length * 0.9;
  // Round LM-C219: an amount of money is one under any name ("Bill": "£47.20", "1.250,00 €").
  if (most((value) => MONEY.test(value))) return true;
  if (IN_MONEY.test(names[at]) && most((value) => /^-?\d+(?:[.,]\d+)?$/.test(value))) return true;
  return !subjectNamed(names[at]) && MEASURE.test(words(names[at]).trim()) && most((value) => /^-?\d+(?:[.,]\d+)?$/.test(value));
}

/** Dates a row has at least where no column names its case, and how much of the table two of them stand on. */
const DATES = 3, MOSTLY = 0.75;
/** Round LM-C218: how a row's way went or how far it is ("Status", "Decision", "Legal review outcome"), beside the dates of that way. */
const SAYS_HOW = /(^|[^a-z])(?:status|state|stage|phase|decision|result|outcome|verdict|approval|zustand|ergebnis|entscheidung|statut|resultat|estado|resultado|situacao|esito|stato|uitkomst|besluit)\??$/;

const AT_ONCE = 0.2, LONG_AFTER = 2, KINDS = 30;
/**
 * Round LM-C218: whether what stands in a column comes back on rows that have nothing to do with each other: the ticket "A012"
 * that a bank's branch hands out every morning, a pump's serial number on each of its claims. All of a row is over long before
 * the next one of that number begins, and no other column goes from one kind to the next along them, as an order's work centres do.
 */
export function numberComesAgain(rows: readonly (readonly string[])[], column: number, dates: readonly number[], dayFirst: boolean): boolean {
  const of = new Map<string, { from: number; to: number; row: readonly string[] }[]>();
  for (const row of rows) {
    const value = (row[column] ?? "").trim(), times = value ? dates.map((index) => changeTime((row[index] ?? "").trim(), dayFirst)).filter(Number.isFinite) : [];
    if (!times.length) continue;
    const list = of.get(value), entry = { from: Math.min(...times), to: Math.max(...times), row };
    if (list) list.push(entry); else of.set(value, [entry]);
  }
  const pairs: { gap: number; took: number; before: readonly string[]; after: readonly string[] }[] = [];
  let together = 0;
  for (const list of of.values()) {
    list.sort((a, b) => a.from - b.from);
    for (let at = 1; at < list.length; at++) {
      const before = list[at - 1], after = list[at];
      if (after.from <= before.to) together++; else pairs.push({ gap: after.from - before.to, took: before.to - before.from, before: before.row, after: after.row });
    }
  }
  if (pairs.length < 3 || together > (together + pairs.length) * AT_ONCE) return false;
  const middle = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];
  if (middle(pairs.map(({ gap }) => gap)) < LONG_AFTER * middle(pairs.map(({ took }) => took))) return false;
  // Two rows taken by chance differ about as often as these do, unless a column says which step each is.
  return !(rows[0] ?? []).some((_, index) => {
    if (index === column || dates.includes(index)) return false;
    const counts = new Map<string, number>(), values = cellsOf(rows, index);
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    if (counts.size < 2 || counts.size > KINDS || values.length < rows.length * 0.9) return false;
    const byChance = 1 - [...counts.values()].reduce((sum, count) => sum + (count / values.length) ** 2, 0);
    const differ = pairs.filter(({ before, after }) => (before[index] ?? "").trim() !== (after[index] ?? "").trim()).length / pairs.length;
    return pairs.length >= 10 && differ >= 0.95 && differ > byChance + (1 - byChance) * 0.75;
  });
}

/** Round LM-C218: when an answer to an online form came in, as Google's, Microsoft's and others' lists of them head it. */
const ANSWERED = /^(?:timestamp|time ?stamp|zeitstempel|horodateur|marca temporal|carimbo de data\/hora|informazioni cronologiche|tijdstempel|tidsstampel|tidsstempel|submission (?:date|time)|submitted(?: at| on| date)?|date submitted|response date|(?:start|completion) time)$/;
const FILLED_IN = /^(?:(?:your |full |ihr )?name|e-?mail(?: address)?|username|nutzername|adresse e-?mail|nom d.utilisateur|direccion de correo electronico|nombre de usuario|endereco de e-?mail|indirizzo email|e-?mailadres|e-?mail-?adresse)$/;
export const formAnswers = (names: readonly string[], rows: readonly (readonly string[])[]): boolean => {
  const at = names.findIndex((name) => name.trim()), first = at < 0 ? "" : words(names[at]).trim();
  if (!ANSWERED.test(first)) return false;
  // Every answer has its moment, and its questions beside it: some column has a text or an address in words.
  const said = cellsOf(rows, at);
  return said.length >= rows.length * 0.95 && new Set(said).size >= said.length * 0.95 && said.every((value) => /\d:\d\d/.test(value)) && names.some((name) => /\?$/.test(name.trim()) || FILLED_IN.test(words(name).trim()));
};

/** Who filled in each answer of a form: they did its first step alone, and not what was decided afterwards. */
export const filledInBy = (names: readonly string[], rows: readonly (readonly string[])[]): string | undefined =>
  formAnswers(names, rows) ? ["name", ""].flatMap((most) => names.filter((name) => FILLED_IN.test(words(name).trim()) && words(name).includes(most))).find((name) => new Set(cellsOf(rows, names.indexOf(name))).size > 1) : undefined;

/**
 * Whether each row goes its own way through three dates or more, in the order of the columns, where no column says a step and
 * none is a case's, by its name or by codes that come again ("PO-1001").
 */
export function rowsWithDates(names: readonly string[], rows: readonly (readonly string[])[], steps: readonly string[], dayFirst: boolean): boolean {
  const at = steps.map((name) => names.indexOf(name)).filter((index) => cellsOf(rows, index).length >= rows.length * 0.2);
  // Round LM-C218: the answers to a form are a case each with one date more ("Timestamp", "Approved on").
  const form = formAnswers(names, rows);
  if (rows.length < 5 || at.length < (form ? 2 : DATES) || at.filter((index) => cellsOf(rows, index).length >= rows.length * MOSTLY).length < (form ? 1 : 2)) return false;
  const others = names.map((_, index) => index).filter((index) => !steps.includes(names[index]));
  if (others.some((index) => {
    const values = cellsOf(rows, index), different = new Set(values).size;
    if (values.length < rows.length * 0.5) return false;
    if (different > 1 && surelyStep(names[index]) && !looksLikeDate(values[0]) && !SAYS_HOW.test(words(names[index]).trim())) return true;
    return (caseNamed(names[index]) && !looksLikeDate(values[0]) ||
      different >= rows.length * 0.2 && different < values.length && values.filter((value) => /^(?=.*[a-z])(?=.*\d)[\w./-]+$/i.test(value)).length >= values.length * 0.9) && !numberComesAgain(rows, index, at, dayFirst);
  })) return false;
  let next = 0, forth = 0;
  for (const row of rows) {
    const times = at.map((index) => changeTime((row[index] ?? "").trim(), dayFirst)).filter((time) => !Number.isNaN(time));
    for (let place = 1; place < times.length; place++) { next++; if (times[place] >= times[place - 1]) forth++; }
  }
  return next >= rows.length && forth >= next * 0.9;
}

/** The column a table gets for the number of each row. */
export function rowColumnName(names: readonly string[]): string {
  const taken = new Set(names.map((name) => name.trim().toLowerCase()));
  for (const name of ["Row", "Row number", "Table row"]) if (!taken.has(name.toLowerCase())) return name;
  let next = 2;
  while (taken.has(`row ${next}`)) next++;
  return `Row ${next}`;
}

/** The table with a column more: "Row 1", "Row 2" and so on from the first row below the header. */
export async function fileWithRowNumbers(file: File, delimiter: string): Promise<{ file: File; column: string }> {
  const names = csvHeaderNames(csvHeaderLine(await file.slice(0, 1 << 16).text()) ?? "", delimiter), column = rowColumnName(names);
  let row = 0;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, at) => {
    const cells = csvHeaderNames(record, delimiter);
    if (at && cells.every((cell) => cell.trim() === "")) return record;
    // A row cut short keeps the new column in its place.
    return `${record}${delimiter.repeat(Math.max(1, at ? names.length - cells.length + 1 : 1))}${at ? `Row ${++row}` : column}`;
  }).join("\n") + "\n");
  return { file: written, column };
}
