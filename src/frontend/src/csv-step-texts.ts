// Round LM-C89: steps told in sentences.
//
// A robot's log, a shop's order notes and many systems' histories exported as
// a table say each step in a text with its values in it: "Posted invoice
// INV-482 amount 310.50 EUR", "Assigned to Anna Berg". Read as they stand
// nearly every row was a step of its own, so there was no map, or the column
// beside it (the computer's name) was taken for the step. A program's own log
// file has been read without such values since round LM-C79; the texts of a
// table are now too, in a column beside the texts, which stay as they are.
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { CellRows, csvCell as cell, eachOnce } from "./csv-cells";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";
import { guessCsvRoles, looksLikeDate } from "./csv-column-guess";
import { mergedBy, stepOf, varyingSteps } from "./program-log";
import { tableJob } from "./table-jobs";
import { eachPieceBy, fileRewrittenBy } from "./table-work";

const TEXT_NAME = /(?:^|[^a-z])(?:subject|summary|betreff|onderwerp|asunto|objet|oggetto|message|msg|note|notes|text|log|entry|description|desc|details?|event|activity|action|meldung|nachricht|notiz|beschreibung|ereignis|aktivitat|aktion|mensaje|descripcion|libelle|evenement|bericht|omschrijving)(?:$|[^a-z])/;
const plain = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
const REPLY_OF = /subject|betreff|onderwerp|asunto|objet|oggetto/;
/** Different texts from which on they are read without their values, and how many steps may be left. */
const MANY_TEXTS = 40, MOST_STEPS = 60;
const SAMPLE_ROWS = 400;

export interface StepTexts { index: number; name: string; column: string; /** The column of what the texts are about ("SHOP-224"), where most name one. */ about?: string; texts: number; steps: number; /** Round LM-C133: only the persons are left out. */ persons?: true; /** A text and the step it is read as. */ example: [string, string] }

/** Whether a column's texts are sentences that differ in the values they name, not names, codes or free comments. */
function tellsSteps(name: string, values: readonly string[]): boolean {
  if (!TEXT_NAME.test(plain(name)) || values.length < 20) return false;
  // Round LM-C107: "08 Sep 2025 00:33:04" under "Entry Date" says when, not what: its months were taken for the steps.
  if (values.filter(looksLikeDate).length >= values.length * 0.5) return false;
  const texts = new Set(values);
  if (texts.size < Math.min(MANY_TEXTS, values.length * 0.2) || values.filter((value) => /\p{L}{2,}\s+\S/u.test(value) && value.length <= 300 && !/\n/.test(value)).length < values.length * 0.6) return false;
  const kinds = kindsAmong(values, stepsOf(texts));
  return kinds !== null && kinds * 3 <= texts.size;
}

/** How many kinds of step texts come down to, or null where most do not come back: comments people write do not. */
function kindsAmong(values: readonly string[], steps: (text: string) => string): number | null {
  const counts = new Map<string, number>();
  for (const value of values) { const step = steps(value); counts.set(step, (counts.get(step) ?? 0) + 1); }
  const again = [...counts.values()].filter((count) => count >= 3).reduce((sum, count) => sum + count, 0);
  return counts.size >= 2 && counts.size <= MOST_STEPS && again >= values.length * 0.8 ? counts.size : null;
}

/** Round LM-C129: what the messages of a chat say without their changing values, or null for a chat that is talk. */
export function recurringSteps(texts: readonly string[]): ((text: string) => string) | null {
  const steps = stepsOf(new Set(texts));
  return texts.length >= 10 && kindsAmong(texts, steps) !== null ? steps : null;
}

/** Round LM-C120: "RE: ", "FW: ", "AW: " before a mail's subject. */
const REPLY = /^(?:(?:re|fwd?|aw|wg|antw|doorst|tr|rv|sv|vs)\s*(?:\[\d+\])?:\s*)+/i;

/** Each text without its changing values, learned from `texts`; as it is where nothing would be left. */
const stepsOf = (texts: Iterable<string>): (text: string) => string => stepsBy(varyingAmong(texts));
const varyingAmong = (texts: Iterable<string>) => varyingSteps([...texts].map((text) => stepOf(text.trim().replace(REPLY, ""))).filter(Boolean));
function stepsBy(varying: ReadonlySet<string>): (text: string) => string {
  const merged = mergedBy(varying);
  // The number a text begins with ("SHOP-224: fix typo") leaves nothing behind.
  return (text) => { const own = text.trim().replace(REPLY, "") || text.trim(), step = stepOf(own); return ((step && merged(step).step) || own).replace(/^…[\s:;,.\-–]*(?=\p{L}{2})/u, ""); };
}

/**
 * Ids a text can name: "SHOP-224", "#4711", "order 4711". The words before a number that measure something name none.
 * Round LM-C121: one letter is enough before three digits ("O-012").
 * Round LM-C110: "Update record 71 (week_12_arm_1)" names one of fewer digits, said by its word ("after 12 days" names none).
 */
