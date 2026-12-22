// Round LM-C64: amounts written for people read as numbers.
//
// Exports made to be read write an amount with its currency, its thousands
// apart and its minus where the accountant wants it: "$1,234.50",
// "(1,234.50)", "1.234,50-" (SAP), "1 234,50 €", "CHF 1'234.50", "11,000
// KG", "15 %". Such a column opened as text: no number to filter by, one
// row per amount in Cases by attribute, nothing for clustering. A column
// whose every cell is such a number in one unit is written here as plain
// numbers, its unit kept in its name ("Amount ($)", "Weight (kg)"). A
// column of several currencies or units, or with any other text, stays as
// it is.

import { CSV_ROLE_NAMES, csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader, suggestCsvColumns } from "./app-logic";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";

const SIGN = "[-+\\u2212]";
const CURRENCY = "(?:US|A|AU|C|CA|HK|NZ|S|R|MX)?\\$|[€£¥₹₩₽₺₪฿₴₫₦]|(?:USD|EUR|GBP|CHF|JPY|CNY|RMB|INR|AUD|CAD|NZD|SEK|NOK|DKK|PLN|CZK|HUF|RON|BGN|TRY|RUB|UAH|ILS|ZAR|BRL|MXN|ARS|CLP|COP|SGD|HKD|KRW|TWD|THB|MYR|IDR|PHP|VND|AED|SAR|QAR|EGP|NGN|KES)|kr\\.?|zł|Kč|Ft|Fr\\.|Rs\\.?";
// A single capital ("42 L", "10 M") is a size as often as a unit.
const UNIT = "%|kg|KG|Kg|g|mg|MG|t|to|TO|lbs?|LBS?|oz|OZ|km|KM|cm|CM|mm|MM|m|m²|m2|M2|m³|m3|M3|mi|ft|l|ml|ML|cl|hl|gal|kWh|KWH|MWh|kW|pcs?|PCS?|pieces|ea|EA|stk\\.?|Stk\\.?|STK|Stück|ST|units?";
const AMOUNT = new RegExp(`^(${SIGN})?\\s*(${CURRENCY})?\\s*(${SIGN})?\\s*(\\d[\\d.,' ]*\\d|\\d|[.,]\\d+)\\s*(${SIGN})?\\s*(${CURRENCY}|${UNIT})?\\s*(${SIGN})?$`);
/** Excel's accounting zero: "$ -", "- €". */
const NOTHING = new RegExp(`^(?:(?:${CURRENCY})\\s*-+(?:\\s*\\?+)?|-+\\s*(?:${CURRENCY}))$`);
const BLANK = /^(?:-+|\u2013|\u2014|n\/a)?$/i;
const PLAIN = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

interface Parts { negative: boolean; digits: string; unit: string; /** Written with more than digits, a point and a leading sign. */ dressed: boolean }

function amountParts(text: string): Parts | "zero" | null {
  let value = text.replace(/[\u00a0\u202f\u2009]/g, " ").replace(/\u2019/g, "'").trim();
  if (NOTHING.test(value)) return "zero";
  const bracket = /^\((.*)\)$/.exec(value);
  // "$(1,234.50)" beside "($1,234.50)".
  const inner = bracket ? null : new RegExp(`^(${CURRENCY})\\s*\\((.*)\\)$`).exec(value);
  if (bracket) value = bracket[1].trim(); else if (inner) value = `${inner[1]}${inner[2].trim()}`;
  const match = AMOUNT.exec(value);
  if (!match) return null;
  const [, first, before, second, digits, third, after, fourth] = match;
  const signs = [first, second, third, fourth].filter(Boolean);
  if (signs.length > 1 || before && after || (bracket || inner) && signs.length) return null;
  const unit = before ?? after ?? "";
  return { negative: !!bracket || !!inner || signs.some((sign) => sign !== "+"), digits, unit, dressed: !!bracket || !!inner || !!unit || !!third || !!fourth };
}

/** What a number's marks say: the comma or the point is its decimal mark, or neither is told ("1,234"). */
function markOf(digits: string): "comma" | "point" | "either" | "none" {
  const comma = digits.lastIndexOf(","), point = digits.lastIndexOf(".");
  if (comma < 0 && point < 0) return "none";
  if (comma >= 0 && point >= 0) return comma > point ? "comma" : "point";
  const mark = comma >= 0 ? "," : ".", at = Math.max(comma, point), own = mark === "," ? "comma" as const : "point" as const, other = mark === "," ? "point" as const : "comma" as const;
  if (digits.indexOf(mark) !== at) return other;
  const lead = digits.slice(0, at), tail = digits.length - at - 1;
  return tail !== 3 || !/^[1-9]\d{0,2}$/.test(lead) ? own : "either";
}

