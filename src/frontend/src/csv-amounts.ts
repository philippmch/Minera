// Round LM-C64: amounts written for people read as numbers.
//
// Exports made to be read write an amount with its currency, its thousands
// apart and its minus where the accountant wants it: "$1,234.50",
// "(1,234.50)", "1.234,50-" (SAP), "1 234,50 €", "CHF 1'234.50", "11,000
// KG", "15 %". Such a column opened as text: no number to filter by, one
// row per amount in Cases by attribute, nothing for clustering. A column
// whose every cell is such a number in one unit is written here as plain
// numbers, its unit kept in its name ("Amount ($)", "Weight (kg)"). A
// column of several units, or with any other text, stays as it is; one of
// several currencies keeps them in a column beside it (Round LM-C283).

import { CSV_ROLE_NAMES, csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader, suggestCsvColumns } from "./app-logic";
import { amountKind } from "./case-amounts";
import { CellRows, csvCell as cell, eachOnce } from "./csv-cells";
import { tableJob } from "./table-jobs";
import { eachPieceBy, fileRewrittenBy } from "./table-work";

const SIGN = "[-+\\u2212]";
// Round LM-C304: "35,000원", "1,200円", "3 500 руб.": the currency's own word behind the number, as shops and service desks there write it.
const CURRENCY = "(?:US|A|AU|C|CA|HK|NZ|S|R|MX)?\\$|[€£¥₹₩₽₺₪฿₴₫₦]|(?:USD|EUR|GBP|CHF|JPY|CNY|RMB|INR|AUD|CAD|NZD|SEK|NOK|DKK|PLN|CZK|HUF|RON|BGN|TRY|RUB|UAH|ILS|ZAR|BRL|MXN|ARS|CLP|COP|SGD|HKD|KRW|TWD|THB|MYR|IDR|PHP|VND|AED|SAR|QAR|EGP|NGN|KES)|kr\\.?|zł|Kč|Ft|Fr\\.|Rs\\.?|원|円|元|руб\\.?|грн\\.?|лв\\.?";
// A single capital ("42 L", "10 M") is a size as often as a unit.
const UNIT = "%|kg|KG|Kg|g|mg|MG|t|to|TO|lbs?|LBS?|oz|OZ|km|KM|cm|CM|mm|MM|m|m²|m2|M2|m³|m3|M3|mi|ft|l|ml|ML|cl|hl|gal|kWh|KWH|MWh|kW|pcs?|PCS?|pieces|ea|EA|stk\\.?|Stk\\.?|STK|Stück|ST|units?";
const AMOUNT = new RegExp(`^(${SIGN})?\\s*(${CURRENCY})?\\s*(${SIGN})?\\s*(\\d[\\d.,' ]*\\d|\\d|[.,]\\d+)\\s*(${SIGN})?\\s*(${CURRENCY}|${UNIT})?\\s*(${SIGN})?$`);
// Round LM-C96: "1.2k", "$2.5M", "1,2 Mio. €", "350 TEUR", "₹ 4.5 Cr": budgets, deals and fundings are written short.
const SCALES: readonly (readonly [words: string, power: number])[] = [
  ["k|K|[Tt]sd\\.?|TSD|tys\\.?|тыс\\.?|[Tt]housand|T(?=\\s?(?:EUR|€|CHF|USD|\\$))|t(?=kr)", 3],
  ["m|M|MM|[Mm]io\\.?|MIO|[Mm]ln\\.?|[Mm]n|млн\\.?|[Mm]illions?|Millionen", 6],
  ["b|B|bn|Bn|BN|[Mm]rd\\.?|MRD|[Mm]ld\\.?|Md|млрд\\.?|[Bb]illions?|Milliarden?", 9],
  ["L|[Ll]akhs?|[Ll]acs?", 5], ["[Cc]r\\.?|[Cc]rores?", 7], ["万|萬", 4], ["亿|億", 8],
];
/** Short for a size, a battery or a credit as often as for an amount: read so only beside a currency, an amount's name or other such words. */
const LOOSE = /^(?:[kKmMbBL]|MM|[Cc]r\.?)$/;
const SCALE = SCALES.map(([words]) => words).join("|");
const SCALED = new RegExp(`^(${SIGN})?\\s*(${CURRENCY})?\\s*(${SIGN})?\\s*(\\d[\\d.,' ]*\\d|\\d|[.,]\\d+)\\s*(${SCALE})\\s*(${CURRENCY})?\\s*(${SIGN})?$`);
/** "TEUR 350", "k€ 12". */
const SCALE_FIRST = /^(T|k|K|M|Tsd\.?|Mio\.?|Mrd\.?)\s?(EUR|€|CHF|USD)\s*(\d[\d.,' ]*\d|\d)$/;
const POWERS = SCALES.map(([words, power]) => [new RegExp(`^(?:${words.replace(/\(\?=.*?\)\)/g, "").replace(/\(\?=kr\)/, "")})$`), power] as const);
/** Excel's accounting zero: "$ -", "- €". */
const NOTHING = new RegExp(`^(?:(?:${CURRENCY})\\s*-+(?:\\s*\\?+)?|-+\\s*(?:${CURRENCY}))$`);
const BLANK = /^(?:-+|\u2013|\u2014|n\/a)?$/i;
const PLAIN = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

interface Parts { negative: boolean; digits: string; unit: string; /** Written with more than digits, a point and a leading sign. */ dressed: boolean; /** Thousands, millions: the power of ten it is written in, and the word that says so. */ power?: number; word?: string }

/** The text without odd spaces and brackets: what is left, and whether brackets made it negative. */
const spaced = (text: string) => text.replace(/[\u00a0\u202f\u2009]/g, " ").replace(/\u2019/g, "'").trim();

/** An amount written in thousands or millions; null for any other. */
function scaledParts(text: string): Parts | null {
  let value = spaced(text);
  const bracket = /^\((.*)\)$/.exec(value);
  if (bracket) value = bracket[1].trim();
  const ahead = SCALE_FIRST.exec(value), match = ahead ? [value, undefined, ahead[2], undefined, ahead[3], ahead[1], undefined, undefined] : SCALED.exec(value);
  if (!match) return null;
  const [, first, before, second, digits, word, after, last] = match as (string | undefined)[];
  const signs = [first, second, last].filter(Boolean), power = POWERS.find(([words]) => words.test(word!))?.[1];
  if (signs.length > 1 || before && after || bracket && signs.length || !power) return null;
  // "1,204.00 Cr" is a credit, not a thousand crores.
  if (/^cr/i.test(word!) && digits!.replace(/[.,]\d{1,2}$/, "").replace(/\D/g, "").length > 3) return null;
  return { negative: !!bracket || signs.some((sign) => sign !== "+"), digits: digits!, unit: before ?? after ?? "", dressed: true, power, word: word! };
}

const CURRENCY_BRACKET = new RegExp(`^(${CURRENCY})\\s*\\((.*)\\)$`);
function amountParts(text: string): Parts | "zero" | null {
  let value = spaced(text);
  if (NOTHING.test(value)) return "zero";
  const bracket = /^\((.*)\)$/.exec(value);
  // "$(1,234.50)" beside "($1,234.50)".
  const inner = bracket ? null : CURRENCY_BRACKET.exec(value);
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

/**
 * Round LM-C97: which side an amount is on, written with it: "1,204.00 Dr" and "50.00 Cr" (bank statements and ledgers of
 * India), "54.20CR" beside bare debits (American ones), "1.204,00 S" and "50,00 H" (German ones).
 */
const SIDES: Readonly<Record<string, { family: "dr" | "dc" | "sh"; second: boolean; other: string }>> = {
  dr: { family: "dr", second: false, other: "Cr" }, db: { family: "dr", second: false, other: "Cr" }, cr: { family: "dr", second: true, other: "Dr" },
  debit: { family: "dr", second: false, other: "Credit" }, credit: { family: "dr", second: true, other: "Debit" },
  d: { family: "dc", second: false, other: "C" }, c: { family: "dc", second: true, other: "D" },
  s: { family: "sh", second: false, other: "H" }, h: { family: "sh", second: true, other: "S" }, soll: { family: "sh", second: false, other: "Haben" }, haben: { family: "sh", second: true, other: "Soll" },
};
const SIDE_BEHIND = /^(.*\d.*?)\s*(?:\(\s*)?(dr|db|cr|debit|credit|soll|haben|[dcsh])\.?\s*\)?$/i, SIDE_AHEAD = /^\(?(dr|db|cr|debit|credit|soll|haben)\b\.?\)?:?\s*(.*\d.*)$/i;

/** The amount without its side's word, and the word; null for a cell without one. */
function sideOf(value: string): { rest: string; word: string } | null {
  const text = spaced(value), behind = SIDE_BEHIND.exec(text);
  if (behind && !/^[dcsh]$/.test(behind[2])) return { rest: behind[1].trim(), word: behind[2] };
  const ahead = SIDE_AHEAD.exec(text);
  return ahead && { rest: ahead[2].trim(), word: ahead[1] };
}

/** A column read as amounts with their sides: its marks without the words, how many are on each side, and how the words are written. */
interface SideMarks { family: string | null; first: number; second: number; /** A credit too large to be so many crores. */ large: boolean; words: [string, string]; /** Cells without a word, and those of them that are zero. */ bare: number; nothing: number; inner: ColumnMarks }

function seeSide(sides: SideMarks, value: string): void {
  if (sides.inner.bad) return;
  const own = sideOf(value);
  if (own) {
    const { family, second, other } = SIDES[own.word.toLowerCase()];
    if (sides.family !== null && sides.family !== family) { sides.inner.bad = true; return; }
    if (sides.family === null) { sides.family = family; const all = own.word.toUpperCase() === own.word ? other.toUpperCase() : other; sides.words = second ? [all, own.word] : [own.word, all]; }
    sides.words[Number(second)] = own.word;
    if (second) sides.second++; else sides.first++;
    if (own.rest.replace(/[.,]\d{1,2}$/, "").replace(/\D/g, "").length > 3) sides.large = true;
  } else { sides.bare++; if (!/[1-9]/.test(value)) sides.nothing++; }
  see(sides.inner, own ? own.rest : value);
}

/** Whether a column's words are sides: both of them, or one that can be nothing else ("4.5 Cr" is 45 million, "1,204.00 Cr" is not). */
function hasSides(name: string, { family, first, second, large, bare, nothing, inner }: SideMarks): boolean {
  // "12C" and "14D" are seats as well.
  if (family !== "dr" && amountKind(name) !== 2 && !BALANCE.test(name)) return false;
  if (inner.bad || inner.comma && inner.point || inner.powers.size || inner.units.size > 1) return false;
  return first > 0 && second > 0 ? bare === nothing : family === "dr" && (first > 0 || second > 0 && large);
}
/** A balance stands on one side or the other of nothing; an amount booked is so much, on a side. */
const BALANCE = /balance|saldo|kontostand|\bstand\b|solde/i;

/** Round LM-C374: "CR-27094", "CAD-17": numbers of change requests and tickets, whatever else their letters are short for. */
const NUMBERED = /^[A-Za-z]{1,9}[-_#/]\d+$/;

interface ColumnMarks { sides?: SideMarks; /** Cells written as such a number, and all others. */ numbered: number; otherwise: number;  filled: number; bad: boolean; comma: number; point: number; either: number; dressed: number; grouped: number; units: Set<string>; bare: number; long: number; /** "1,234", but not "40.857". */ threes: number; /** "16.100", the first of them, and the numbers below a thousand without a mark. */ dotted: number; dot: string; short: number; /** The powers of ten written as words, whether one of them can be nothing else, and a part of one ("1.2k"). */ powers: Set<number>; plainly: boolean; part: boolean }
const newMarks = (): ColumnMarks => ({ numbered: 0, otherwise: 0, filled: 0, bad: false, comma: 0, point: 0, either: 0, dressed: 0, grouped: 0, units: new Set(), bare: 0, long: 0, threes: 0, dotted: 0, dot: "", short: 0, powers: new Set(), plainly: false, part: false });

/** What a cell says of its column's amounts: null for no amount, "zero" for an accountant's nothing. */
interface Reading { parts: Parts; mark: ReturnType<typeof markOf>; zero: boolean; grouped: boolean; /** Marks that part neither thousands nor a fraction: "03.03.2025", "10.0.0.1". */ bad: boolean }
function readingOf(value: string): Reading | "zero" | null {
  // Most cells of most columns: plain digits.
  const parts: Parts | "zero" | null = PLAIN.test(value) ? { negative: false, digits: value.replace(/^[+-]/, ""), unit: "", dressed: false } : amountParts(value) ?? scaledParts(value);
  if (parts === null || parts === "zero") return parts;
  const mark = markOf(parts.digits);
  return { parts, mark, zero: Number(value) === 0, grouped: /['.,].*[.,]|'/.test(parts.digits), bad: mark !== "none" && plainDigits(parts.digits, mark === "either" ? "point" : mark) === null };
}
/** Round ND: a case's amount stands on each of its rows, so the text before is often the same one. */
let readings = eachOnce(readingOf);

function see(marks: ColumnMarks, cell: string): void {
  if (marks.bad && !marks.sides) return;
  const value = cell.trim();
  if (BLANK.test(value)) return;
  if (NUMBERED.test(value)) marks.numbered++; else marks.otherwise++;
  if (marks.sides) seeSide(marks.sides, value);
  if (marks.bad) return;
  marks.filled++;
  const seen = readings(value);
  if (seen === null) { marks.bad = true; return; }
  if (seen === "zero") { marks.dressed++; return; }
  const { parts, mark, zero, grouped } = seen;
  if (parts.dressed) marks.dressed++;
  if (parts.power) { marks.powers.add(parts.power); if (!LOOSE.test(parts.word!)) marks.plainly = true; if (/[.,]/.test(parts.digits)) marks.part = true; }
  if (parts.unit) marks.units.add(parts.unit); else if (!parts.power && !zero) marks.bare++;
  if (seen.bad) { marks.bad = true; return; }
  if (mark === "comma") marks.comma++; else if (mark === "point") marks.point++; else if (mark === "either") { marks.either++; if (parts.digits.includes(",")) marks.threes++; else { marks.dotted++; marks.dot ||= value; } }
  if (grouped) marks.grouped++;
  if (mark === "none" && parts.digits.length > 3) marks.long++; else if (mark === "none" && !zero) marks.short++;
}

/** The amounts of a file: the columns written as plain numbers, how each is read, and the names they get. */
export interface AmountColumn { name: string; index: number; unit: string; decimal: "comma" | "point"; newName: string; /** A cell as the file wrote it. */ example: string; /** Some cells are in thousands or millions ("1.2k"). */ scaled?: boolean;
  /**
   * Round LM-C97: its cells name their side: the two words, the one a bare cell is on (null where none is), and either the
   * column the words go to or, for a balance, the word that is below nothing.
   */
  sides?: { words: readonly [string, string]; bare: string | null; column: string | null; below: string | null };
  /**
   * Round LM-C283: "CHF 1'234.50" and "EUR 88.20" in one column of an expenses list: which currency each is in goes to a
   * column of its own. It was text before, so nothing told that claims of 1,000 or more go back for questions.
   */
  currencies?: { column: string; codes: readonly string[] } }

const isCurrency = (unit: string) => new RegExp(`^(?:${CURRENCY})$`).test(unit);
const SAME_UNIT: Readonly<Record<string, string>> = { "$": "usd", "€": "eur", "£": "gbp", "¥": "jpy", "₹": "inr", "%": "percent|pct|prozent" };

const CODES: Readonly<Record<string, string>> = { "€": "EUR", "£": "GBP", "₹": "INR", "US$": "USD", "A$": "AUD", "AU$": "AUD", "C$": "CAD", "CA$": "CAD", "HK$": "HKD", "NZ$": "NZD", "S$": "SGD", "R$": "BRL", "MX$": "MXN", "zł": "PLN", "Kč": "CZK", "Ft": "HUF", "RMB": "CNY", "₩": "KRW", "원": "KRW", "円": "JPY", "元": "CNY", "₽": "RUB", "руб": "RUB", "руб.": "RUB", "грн": "UAH", "грн.": "UAH", "лв": "BGN", "лв.": "BGN" };
/** One word for one currency: "€" and "EUR" are the same; a bare "$" stays, whose it is is not said. */
const codeOf = (unit: string): string => CODES[unit] ?? unit;

/** "Amount" in "$" is "Amount ($)"; a name that says its unit stays. */
function nameWithUnit(name: string, unit: string, taken: readonly string[]): string {
  if (!unit) return name;
  const lower = name.toLowerCase(), own = unit.toLowerCase();
  const said = /^[a-z]/.test(own) ? new RegExp(`(^|[^a-z])${own.replace(/\./g, "\\.")}([^a-z]|$)`).test(lower) : lower.includes(own) || (SAME_UNIT[unit] ? new RegExp(`(^|[^a-z])(${SAME_UNIT[unit]})([^a-z]|$)`).test(lower) : false);
  const named = `${name.trim()} (${unit})`;
  return said || taken.includes(named) ? name : named;
}

/** "5m" and "12 MM" are metres and millimetres, unless the column's other cells or its name say millions. */
const METRES = ["m", "MM"];
/** Whether the words after a column's numbers are thousands and millions. */
function inPowers(name: string, { powers, plainly, part, units, bare }: ColumnMarks): boolean {
  const metres = METRES.some((unit) => units.has(unit));
  if (!powers.size && !metres) return false;
  return plainly || [...units].some(isCurrency) || amountKind(name) === 2 || powers.size + Number(metres && !powers.has(6)) > 1 || powers.has(3) && (part || bare > 0);
}

/** So many numbers with one mark before three digits are thousands, beside plain ones below a thousand. */
const IN_THREES = 3;
/**
 * Round LM-C282: the thousands' mark of a column that has no other: "16.100" and "7.720" beside "160" are 16,100 kg, 7,720 and
 * 160, as three digits of a fraction would be 16.1 or stand behind the 160 too. A weighbridge's lorries weighed 16.1 kg.
 * Where the file's other numbers have decimal commas (`commas`), or another column is known to be written so (`known`: "Netto"
 * has the 160, "Brutto" does not), "16.100" needs no 160 beside it.
 */
function threesMark(item: ColumnMarks, commas = false, known?: ReadonlySet<string | null>): "." | "," | null {
  if (item.comma || item.point || item.long || item.dotted > 0 === item.threes > 0) return null;
  const mark = item.dotted ? "." : ",";
  return item.either >= IN_THREES && item.short > 0 || commas && mark === "." || known?.has(mark) ? mark : null;
}

function decided(names: readonly string[], all: ReadonlyMap<number, ColumnMarks>, delimiter: string, examples: ReadonlyMap<number, string>): AmountColumn[] {
  const marks = new Map([...all].map(([index, item]) => [index, item.numbered && !item.otherwise ? { ...item, bad: true, sides: undefined } : item.sides && hasSides(names[index], item.sides) ? { ...item.sides.inner, dressed: 1, sides: item.sides } : { ...item, sides: undefined }]));
  // The file's own way to write a decimal, for a column that does not tell ("11,000 KG" beside "1.234,50").
  let comma = 0, point = 0;
  for (const item of marks.values()) if (!item.bad && !(item.comma && item.point)) { comma += Number(item.comma > 0); point += Number(item.point > 0); }
  const usual = comma !== point ? comma > point ? "comma" as const : "point" as const : delimiter === ";" ? "comma" as const : "point" as const;
  const known = new Set([...marks.values()].map((item) => item.bad ? null : threesMark(item)));
  const found: AmountColumn[] = [];
  for (const [index, item] of marks) {
    if (item.bad || !item.filled || item.comma && item.point) continue;
    const scaled = inPowers(names[index], item), units = [...item.units].filter((unit) => !scaled || !METRES.includes(unit));
    const codes = [...new Set(units.map(codeOf))].sort(), mixed = codes.length > 1 && units.every(isCurrency) && !item.sides;
    if (codes.length > 1 && !mixed || item.powers.size && !scaled) continue;
    const unit = mixed ? "" : units[0] ?? "";
    // A currency may stand on some cells only; "5" beside "5 kg" may be anything.
    if (unit && item.bare && !isCurrency(unit)) continue;
    const apart = threesMark(item, comma > point, known);
    const decimal = apart ? apart === "." ? "comma" as const : "point" as const : item.comma ? "comma" as const : item.point ? "point" as const : usual;
    // "1,234" and "999" of a file with decimal points; thousands written both with and without a comma are something else.
    // Round LM-C91: "40.857" has no thousands: the note named a column of latitudes, though nothing was changed in it.
    const thousands = decimal === "point" && delimiter === "," && item.threes > 0 && !item.long;
    // Plain numbers, and decimal commas in a file not separated by commas, are read by the importer itself.
    const importer = delimiter !== "," && decimal === "comma";
    // Round LM-C96: "-120,00" in quotes between commas (PayPal in German) is read by nobody else.
    const quoted = delimiter === "," && item.comma > 0;
    if (!item.dressed && !(item.grouped && !importer) && !thousands && !quoted && !apart) continue;
    const newName = nameWithUnit(names[index], unit, names);
    found.push({ name: names[index], index, unit, decimal, newName, example: examples.get(index) ?? item.dot, ...(scaled ? { scaled } : {}), ...(mixed ? { currencies: { column: currencyColumnName(newName, [...names, ...found.map((other) => other.currencies?.column ?? "")]), codes } } : {}), ...(item.sides ? { sides: sidesOf(item.sides, newName, names) } : {}) });
  }
  return found;
}

/** The column a column's side words are kept in: "Amount Dr/Cr" (case-amounts.ts reads it, SIDE_COLUMN). */
export const sideColumnName = (name: string, words: readonly [string, string]) => `${name} ${words[0]}/${words[1]}`;

/** "Currency", or "Tax currency" where the file or a column before has one. */
function currencyColumnName(name: string, taken: readonly string[]): string {
  const wanted = [taken.some((other) => /currency|währung|devise|valuta|moneda/i.test(other)) ? `${name} currency` : "Currency", `${name} currency`, `${name} (currency)`];
  return wanted.find((own) => !taken.includes(own)) ?? `${name} currency ${taken.length}`;
}
/** The currency a cell names; "" where it names none. */
function currencyWord(text: string, scaled = false): string {
  const parts = (scaled ? scaledParts(text) : null) ?? amountParts(text);
  return parts && parts !== "zero" && parts.unit ? codeOf(parts.unit) : "";
}

function sidesOf({ first, second, words, bare: without, nothing }: SideMarks, name: string, names: readonly string[]): AmountColumn["sides"] {
  const bare = without > nothing ? words[Number(first > 0)] : null, column = sideColumnName(name, words);
  // All on one side: nothing to tell apart.
  if (!(first && second) && bare === null) return { words, bare, column: null, below: null };
  // A balance is mostly on the side the account is meant to be on: a loan's "Dr", a deposit's "Cr".
  const one = first + (bare === words[0] ? without : 0), other = second + (bare === words[1] ? without : 0);
  return BALANCE.test(name) || names.includes(column) ? { words, bare, column: null, below: one > other ? words[1] : words[0] } : { words, bare, column, below: null };
}

/** The columns of the sampled rows that may be such amounts (all of the file's rows decide, see fileWithPlainAmounts). */
export function amountColumns(names: readonly string[], rows: readonly string[][], delimiter: string, only?: ReadonlySet<number>): AmountColumn[] {
  const { marks, examples } = seenMarks(names, only, true);
  for (const row of rows) for (const [index, item] of marks) { see(item, row[index] ?? ""); keepExample(examples, index, row[index] ?? ""); }
  return decided(names, marks, delimiter, examples);
}

/** `sided`: the columns that may name sides, or all of them. */
function seenMarks(names: readonly string[], only: ReadonlySet<number> | undefined, sided: ReadonlySet<number> | true) {
  const roles = new Set<string>([...Object.values(suggestCsvColumns(names)).filter((name): name is string => typeof name === "string"), ...CSV_ROLE_NAMES.flatMap((role) => role.native)]);
  const marks = new Map<number, ColumnMarks>();
  names.forEach((name, index) => { if (!roles.has(name) && names.indexOf(name) === index && (!only || only.has(index))) marks.set(index, { ...newMarks(), ...(sided === true || sided.has(index) ? { sides: { family: null, first: 0, second: 0, large: false, words: ["", ""], bare: 0, nothing: 0, inner: newMarks() } } : {}) }); });
  return { marks, examples: new Map<number, string>() };
}
function keepExample(examples: Map<number, string>, index: number, cell: string) {
  const value = cell.trim();
  if (!BLANK.test(value) && !PLAIN.test(value) && !examples.has(index)) examples.set(index, value);
}

/** "2.5" and 6 are "2500000": moved in the text, as 2.3 times a million is 2299999.9999999995. */
function shifted(digits: string, power: number): string {
  const [whole, part = ""] = digits.split("."), all = `${whole}${part.padEnd(power, "0")}`, at = whole.length + power;
  const left = all.slice(0, at).replace(/^0+(?=\d)/, ""), rest = all.slice(at).replace(/0+$/, "");
  return rest ? `${left}.${rest}` : left;
}

/** A cell as a plain number ("($18,902.77)" is "-18902.77"), empty for a dash; as written where it does not read. */
export function plainAmount(text: string, decimal: "comma" | "point", scaled = false): string {
  const value = text.trim();
  if (BLANK.test(value)) return "";
  const parts = (scaled ? scaledParts(value) : null) ?? amountParts(value);
  if (parts === "zero") return "0";
  const written = parts && plainDigits(parts.digits, decimal);
  if (!parts || written === null) return text;
  const digits = parts.power ? shifted(written, parts.power) : written;
  return parts.negative && /[1-9]/.test(digits) ? `-${digits}` : digits;
}

/** The side a cell is on, by its own word or the one bare cells stand for; "" for nothing. */
function sideWord(text: string, { decimal, sides }: AmountColumn): string {
  const own = sideOf(text);
  return own ? sides!.words[Number(SIDES[own.word.toLowerCase()].second)] : Number(plainAmount(text, decimal)) ? sides!.bare ?? "" : "";
}
function sidedAmount(text: string, column: AmountColumn): string {
  const plain = plainAmount(sideOf(text)?.rest ?? text, column.decimal), { below } = column.sides!;
  return below === null || !Number(plain) || sideWord(text, column) !== below ? plain : plain.startsWith("-") ? plain.slice(1) : `-${plain}`;
}

/** How a column's cells are written plainly. */
const plainOf = (column: AmountColumn) => eachOnce((cell) => column.sides ? sidedAmount(cell, column) : plainAmount(cell, column.decimal, column.scaled));

export function withPlainAmounts(text: string, delimiter: string, columns: readonly AmountColumn[], plain: readonly ((cell: string) => string)[] = columns.map(plainOf)): string {
  if (!columns.some(({ sides, currencies }) => sides?.column || currencies)) {
    const order = columns.map((_, at) => at).sort((a, b) => columns[a].index - columns[b].index), records = new CellRows(text, delimiter, order.map((at) => columns[at].index));
    while (records.next()) {
      if (records.index > 0 && records.single) records.keep();
      else records.replace(order.map((at, k) => { const own = records.cell(k); return own === undefined ? null : records.index === 0 ? columns[at].newName : plain[at](own); }));
    }
    return records.written();
  }
  let width = 0;
  return csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, at) => {
    const values = csvHeaderNames(record, delimiter);
    if (at > 0 && values.length === 1) return record;
    const added: string[] = [];
    for (const column of columns) {
      const written = values[column.index] ?? "", { sides, currencies } = column;
      if (currencies) added.push(at === 0 ? currencies.column : currencyWord(written, column.scaled));
      if (sides?.column) added.push(at === 0 ? sides.column : sideWord(written, column));
      if (column.index < values.length) values[column.index] = at === 0 ? column.newName : sides ? sidedAmount(written, column) : plainAmount(written, column.decimal, column.scaled);
    }
    if (added.length) {
      if (at === 0) width = values.length;
      while (values.length < width) values.push("");
      values.splice(width, 0, ...added);
    }
    return values.map((value) => cell(value, delimiter)).join(delimiter);
  }).join("\n") + "\n";
}

const amountsJob = tableJob("amounts", ({ delimiter, columns }: { delimiter: string; columns: readonly AmountColumn[] }) => {
  const plain = columns.map(plainOf);
  return (piece) => withPlainAmounts(piece, delimiter, columns, plain);
});

/** Whether nothing further can make a column one of amounts. */
const closed = (item: ColumnMarks) => item.bad && (!item.sides || item.sides.inner.bad);
/** Round NF: what a piece says of each column, `text` those known to be text; `join` puts the pieces of a file together in their order. */
const marksJob = tableJob("amount marks", ({ names, delimiter, sided, text }: { names: readonly string[]; delimiter: string; sided: ReadonlySet<number>; text: ReadonlySet<number> }) => {
  const known = new Set(text);
  readings = eachOnce(readingOf);
  return (piece) => {
    const { marks, examples } = seenMarks(names, undefined, sided), open = [...marks].filter(([index]) => !known.has(index)).sort(([a], [b]) => a - b), records = new CellRows(piece, delimiter, open.map(([index]) => index));
    records.next();
    while (records.next()) {
      if (names.length > 1 && records.single) continue;
      open.forEach(([index, item], at) => { const own = records.cell(at) ?? ""; see(item, own); keepExample(examples, index, own); });
    }
    for (const [index, item] of marks) { if (known.has(index)) item.bad = true; else if (closed(item)) known.add(index); }
    return { marks, examples };
  };
});

/** Adds what a later piece says of a column to what the ones before it said. */
function join(marks: ColumnMarks, later: ColumnMarks): void {
  for (const key of ["numbered", "otherwise", "filled", "comma", "point", "either", "dressed", "grouped", "bare", "long", "threes", "dotted", "short"] as const) marks[key] += later[key];
  marks.dot ||= later.dot;
  for (const key of ["bad", "plainly", "part"] as const) marks[key] ||= later[key];
  for (const unit of later.units) marks.units.add(unit);
  for (const power of later.powers) marks.powers.add(power);
  const sides = marks.sides, other = later.sides;
  if (!sides || !other) return;
  join(sides.inner, other.inner);
  if (sides.family !== null && other.family !== null && sides.family !== other.family) sides.inner.bad = true;
  if (sides.family === null) { sides.family = other.family; sides.words = other.words; }
  else sides.words = [other.first ? other.words[0] : sides.words[0], other.second ? other.words[1] : sides.words[1]];
  for (const key of ["first", "second", "bare", "nothing"] as const) sides[key] += other[key];
  sides.large ||= other.large;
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
  const likely = amountColumns(names, rows, delimiter);
  if (!likely.length) return null;
  // Every row decides, not the first ones: one "n. a. (see mail)" makes the column text. All columns are seen, for the
  // file's way to write decimals.
  const sided = new Set(likely.filter((column) => column.sides).map((column) => column.index)), { marks, examples } = seenMarks(names, undefined, sided);
  // A column that is text on the first rows is none of the file's amounts.
  for (const row of rows) if (names.length < 2 || row.length > 1) for (const [index, item] of marks) see(item, row[index] ?? "");
  const text = new Set([...marks].filter(([, item]) => closed(item)).map(([index]) => index));
  marks.clear();
  await eachPieceBy(file, marksJob, { names, delimiter, sided, text }, (found) => {
    for (const [index, item] of found.marks) { const before = marks.get(index); if (before) join(before, item); else marks.set(index, item); }
    for (const [index, example] of found.examples) if (!examples.has(index)) examples.set(index, example);
  });
  readings = eachOnce(readingOf);
  const columns = decided(names, marks, delimiter, examples);
  if (!columns.length) return null;
  const written = await fileRewrittenBy(file, amountsJob, { delimiter, columns });
  amountsOf.set(written, columns);
  return written;
}

/** "“Amount ($)” (“($18,902.77)”) and “Weight (kg)” (“11 kg”) are read as numbers." */
export function amountsText(columns: readonly AmountColumn[]): string {
  const listed = columns.slice(0, 6).map((column) => `“${column.newName}” (written “${column.example}”)`);
  const more = columns.length - listed.length;
  if (more > 0) listed.push(`${more} more`);
  return `${listed.length < 2 ? listed.join("") : `${listed.slice(0, -1).join(", ")} and ${listed[listed.length - 1]}`} ${columns.length === 1 ? "is" : "are"} read as ${columns.length === 1 ? "a number" : "numbers"}, so ${columns.length === 1 ? "it" : "they"} can be filtered by size and compared.${columns.map(({ newName, sides, currencies }) => currencies ? ` “${newName}” is in several currencies (${currencies.codes.slice(0, 4).join(", ")}${currencies.codes.length > 4 ? " and more" : ""}): the one of each amount stands in “${currencies.column}”, and none is converted.` : sides?.column ? ` Which side each “${newName}” is on (${sides.words.join(" or ")}) stands in “${sides.column}”.` : sides?.below ? ` A “${newName}” with “${sides.below}” is below nothing.` : "").join("")}`;
}