const NAMED = /\b([A-Z][A-Z\d]{1,9}|[A-Z](?=-\d{3}))-(\d+)\b|(\p{L}{3,})\s*(?:(?:no|nr|number|id)\.?\s*)?[#:]?\s*(\d+)\b/gu;
const COUNTED = /^(?:record|order|ticket|case|patient|participant|subject|request|claim|issue|incident)$/i;
/** What the texts are about: the id most of them name, each of several texts; null where they name none. */
export function aboutTexts(texts: readonly string[]): ((text: string) => string) | null {
  const idIn = (match: RegExpExecArray) => match[1] ? { kind: match[1], id: match[0] } : { kind: match[3].toLowerCase(), id: match[4] }, tells = ({ kind, id }: { kind: string; id: string }) => id.length > 2 || COUNTED.test(kind);
  const named = (text: string) => [...text.matchAll(NAMED)].map(idIn).filter(tells);
  const kinds = new Map<string, string[]>();
  for (const text of texts) for (const [kind, id] of new Map(named(text).reverse().map(({ kind, id }) => [kind, id]))) kinds.set(kind, [...kinds.get(kind) ?? [], id]);
  const [best] = [...kinds].filter(([, ids]) => ids.length >= texts.length * 0.6 && new Set(ids).size > 2 && new Set(ids).size <= ids.length * 0.6).sort((a, b) => b[1].length - a[1].length);
  // Round NE: no further than to the first one, as this is asked of every row.
  return best ? (text) => { for (const match of text.matchAll(NAMED)) { const own = idIn(match); if (own.kind === best[0] && tells(own)) return own.id; } return ""; } : null;
}

/** What stands for the person a text names. */
const WHO = "…";
/**
 * Round LM-C133: the texts of a table in which most name the person of their own row ("Acknowledged by Tom Reiter."
 * beside an agent "Tom Reiter", PagerDuty), and the column of the persons. A team of four made such a step four, and
 * there were too few texts to be read as sentences.
 */
function textsNaming(names: readonly string[], rows: readonly string[][]): { index: number; who: number } | null {
  const who = names.indexOf(guessCsvRoles(names, rows).resourceColumn ?? "");
  if (who < 0) return null;
  const index = names.findIndex((name, at) => at !== who && TEXT_NAME.test(plain(name)) && rows.length >= 10 && rows.filter((row) => withoutPerson(row[at] ?? "", row[who] ?? "") !== null).length >= rows.length * 0.4);
  return index < 0 ? null : { index, who };
}
/** The text without the person, or null where it does not name them, or says nothing else. */
function withoutPerson(text: string, who: string): string | null {
  const person = who.trim(), at = person.length < 3 || !/\p{L}{2}/u.test(person) ? -1 : text.indexOf(person);
  if (at < 0 || /[\p{L}\d]/u.test(text[at - 1] ?? "") || /[\p{L}\d]/u.test(text[at + person.length] ?? "")) return null;
  const left = `${text.slice(0, at)}${WHO}${text.slice(at + person.length)}`.trim().replace(/\.$/, "").replace(/ (?:by|von|durch|door|par|por|da) …$/i, "").replace(/^… (?=\p{L})/u, "");
  return /\p{L}{3}/u.test(left) ? left.replace(/^\p{Ll}/u, (first) => first.toUpperCase()) : null;
}

const read = new WeakMap<File, StepTexts>();
export function keepStepTexts(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** The column of steps made from a file's texts, and the column of the texts. */
export const stepTexts = (file: File | null | undefined): StepTexts | undefined => file ? read.get(file) : undefined;

/** The table with a column of its texts without the persons they name, or null where that leaves too many. */
async function fileWithoutPersons(file: File, delimiter: string, names: readonly string[], { index, who }: { index: number; who: number }): Promise<File | null> {
  const texts = new Set<string>(), persons = new Map<string, Set<string>>();
  await forEachPieceOf(file, (text) => { for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1)) {
    if (texts.size > 20_000) return;
    const values = csvHeaderNames(record, delimiter), said = (values[index] ?? "").trim(), left = withoutPerson(said, values[who] ?? "");
    if (said) texts.add(said);
    if (left) persons.set(left, (persons.get(left) ?? new Set()).add(values[who].trim()));
  } });
  // "Triggered through the API." names no person: nothing but the one value ever stands there.
  const step = (text: string, person: string) => { const left = withoutPerson(text, person); return left && persons.get(left)!.size > 1 ? left : text; };
  const kinds = new Set<string>();
  let example: [string, string] | undefined, column = `${names[index].trim()} (step)`;
  for (let n = 2; names.includes(column); n++) column = `${names[index].trim()} (step ${n})`;
  const written = await fileRewrittenInPieces(file, (text) => csvRecords(text, false, Number.POSITIVE_INFINITY).map((record, row) => {
    const values = csvHeaderNames(record, delimiter);
    if (row > 0 && values.length === 1) return record;
    while (values.length <= index) values.push("");
    const said = values[index].trim(), own = row === 0 ? column : said && step(said, values[who] ?? "");
    if (row > 0 && own) { if (kinds.size <= MOST_STEPS) kinds.add(own); if (!example && own !== said) example = [said, own]; }
    values.splice(index + 1, 0, own);
    return values.map((value) => cell(value, delimiter)).join(delimiter);
  }).join("\n") + "\n");
  if (!example || texts.size > 20_000 || kinds.size < 2 || kinds.size > MOST_STEPS || kinds.size * 2 > texts.size) return null;
  read.set(written, { index, name: names[index].trim(), column, texts: texts.size, steps: kinds.size, example, persons: true });
  return written;
}