/** The digits as a plain number under the decimal mark; null where the thousands do not stand in threes (or India's lakhs). */
function plainDigits(digits: string, decimal: "comma" | "point"): string | null {
  const mark = decimal === "comma" ? "," : ".", at = digits.lastIndexOf(mark);
  if (at !== digits.indexOf(mark)) return null;
  const whole = at < 0 ? digits : digits.slice(0, at), fraction = at < 0 ? "" : digits.slice(at + 1);
  if (!/^\d*$/.test(fraction)) return null;
  const separators = new Set(whole.replace(/\d/g, ""));
  if (separators.size > 1) return null;
  if (separators.size === 1 && !/^\d{1,3}(?:\D\d{3})+$/.test(whole) && !/^\d{1,2}(?:,\d{2})*,\d{3}$/.test(whole)) return null;
  return `${whole.replace(/\D/g, "") || "0"}${fraction ? `.${fraction}` : ""}`;
}

interface ColumnMarks { filled: number; bad: boolean; comma: number; point: number; either: number; dressed: number; grouped: number; units: Set<string>; bare: number; long: number; /** "1,234", but not "40.857". */ threes: number }
const newMarks = (): ColumnMarks => ({ filled: 0, bad: false, comma: 0, point: 0, either: 0, dressed: 0, grouped: 0, units: new Set(), bare: 0, long: 0, threes: 0 });

function see(marks: ColumnMarks, cell: string): void {
  if (marks.bad) return;
  const value = cell.trim();
  if (BLANK.test(value)) return;
  marks.filled++;
  // Most cells of most columns: plain digits.
  const parts = PLAIN.test(value) ? { negative: false, digits: value.replace(/^[+-]/, ""), unit: "", dressed: false } : amountParts(value);
  if (parts === null) { marks.bad = true; return; }
  if (parts === "zero") { marks.dressed++; return; }
  if (parts.dressed) marks.dressed++;
  if (parts.unit) marks.units.add(parts.unit); else if (Number(value) !== 0) marks.bare++;
  const mark = markOf(parts.digits);
  // "03.03.2025", "10.0.0.1": marks that part neither thousands nor a fraction.
  if (mark !== "none" && plainDigits(parts.digits, mark === "either" ? "point" : mark) === null) { marks.bad = true; return; }
  if (mark === "comma") marks.comma++; else if (mark === "point") marks.point++; else if (mark === "either") { marks.either++; if (parts.digits.includes(",")) marks.threes++; }
  if (/['.,].*[.,]|'/.test(parts.digits)) marks.grouped++;
  if (mark === "none" && parts.digits.length > 3) marks.long++;
}

/** The amounts of a file: the columns written as plain numbers, how each is read, and the names they get. */
export interface AmountColumn { name: string; index: number; unit: string; decimal: "comma" | "point"; newName: string; /** A cell as the file wrote it. */ example: string }

const isCurrency = (unit: string) => new RegExp(`^(?:${CURRENCY})$`).test(unit);
const SAME_UNIT: Readonly<Record<string, string>> = { "$": "usd", "€": "eur", "£": "gbp", "¥": "jpy", "₹": "inr", "%": "percent|pct|prozent" };

/** "Amount" in "$" is "Amount ($)"; a name that says its unit stays. */
function nameWithUnit(name: string, unit: string, taken: readonly string[]): string {
  if (!unit) return name;
  const lower = name.toLowerCase(), own = unit.toLowerCase();
  const said = /^[a-z]/.test(own) ? new RegExp(`(^|[^a-z])${own.replace(/\./g, "\\.")}([^a-z]|$)`).test(lower) : lower.includes(own) || (SAME_UNIT[unit] ? new RegExp(`(^|[^a-z])(${SAME_UNIT[unit]})([^a-z]|$)`).test(lower) : false);
  const named = `${name.trim()} (${unit})`;
  return said || taken.includes(named) ? name : named;
}

function decided(names: readonly string[], marks: ReadonlyMap<number, ColumnMarks>, delimiter: string, examples: ReadonlyMap<number, string>): AmountColumn[] {
  // The file's own way to write a decimal, for a column that does not tell ("11,000 KG" beside "1.234,50").
  let comma = 0, point = 0;
  for (const item of marks.values()) if (!item.bad && !(item.comma && item.point)) { comma += Number(item.comma > 0); point += Number(item.point > 0); }
  const usual = comma !== point ? comma > point ? "comma" as const : "point" as const : delimiter === ";" ? "comma" as const : "point" as const;
  const found: AmountColumn[] = [];
  for (const [index, item] of marks) {
    if (item.bad || !item.filled || item.comma && item.point || item.units.size > 1) continue;
    const unit = [...item.units][0] ?? "";
    // A currency may stand on some cells only; "5" beside "5 kg" may be anything.
    if (unit && item.bare && !isCurrency(unit)) continue;
    const decimal = item.comma ? "comma" as const : item.point ? "point" as const : usual;
    // "1,234" and "999" of a file with decimal points; thousands written both with and without a comma are something else.
    // Round LM-C91: "40.857" has no thousands: the note named a column of latitudes, though nothing was changed in it.
    const thousands = decimal === "point" && delimiter === "," && item.threes > 0 && !item.long;
    // Plain numbers, and decimal commas in a file not separated by commas, are read by the importer itself.
    const importer = delimiter !== "," && decimal === "comma";
    if (!item.dressed && !(item.grouped && !importer) && !thousands) continue;
    found.push({ name: names[index], index, unit, decimal, newName: nameWithUnit(names[index], unit, names), example: examples.get(index) ?? "" });
  }
  return found;
}

/** The columns of the sampled rows that may be such amounts (all of the file's rows decide, see fileWithPlainAmounts). */
export function amountColumns(names: readonly string[], rows: readonly string[][], delimiter: string, only?: ReadonlySet<number>): AmountColumn[] {
  const { marks, examples } = seenMarks(names, only);
  for (const row of rows) for (const [index, item] of marks) { see(item, row[index] ?? ""); keepExample(examples, index, row[index] ?? ""); }
  return decided(names, marks, delimiter, examples);
}

function seenMarks(names: readonly string[], only?: ReadonlySet<number>) {
  const roles = new Set<string>([...Object.values(suggestCsvColumns(names)).filter((name): name is string => typeof name === "string"), ...CSV_ROLE_NAMES.flatMap((role) => role.native)]);
  const marks = new Map<number, ColumnMarks>();
  names.forEach((name, index) => { if (!roles.has(name) && names.indexOf(name) === index && (!only || only.has(index))) marks.set(index, newMarks()); });
  return { marks, examples: new Map<number, string>() };
}
function keepExample(examples: Map<number, string>, index: number, cell: string) {
  const value = cell.trim();
  if (!BLANK.test(value) && !PLAIN.test(value) && !examples.has(index)) examples.set(index, value);
}

const cell = (value: string, delimiter: string) => value.includes(delimiter) || /["\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;

/** A cell as a plain number ("($18,902.77)" is "-18902.77"), empty for a dash; as written where it does not read. */
export function plainAmount(text: string, decimal: "comma" | "point"): string {
  const value = text.trim();
  if (BLANK.test(value)) return "";
  const parts = amountParts(value);
  if (parts === "zero") return "0";
  const digits = parts && plainDigits(parts.digits, decimal);
  if (!parts || digits === null) return text;
  return parts.negative && /[1-9]/.test(digits) ? `-${digits}` : digits;
}

export function withPlainAmounts(text: string, delimiter: string, columns: readonly AmountColumn[]): string {
  return csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, at) => {
    const values = csvHeaderNames(record, delimiter);
    if (at > 0 && values.length === 1) return record;
    for (const column of columns) if (column.index < values.length) values[column.index] = at === 0 ? column.newName : plainAmount(values[column.index], column.decimal);
    return values.map((value) => cell(value, delimiter)).join(delimiter);
  }).join("\n") + "\n";
}

