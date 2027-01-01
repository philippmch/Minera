// Round LM-C112: the rows the columns are guessed by.
//
// A log sorted by time starts with the first steps of many cases: no case number of the first 200 rows of a shop's returns
// came back, so the kind of step was taken for the case and the kind of goods for the step. Where such a number stands
// alone at the start of a file, more of the file is read, and the rows of the cases that do come back are looked at.
//
// Round LM-C196: and a table sorted by case starts with a handful of cases where these are long (`longCases`).
import { csvRecords, csvHeaderNames } from "./app-logic";
import { amountNamed, caseNamed, kindOfCaseNamed, looksLikeDate, ownerNamed, partOfTimeNamed, personNamed, subjectNamed, surelyStep } from "./csv-column-guess";
import { looksLikeTimeOfDay } from "./csv-date-time";

/** Rows looked at at first, and how much of the file is read where they are not enough. */
export const FIRST_ROWS = 200;
const MORE = 1 << 21, ROWS = 400;
/** Above this share of different values a number seldom comes back; below the other, it does. */
const ALONE = 0.7, AGAIN = 0.6;

const values = (rows: readonly (readonly string[])[], at: number) => rows.map((row) => (row[at] ?? "").trim());

/** Round OQ: whose movements a bank's or a utility's table lists: by its first day alone each account had one booking date, so "Value date" was when things happened. */
const ACCOUNT = /(^|[^a-z])(account|konto|kontonummer|iban|card|meter|compte|cuenta|conto|rekening)([^a-z]|$)/i;

/** Columns named like a case, or what a case is about, whose values hardly come back in these rows. */
export function lonelyCases(names: readonly string[], rows: readonly (readonly string[])[]): number[] {
  if (rows.length < FIRST_ROWS) return [];
  const hardlyBack = (at: number) => { const filled = values(rows, at).filter(Boolean); return filled.length >= rows.length * 0.9 && new Set(filled).size > filled.length * ALONE ? filled : null; };
  const named = names.flatMap((name, at) => (caseNamed(name) || subjectNamed(name) || ACCOUNT.test(name)) && !personNamed(name) ? [at] : []);
  // Round LM-C297: nothing called for a case, but numbers that all look alike and hardly come back: New York's inspections go by "CAMIS",
  // in no order, and the five kinds of violation were the cases.
  // Round SK: nor is what sort of order it is or whose it is ("Order type", "Vendor no.") the case beside such numbers: 105,000 order lines under "PO line" opened as
  // one case for each of five companies, and the page stood still for fourteen seconds over cases of 170,000 events.
  const back = (at: number) => { const filled = values(rows, at).filter(Boolean), kinds = new Set(filled).size; return kinds < filled.length * (kinds <= KINDS ? ALONE : OFTEN); };
  if (named.every((at) => kindOfCaseNamed(names[at]) || ownerNamed(names[at]) || CUSTOMER.test(names[at]) || !caseNamed(names[at]) && back(at))) {
    const codes = names.flatMap((name, at) => named.includes(at) || personNamed(name) || amountNamed(name) || partOfTimeNamed(name) || surelyStep(name) || !(filled => filled && ofOneKind(filled))(hardlyBack(at)) ? [] : [at]);
    if (codes.length || !named.length) return codes;
  }
  return named.filter((at) => hardlyBack(at));
}
/** Round SK: so few different values in the first rows are kinds, places or companies. */
const KINDS = 20;
/** Of more than that, as many as this share of the rows: forty ledger accounts in 200 rows. */
const OFTEN = 0.35;
const CUSTOMER = /customer|client|kunde|debitor/i;
/** Whether these are codes of one form, six letters and digits or more, as only numbers given to something are. */
const ofOneKind = (filled: readonly string[]) => new Set(filled.map((value) => value.length)).size <= 2 && filled.every((value) => /^(?=(?:.*\d){4})[A-Z\d]+(?:[-/_. ]{1,3}[A-Z\d]+)*$/i.test(value) && value.length >= 6 && !/^\d+\.\d+$/.test(value) && !looksLikeDate(value));

/** The rows of the cases that come back, in the file's order: as many cases as fill ROWS rows; null where none of the columns does. */
export function rowsOfCases(rows: readonly string[][], columns: readonly number[]): string[][] | null {
  let best: { at: number; distinct: number } | null = null;
  for (const at of columns) {
    const filled = values(rows, at).filter(Boolean), distinct = new Set(filled).size;
    if (distinct > 1 && distinct <= filled.length * AGAIN && (!best || distinct > best.distinct)) best = { at, distinct };
  }
  if (!best) return null;
  const { at } = best, counts = new Map<string, number>();
  for (const value of values(rows, at)) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  const taken = new Set<string>();
  let sum = 0;
  for (const [value, count] of counts) if (count > 1 && sum < ROWS) { taken.add(value); sum += count; }
  return rows.filter((row) => taken.has((row[at] ?? "").trim())).slice(0, 2 * ROWS);
}