/** How many different texts of a column are looked at. */
const MOST_TEXTS = 200_000;
/** The different texts of a column, in the order they come. */
const textsJob = tableJob("texts", ({ delimiter, index }: { delimiter: string; index: number }) => (piece) => {
  const texts = new Set<string>(), records = new CellRows(piece, delimiter, [index]);
  records.next();
  while (texts.size < MOST_TEXTS && records.next()) texts.add((records.cell(0) ?? "").trim());
  return [...texts];
});

/** How a column's texts are read: what changes in them, whether they are subjects of mails, and some that tell what they are about. */
interface StepReading { varying: ReadonlySet<string>; mail: boolean; first: readonly string[] }
function stepReader({ varying, mail, first }: StepReading) {
  // "Order … received" of a mail about order 4711 is what was done with it.
  const about = aboutTexts(first), told = stepsBy(varying);
  return { about, steps: eachOnce(about && mail ? (text: string) => told(text).replace(/^\p{L}+\.? …[\s:,–-]*(?=\p{L}{3})/u, "") : told) };
}
const stepColumnsJob = tableJob("step columns", ({ delimiter, index, column, aboutColumn, reading }: { delimiter: string; index: number; column: string; aboutColumn: string; reading: StepReading }) => {
  const { about, steps } = stepReader(reading);
  // Round NE: both of a text are looked up as one.
  const added = eachOnce((said: string) => [said.trim() ? steps(said) : "", ...(about ? [about(said)] : [])]);
  return (piece) => {
    const records = new CellRows(piece, delimiter, [index]);
    while (records.next()) {
      if (records.index > 0 && records.single) records.keep();
      else records.insert(records.index === 0 ? [column, ...(about ? [aboutColumn] : [])] : added(records.cell(0) ?? ""));
    }
    return records.written();
  };
});

/** The table with a column of its texts' steps beside them, or null for one whose texts are steps as they are. */
export async function fileWithStepTexts(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, SAMPLE_ROWS), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), rows = lines.map((row) => csvHeaderNames(row, delimiter));
  const index = names.findIndex((name, at) => tellsSteps(name, rows.map((row) => (row[at] ?? "").trim()).filter(Boolean)));
  if (index < 0) { const naming = textsNaming(names, rows); return naming && await fileWithoutPersons(file, delimiter, names, naming); }
  // Every text decides what changes: a value may come back on the first rows only.
  const texts = new Set<string>();
  await eachPieceBy(file, textsJob, { delimiter, index }, (found) => {
    for (const text of found) { if (texts.size >= MOST_TEXTS) break; texts.add(text); }
    return texts.size < MOST_TEXTS;
  });
  texts.delete("");
  const reading: StepReading = { varying: varyingAmong(texts), mail: REPLY_OF.test(plain(names[index])), first: rows.map((row) => (row[index] ?? "").trim()).filter(Boolean) };
  const { about, steps } = stepReader(reading), kinds = new Set([...texts].map(steps));
  if (kinds.size > Math.max(MOST_STEPS * 2, 2) || kinds.size * 3 > texts.size) return null;
  let column = `${names[index].trim()} (step)`;
  for (let n = 2; names.includes(column); n++) column = `${names[index].trim()} (step ${n})`;
  let aboutColumn = `${names[index].trim()} (id)`;
  for (let n = 2; names.includes(aboutColumn); n++) aboutColumn = `${names[index].trim()} (id ${n})`;
  const changed = [...texts].find((text) => steps(text) !== text);
  if (changed === undefined) return null;
  const written = await fileRewrittenBy(file, stepColumnsJob, { delimiter, index, column, aboutColumn, reading });
  read.set(written, { index, name: names[index].trim(), column, ...(about ? { about: aboutColumn } : {}), texts: texts.size, steps: kinds.size, example: [changed, steps(changed)] });
  return written;
}

/** What is said of a table read so, or null. */
export function stepTextsText(file: File | null | undefined): string | null {
  const found = stepTexts(file);
  if (!found) return null;
  const short = (text: string) => text.length > 90 ? `${text.slice(0, 89)}…` : text;
  return `The ${found.texts.toLocaleString("en-US")} different texts in “${found.name}” say ${found.steps} kind${found.steps === 1 ? "" : "s"} of step ${found.persons ? "and who did each" : "with changing values in them"}. “${found.column}” holds them without the ${found.persons ? "names" : "values"}: “${short(found.example[0])}” is “${short(found.example[1])}”.${found.about ? ` “${found.about}” holds the number most of them name.` : ""}`;
}