const amountsOf = new WeakMap<File, AmountColumn[]>();
/** The columns of an opened file that were written as plain numbers. */
export const readAmounts = (file: File | null | undefined): AmountColumn[] => (file && amountsOf.get(file)) ?? [];
export function keepReadAmounts(from: File, to: File): void { const columns = amountsOf.get(from); if (columns) amountsOf.set(to, columns); }

/** The file with its amounts written as plain numbers, or null for one with none. */
export async function fileWithPlainAmounts(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const rowsText = csvDataRows(sample, truncated, 400);
  const delimiter = delimiterForHeader(file.name, header, rowsText.slice(0, 200)) ?? ",";
  const names = csvHeaderNames(header, delimiter);
  const rows = rowsText.map((row) => csvHeaderNames(row, delimiter));
  if (!amountColumns(names, rows, delimiter).length) return null;
  // Every row decides, not the first ones: one "n. a. (see mail)" makes the column text. All columns are seen, for the
  // file's way to write decimals.
  const { marks, examples } = seenMarks(names);
  await forEachPieceOf(file, (text) => {
    const records = csvRecords(text, false, Number.POSITIVE_INFINITY);
    const open = [...marks].filter(([, item]) => !item.bad);
    for (let at = 1; at < records.length; at++) {
      const values = csvHeaderNames(records[at], delimiter);
      if (values.length === 1 && names.length > 1) continue;
      for (const [index, item] of open) { see(item, values[index] ?? ""); keepExample(examples, index, values[index] ?? ""); }
    }
  });
  const columns = decided(names, marks, delimiter, examples);
  if (!columns.length) return null;
  const written = await fileRewrittenInPieces(file, (text) => withPlainAmounts(text, delimiter, columns));
  amountsOf.set(written, columns);
  return written;
}

/** "“Amount ($)” (“($18,902.77)”) and “Weight (kg)” (“11 kg”) are read as numbers." */
export function amountsText(columns: readonly AmountColumn[]): string {
  const listed = columns.slice(0, 6).map((column) => `“${column.newName}” (written “${column.example}”)`);
  const more = columns.length - listed.length;
  if (more > 0) listed.push(`${more} more`);
  return `${listed.length < 2 ? listed.join("") : `${listed.slice(0, -1).join(", ")} and ${listed[listed.length - 1]}`} ${columns.length === 1 ? "is" : "are"} read as ${columns.length === 1 ? "a number" : "numbers"}, so ${columns.length === 1 ? "it" : "they"} can be filtered by size and compared.`;
}