/** Round LM-C196: values that stand together in the first rows are few up to here; so many cases, and rows in all, are looked at instead. */
const HANDFUL = 12, CASES = 30, LONG_ROWS = 1000;
/** How many values a column has whose rows all stand together, one value after another; null where one comes back. */
function standTogether(rows: readonly (readonly string[])[], at: number): number | null {
  const seen = new Set<string>();
  let last: string | undefined;
  for (const row of rows) {
    const value = (row[at] ?? "").trim();
    if (value === last) continue;
    if (!value || seen.has(value)) return null;
    seen.add(last = value);
  }
  return seen.size;
}

/** Cases in the first rows at least, and rows each has on average, for the file to be seen to go case by case. */
const SORTED_CASES = 15, SORTED_ROWS = 2;
/**
 * Round OZ: whether the first rows go through one case after the other: nothing further on in the file has to be asked for then. Of an
 * airport's bags the rows of each stood together, but "scanner_id" sounds like a case and none of the 900 scanners came back in 200 rows: those that
 * did later on were looked at instead, and the log was one of 900 scanners with 2,100 scans each.
 */
export function goesCaseByCase(names: readonly string[], rows: readonly (readonly string[])[]): boolean {
  const steps = names.flatMap((name, at) => surelyStep(name) ? [at] : []);
  return steps.length > 0 && names.some((name, at) => {
    if (steps.includes(at) || partOfTimeNamed(name) || personNamed(name) || rows.some((row) => looksLikeDate(row[at] ?? "") || looksLikeTimeOfDay((row[at] ?? "").trim()))) return false;
    const cases = standTogether(rows, at);
    return cases !== null && cases >= SORTED_CASES && cases * SORTED_ROWS <= rows.length && steps.some((step) => 2 * rows.filter((row, index) => index > 0 && row[at] === rows[index - 1][at] && row[step] !== rows[index - 1][step]).length >= rows.length - cases);
  });
}

/**
 * Round LM-C196: columns that may hold the case where the first rows are those of a handful of long ones. A hospital's table with 46 steps
 * a patient began with six patients of six diagnoses, and the diagnosis was taken for the case: 600 cases instead of 25,000.
 */
export function longCases(names: readonly string[], rows: readonly (readonly string[])[]): number[] {
  if (rows.length < FIRST_ROWS) return [];
  return names.flatMap((name, at) => {
    const together = partOfTimeNamed(name) ? null : standTogether(rows, at);
    return together === null || together > HANDFUL || rows.some((row) => looksLikeDate(row[at] ?? "") || looksLikeTimeOfDay((row[at] ?? "").trim())) ? [] : [at];
  });
}

/** The first rows of each of many cases, by the column with the most values whose rows still all stand together further on; null where none has more of them there. */
export function rowsOfLongCases(rows: readonly string[][], columns: readonly number[]): string[][] | null {
  // In a table sorted by time a day, a batch or a file stands together, too, and says nothing of the cases.
  const byTime = rows[0]?.some((first, at) => /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(first) && rows.every((row, index) => !index || (row[at] ?? "") >= (rows[index - 1][at] ?? "")));
  let best: { at: number; cases: number } | null = null;
  if (!byTime) for (const at of columns) {
    const cases = standTogether(rows, at);
    if (cases !== null && cases > (best?.cases ?? standTogether(rows.slice(0, FIRST_ROWS), at)!)) best = { at, cases };
  }
  if (!best) return null;
  const { at } = best, each = Math.floor(LONG_ROWS / Math.min(CASES, best.cases)), out: string[][] = [];
  let value: string | undefined, taken = 0;
  for (const row of rows) {
    if (row[at].trim() !== value) { value = row[at].trim(); taken = 0; }
    if (taken++ < each) out.push(row);
    if (out.length === LONG_ROWS) break;
  }
  return out;
}

/** Places further on in a file that are looked at, and how much of it at each; rows of cases that come back there that are enough to go by. */
const PLACES = 8, EACH = 1 << 20, ENOUGH = 40;
/**
 * Round OT: the first two megabytes of a newsletter's log are 17,000 times "Sent": no recipient came back, "EventType" said the same in
 * every row, and the e-mail address was taken for the step. Where the column named for the step never changes in the rows looked at, rows
 * from all over the file tell what else it says: those of cases that come back where there are any.
 */
export const oneStepOnly = (names: readonly string[], rows: readonly (readonly string[])[]): boolean => rows.length >= FIRST_ROWS && names.some((name, at) => {
  const first = (rows[0][at] ?? "").trim();
  return first !== "" && surelyStep(name) && !looksLikeDate(first) && rows.every((row) => (row[at] ?? "").trim() === first);
});
/**
 * Round OW: whether these rows hold sessions that come back: those are the cases, then. Looking all over a web shop's file for its products,
 * which do not come back, gave rows of 245 different sessions, and the visitors became the people who do the steps.
 */
const sessionsComeBack = (names: readonly string[], rows: readonly (readonly string[])[]): boolean => names.some((name, at) => {
  if (!/session/i.test(name)) return false;
  const filled = values(rows, at).filter(Boolean), distinct = new Set(filled).size;
  return filled.length >= rows.length * 0.9 && distinct > HANDFUL && distinct <= filled.length * AGAIN;
});
async function rowsAllOver(file: File, names: readonly string[], delimiter: string, comeBackOnly = false): Promise<string[][] | null> {
  const found = await Promise.all(Array.from({ length: PLACES }, async (_, place) => {
    const from = Math.floor(file.size * place / PLACES), text = await file.slice(from, from + EACH).text();
    // From one whole line to another; what stood in the middle of a quoted text has other columns.
    return csvRecords(text.slice(text.indexOf("\n") + 1), true, Number.POSITIVE_INFINITY).map((record) => csvHeaderNames(record, delimiter)).filter((row) => row.length === names.length);
  }));
  const rows = found.flat();
  let best: string[][] = [];
  for (const [at, name] of names.entries()) {
    if (!caseNamed(name) && !subjectNamed(name) || personNamed(name)) continue;
    const counts = new Map<string, number>(), taken = new Set<string>();
    for (const value of values(rows, at)) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
    if (counts.size < rows.length / 50) continue;
    let sum = 0;
    for (const [value, count] of counts) if (count > 1 && count < ROWS / 4 && sum < ROWS) { taken.add(value); sum += count; }
    if (sum > best.length) best = rows.filter((row) => taken.has((row[at] ?? "").trim()));
  }
  if (comeBackOnly) return best.length >= ENOUGH ? best.slice(0, 2 * ROWS) : null;
  const looked = best.length >= ENOUGH ? best.slice(0, 2 * ROWS) : found.flatMap((of) => of.slice(0, ROWS / PLACES));
  return looked.length >= ENOUGH && !oneStepOnly(names, looked) ? looked : null;
}

/** The rows a table's columns are guessed by: its first ones, those of cases that come back later in the file, or some of more cases where the first ones are long. */
export async function rowsToGuessBy(file: File, names: readonly string[], rows: string[][], delimiter: string): Promise<string[][]> {
  const lonely = goesCaseByCase(names, rows) ? [] : lonelyCases(names, rows), long = lonely.length ? [] : longCases(names, rows);
  let looked = rows;
  if (lonely.length || long.length) {
    const more = csvRecords(await file.slice(0, MORE).text(), file.size > MORE, Number.POSITIVE_INFINITY).slice(1).map((record) => csvHeaderNames(record, delimiter));
    // Round OW: a pharmacy's prescriptions are filled again after a month, 30 MB further on: each claim was a case of one step.
    looked = (lonely.length ? rowsOfCases(more, lonely) ?? (file.size > 4 * MORE && !sessionsComeBack(names, rows) ? await rowsAllOver(file, names, delimiter, true) : null) : rowsOfLongCases(more, long)) ?? rows;
  }
  return file.size > MORE && oneStepOnly(names, looked) ? await rowsAllOver(file, names, delimiter) ?? looked : looked;
}

/** How many rows must name somebody, of those read further on. */
const NAMED_ROWS = 20;
/**
 * Round LM-C224: who did a step, where only some steps have a person at all (the calls and cancellations among a gym's sign-ups and
 * charges) and none of the first rows is one of these: Resources had nobody. A column called for a person that is empty in the rows
 * looked at is looked up in more of the file.
 */
export async function personFurtherOn(file: File, names: readonly string[], rows: readonly (readonly string[])[], delimiter: string, taken: readonly (string | undefined)[]): Promise<string | undefined> {
  if (rows.length < FIRST_ROWS) return undefined;
  const empty = names.flatMap((name, at) => personNamed(name) && !taken.includes(name) && !values(rows, at).some(Boolean) ? [{ name, at }] : []);
  if (!empty.length) return undefined;
  const more = csvRecords(await file.slice(0, MORE).text(), file.size > MORE, Number.POSITIVE_INFINITY).slice(1).map((record) => csvHeaderNames(record, delimiter));
  return empty.find(({ at }) => {
    const said = values(more, at).filter(Boolean), kinds = new Set(said).size;
    return said.length >= NAMED_ROWS && kinds > 1 && kinds <= said.length / 2 && !said.some((value) => looksLikeDate(value) || looksLikeTimeOfDay(value));
  })?.name;
}
