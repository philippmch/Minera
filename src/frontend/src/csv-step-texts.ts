// Round LM-C89: steps told in sentences.
//
// A robot's log, a shop's order notes and many systems' histories exported as
// a table say each step in a text with its values in it: "Posted invoice
// INV-482 amount 310.50 EUR", "Assigned to Anna Berg". Read as they stand
// nearly every row was a step of its own, so there was no map, or the column
// beside it (the computer's name) was taken for the step. A program's own log
// file has been read without such values since round LM-C79; the texts of a
// table are now too, in a column beside the texts, which stay as they are.
import { signerRoles } from "./csv-signers";
import { MESSAGE_COLUMN } from "./reply-threads";
import { csvDataRows, csvHeaderLine, csvHeaderNames, csvRecords, delimiterForHeader } from "./app-logic";
import { CellRows, csvCell as cell, eachOnce } from "./csv-cells";
import { fileRewrittenInPieces, forEachPieceOf } from "./csv-date-time";
import { guessCsvRoles, looksLikeDate } from "./csv-column-guess";
import { placesInTexts } from "./csv-text-places";
import { shortBeside } from "./csv-said-in-short";
import { oldValueColumn } from "./csv-activity-join";
import { arePages, pageStep, readPages, type PagesRead } from "./page-steps";
import { mergedBy, stepOf, varyingSteps } from "./program-log";
import { tableJob } from "./table-jobs";
import { eachPieceBy, fileRewrittenBy } from "./table-work";

/** Round LM-C329: also in Portuguese, Italian, Polish, Czech, the Nordic languages and Turkish: 560 cases of a Brazilian office's "Descrição" had 1,270 steps, "Assinado Documento 1625738 …" each. */
const TEXT_NAME = /(?:^|[^a-z])(?:subject|summary|content|betreff|onderwerp|asunto|objet|oggetto|message|msg|note|notes|text|log|entry|description|desc|details?|event|activity|action|meldung|nachricht|notiz|beschreibung|ereignis|aktivitat|aktion|mensaje|descripcion|libelle|evenement|bericht|omschrijving|descricao|andamento|movimentacao|ocorrencia|evento|assunto|mensagem|historico|texto|descrizione|messaggio|attivita|opis|zdarzenie|popis|udalost|beskrivning|beskrivelse|handelse|haendelse|kuvaus|tapahtuma|aciklama)(?:$|[^a-z])/;
const plain = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
const REPLY_OF = /subject|betreff|onderwerp|asunto|objet|oggetto/;
/** Different texts from which on they are read without their values, and how many steps may be left. */
const MANY_TEXTS = 40, MOST_STEPS = 60;
const SAMPLE_ROWS = 400;

export interface StepTexts { index: number; name: string; column: string; /** The column of what the texts are about ("SHOP-224"), where most name one. */ about?: string; /** Round LM-C330: the column of whom and what the texts name ("Finance Committee"). */ named?: string; texts: number; steps: number; /** Round LM-C133: only the persons are left out. */ persons?: true; /** Round LM-C322: the column whose value of the same row is left out ("Assigned to Dry Walls Ltd" beside "Subcontractor"). */ of?: string; /** Round OP: the texts are addresses of pages. */ pages?: true; /** A text and the step it is read as. */ example: [string, string] }

/** Whether a column's texts are sentences that differ in the values they name, not names, codes or free comments. */
function tellsSteps(name: string, values: readonly string[]): boolean {
  if (!TEXT_NAME.test(plain(name)) || values.length < 20) return false;
  // Round LM-C107: "08 Sep 2025 00:33:04" under "Entry Date" says when, not what: its months were taken for the steps.
  if (values.filter(looksLikeDate).length >= values.length * 0.5) return false;
  const texts = new Set(values);
  if (texts.size < Math.min(MANY_TEXTS, values.length * 0.2) || values.filter((value) => /\p{L}{2,}\s+\S/u.test(value) && value.length <= 300 && !/\n/.test(value)).length < values.length * 0.6) return false;
  const kinds = kindsAmong(values, stepsOf(texts)) ?? kindsAmong(values, unnamed(namedReading(texts)));
  return kinds !== null && kinds * 3 <= texts.size;
}

/** What stands for the person a text names. */
const WHO = "…";
/** Words a name follows: the first ones only ever one of who did it. */
const BY = "by|from|von|durch|par|por|da|door", TOWARDS = "to|against|for|with|of|an|gegen|für|mit|à|contre|pour|contra|para|per|aan|tegen|voor";
const LEADS = new RegExp(`(?<=\\s)(${BY}|${TOWARDS})\\s+(?=\\p{Lu})`, "giu"), LEADS_BY = new RegExp(`^(?:${BY})$`, "i");
/** Words of a name at most, those that stand between two names, and how many different names a place has where any may stand. */
const NAME_WORDS = 6, NAME_AND = /^(?:\s*,|\s+(?:and|und|et|y|e|en|&))\s+(?=\p{Lu})/u, MANY_NAMES = 5;
const NAME_WORD = /\s*(?:(\p{Lu}[\p{L}\d.'’&-]*)|(&|of|de|del|della|der|den|van|von|du|la|le)(?=\s+\p{Lu}))/uy;
/** Where the name that begins at `from` ends: "City of Salem", "R. Alvarez", "Harbor Summit & Co". */
function nameEnd(step: string, from: number): number {
  let end = from;
  for (let words = 0; words < NAME_WORDS; words++) {
    NAME_WORD.lastIndex = end;
    const word = NAME_WORD.exec(step);
    if (!word || !words && !word[1]) break;
    end = NAME_WORD.lastIndex;
    // "Acme Corp." ends a sentence, "R." and "St." do not. Round LM-C378: nor does "Hon.": two judges were two of every step they signed.
    if (/.{3}\.$/.test(word[1] ?? "") && !TITLE.test(word[1]!)) return end - 1;
  }
  return end;
}
const TITLE = /^(?:hon|prof|capt|insp|supt|sgt|cmdr|magistrate|mrs|rev|atty|dipl|mag)\.$/i;
/** Round LM-C378: who signed what a text tells of: "ORDER granting 4 Motion. Signed by Hon. P. Singh on 3/4/2026. Case terminated." is the order, whoever signed it. */
const SIGNED = /(?<=\S)[.;,]?\s+(?:(?:electronically|digitally)\s+)?(?:signed|so ordered|unterzeichnet|gezeichnet)\s+(?:by|von)\s+(?=\p{Lu})/iu;
function withoutSignature(text: string): string {
  const found = SIGNED.exec(text);
  if (!found) return text;
  const from = found.index + found[0].length, end = nameEnd(text, from), rest = text.slice(end).replace(/^\s*(?:on|am)\s+\d[\d/.-]*/i, "").replace(/^[\s.;,]+/, "");
  return end === from ? text : `${text.slice(0, found.index)}${rest ? `. ${rest}` : ""}`;
}
/** A text without the "RE:" ahead of it and who signed it. */
const said = (text: string) => withoutSignature(text.trim().replace(REPLY, "") || text.trim());
/** The place a name stands at: how the text begins, and the words before it. */
const placeOf = (step: string, lead: RegExpExecArray) => { const words = step.slice(0, lead.index).trim().split(/\s+/); return [...words.slice(0, 2), ...words.slice(-2), lead[1].toLowerCase()].join(" "); };

/** "Apex Freight Co." is "Apex Freight Co" where a sentence ends with it. */
const bareName = (name: string) => name.replace(/\.$/, "");
interface Names { known: ReadonlySet<string>; places: ReadonlySet<string>; /** Round LM-C330: only names at these places are left out. */ only?: ReadonlySet<string> }
/**
 * Round LM-C221: the names in steps that are still too many. A court's docket says "COMPLAINT against Hall, filed by Garcia",
 * "SUMMONS issued as to Hall", "MOTION to Dismiss by Hall": the parties are others in every case and stand in several places,
 * so no text differs from another in one word only, and 2,900 entries were 1,281 steps. A name stands behind "by" and at
 * another place too ("Dismiss" and "Compel" never stand behind "by"); where many of them stand, any may.
 */
function namesAmong(steps: ReadonlySet<string>, fewest = 1): Names {
  const behind = new Map<string, { by: boolean; places: Set<string> }>();
  for (const step of steps) for (const lead of step.matchAll(LEADS)) {
    const from = lead.index + lead[0].length, name = bareName(step.slice(from, nameEnd(step, from)));
    if (name.length < 2) continue;
    const found = behind.get(name) ?? { by: false, places: new Set<string>() };
    if (LEADS_BY.test(lead[1])) found.by = true;
    found.places.add(placeOf(step, lead));
    behind.set(name, found);
  }
  const known = new Set([...behind].filter(([, { by, places }]) => by && places.size > 1).map(([name]) => name)), at = new Map<string, { names: number; known: number }>();
  for (const [name, { places }] of behind) for (const place of places) { const count = at.get(place) ?? { names: 0, known: 0 }; count.names++; if (known.has(name)) count.known++; at.set(place, count); }
  return { known, places: new Set([...at].filter(([place, { names, known: sure }]) => names >= MANY_NAMES && (sure >= names * 0.3 || LEADS_BY.test(place.slice(place.lastIndexOf(" ") + 1)))).map(([place]) => place)),
    ...(fewest > 1 ? { only: new Set([...at].filter(([, { names }]) => names >= fewest).map(([place]) => place)) } : {}) };
}
/** Whether a name standing there is one to leave out. */
const isName = ({ known, places, only }: Names, name: string, place: string): boolean => (known.has(bareName(name)) || places.has(place)) && (!only || only.has(place));
/** What a text says in brackets at its end: "(Attachments: # 1 Exhibit A)(Rogers, James) (Entered: 08/31/2025)". */
const ASIDE = /(?:\s*\([^()]*\)[\s.]*)+$/;
const plainText = (text: string) => { const own = said(text); return own.replace(ASIDE, "") || own; };
interface NamedReading { varying: ReadonlySet<string>; names: Names }
function namedReading(texts: Iterable<string>, fewest = 1): NamedReading {
  const said = new Set([...texts].map((text) => stepOf(plainText(text)))), names = namesAmong(said, fewest), without = withoutNames(names);
  return { varying: varyingSteps([...said].map(without).filter(Boolean)), names };
}
/** Each text without these names, and without what it ends with in brackets. */
function unnamed({ varying, names }: NamedReading): (text: string) => string {
  const without = withoutNames(names), merged = mergedBy(varying);
  return (text) => { const step = without(stepOf(plainText(text))); return ((step && merged(step).step) || plainText(text)).replace(BEGINS_VARYING, ""); };
}
/** Round LM-C330: whom and what a text names there, each once ("Finance Committee"). */
function namesIn(names: Names): (text: string) => string {
  return (text) => {
    const step = stepOf(plainText(text)), found = new Set<string>();
    for (const lead of step.matchAll(LEADS)) { const from = lead.index + lead[0].length, name = bareName(step.slice(from, nameEnd(step, from))); if (name && isName(names, name, placeOf(step, lead))) found.add(name); }
    return [...found].join(", ");
  };
}
function withoutNames(names: Names): (step: string) => string {
  return (step) => {
    let out = "", at = 0;
    for (const lead of step.matchAll(LEADS)) {
      if (lead.index < at) continue;
      const from = lead.index + lead[0].length;
      let end = nameEnd(step, from);
      if (end === from || !isName(names, step.slice(from, end), placeOf(step, lead))) continue;
      // The point of "Corp." goes with it where the sentence goes on, and so does whoever else is named: "by Acme Corp., Delta LLC and John Hall".
      const abbreviated = () => { if (/^\.(?=[,.]|\s+(?:\p{Ll}|…))/u.test(step.slice(end, end + 9))) end++; };
      abbreviated();
      for (let more = NAME_AND.exec(step.slice(end)); more; more = NAME_AND.exec(step.slice(end))) { const next = end + more[0].length; end = Math.max(next, nameEnd(step, next)); abbreviated(); }
      out += `${step.slice(at, lead.index)}${lead[1]} ${WHO}`; at = end;
    }
    // "Order denied. Signed by …" is "Order denied", "Summons issued as to …" is "Summons issued".
    // "… Hall served on 03/04" begins a sentence with one.
    const left = `${out}${step.slice(at)}`.replace(/(?<=[.;]\s+)\p{Lu}[^.;]*/gu, (sentence) => { const end = nameEnd(sentence, 0); return names.known.has(bareName(sentence.slice(0, end))) ? `${WHO}${sentence.slice(end)}` : sentence; });
    return left.replace(new RegExp(`(?:[,;.]?\\s+(?:(?:signed|filed|entered|submitted|as)\\s+)*(?:${BY}|${TOWARDS})\\s+…[…\\s.,;]*)+$`, "iu"), "").replace(/(?:\s*[,;.]\s*(?:signed|filed|entered|submitted)|\s+as)+$/i, "").replace(/…(?:[\s.,;]*…)+/g, WHO).replace(/…\.(?=\s+\p{Ll})/gu, WHO).trim() || step;
  };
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

const BEGINS_VARYING = /^…[\s:;,.\-–]*(?=\p{L}{2})/u;
/** Each text without its changing values, learned from `texts`; as it is where nothing would be left. */
const stepsOf = (texts: Iterable<string>): (text: string) => string => stepsBy(varyingAmong(texts));
const varyingAmong = (texts: Iterable<string>) => varyingSteps([...texts].map((text) => stepOf(said(text))).filter(Boolean));
function stepsBy(varying: ReadonlySet<string>): (text: string) => string {
  const merged = mergedBy(varying);
  // The number a text begins with ("SHOP-224: fix typo") leaves nothing behind.
  return (text) => { const own = said(text), step = stepOf(own); return ((step && merged(step).step) || own).replace(BEGINS_VARYING, ""); };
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

/** Rows whose text names what another column holds, how many different values they name at least, and the part of the texts that begin so which must do it. */
const NAMING_ROWS = 10, NAMING_PART = 0.05, NAMED_VALUES = 3, SAME_ROW = 0.95;
const TO_IT = new RegExp(`\\s+(?:${TOWARDS}|${BY})\\s+…$`, "iu");
/** The text without a value it ends with ("Assigned to Dry Walls Ltd": "Assigned"), null for one that does not. */
function withoutEnd(text: string, value: string): string | null {
  const left = text.trim().endsWith(value.trim()) ? withoutPerson(text, value) : null;
  return left !== null && TO_IT.test(left) ? left.replace(TO_IT, "") : null;
}
/**
 * Round LM-C322: the texts of a table some of which end with what another column of their own row holds: a site's list of defects says "Assigned to Dry Walls
 * Ltd" beside the subcontractor, and the usual way was "Created → Assigned to Brook Plumbing → …", 24% of the cases, as each of four firms made a step of its
 * own. Only where all texts that begin so name the value of their row: one handed on to somebody else says something the column does not.
 */
function textsNamingColumn(names: readonly string[], rows: readonly string[][]): { index: number; who: number } | null {
  const step = guessCsvRoles(names, rows).activityColumn, index = names.indexOf(step ?? "");
  if (index < 0 || rows.length < 20) return null;
  const who = names.findIndex((_, at) => {
    if (at === index) return false;
    const named = new Map<string, { rows: number; values: Set<string> }>();
    for (const row of rows) { const left = withoutEnd(row[index] ?? "", row[at] ?? ""); if (left === null) continue; const own = named.get(left) ?? { rows: 0, values: new Set<string>() }; own.rows++; own.values.add(row[at].trim()); named.set(left, own); }
    const told = [...named].filter(([, { rows: count, values }]) => count >= Math.max(NAMING_ROWS, NAMING_PART * rows.length) && values.size >= NAMED_VALUES);
    return told.length > 0 && told.every(([left, { rows: count }]) => { const begin = new RegExp(`^${left.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+(?:${TOWARDS}|${BY})\\s`, "iu"); return count >= SAME_ROW * rows.filter((row) => begin.test((row[index] ?? "").trim())).length; });
  });
  return who < 0 ? null : { index, who };
}

const read = new WeakMap<File, StepTexts>();
export function keepStepTexts(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** The column of steps made from a file's texts, and the column of the texts. */
export const stepTexts = (file: File | null | undefined): StepTexts | undefined => file ? read.get(file) : undefined;

/** The table with a column of its texts without the persons they name, or null where that leaves too many. */
async function fileWithoutPersons(file: File, delimiter: string, names: readonly string[], { index, who }: { index: number; who: number }, without = withoutPerson): Promise<File | null> {
  const texts = new Set<string>(), persons = new Map<string, Set<string>>();
  await forEachPieceOf(file, (text) => { for (const record of csvRecords(text, false, Number.POSITIVE_INFINITY).slice(1)) {
    if (texts.size > 20_000) return;
    const values = csvHeaderNames(record, delimiter), said = (values[index] ?? "").trim(), left = without(said, values[who] ?? "");
    if (said) texts.add(said);
    if (left) persons.set(left, (persons.get(left) ?? new Set()).add(values[who].trim()));
  } });
  // "Triggered through the API." names no person: nothing but the one value ever stands there.
  const step = (text: string, person: string) => { const left = without(text, person); return left && persons.get(left)!.size > 1 ? left : text; };
  const kinds = new Set<string>();
  // Round LM-C359: read so before, as of a table whose dates were made its steps since.
  if (names[index + 1] === `${names[index].trim()} (step)`) return null;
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
  if (!example || texts.size > 20_000 || kinds.size < 2 || kinds.size > MOST_STEPS || (without === withoutPerson ? kinds.size * 2 > texts.size : texts.size - kinds.size < NAMED_VALUES - 1)) return null;
  read.set(written, { index, name: names[index].trim(), column, texts: texts.size, steps: kinds.size, example, ...(without === withoutPerson ? { persons: true as const } : { of: names[who].trim() }) });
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

/** Round LM-C317: the different texts of a whole file's column. */
export async function differentTexts(file: File, delimiter: string, index: number): Promise<string[]> {
  const texts = new Set<string>();
  await eachPieceBy(file, textsJob, { delimiter, index }, (found) => { for (const text of found) if (texts.size < MOST_TEXTS) texts.add(text); });
  texts.delete("");
  return [...texts];
}

/** Round OP: the different texts of a column, and how many rows have each. */
const countedTextsJob = tableJob("counted texts", ({ delimiter, index }: { delimiter: string; index: number }) => (piece) => {
  const texts = new Map<string, number>(), records = new CellRows(piece, delimiter, [index]);
  records.next();
  while (records.next()) {
    const text = (records.cell(0) ?? "").trim(), known = texts.get(text);
    if (known !== undefined || texts.size < MOST_TEXTS) texts.set(text, (known ?? 0) + 1);
  }
  return [[...texts.keys()], Int32Array.from(texts.values())] as const;
});
/** The column of a table's steps where these are addresses of pages, most of them different ones. */
function pagesColumn(names: readonly string[], rows: readonly string[][]): number {
  const step = names.indexOf(guessCsvRoles(names, rows).activityColumn ?? "");
  if (step < 0) return -1;
  const values = rows.map((row) => (row[step] ?? "").trim()).filter(Boolean);
  return values.length >= 20 && arePages(values) && new Set(values).size >= Math.min(MANY_TEXTS, values.length * 0.2) ? step : -1;
}
/** How the addresses in a column are read, with the different ones; null where nothing changes in them, or too many are left. */
async function pagesReading(file: File, delimiter: string, index: number): Promise<{ reading: StepReading; texts: Set<string>; kinds: Set<string> } | null> {
  const rows = new Map<string, number>();
  await eachPieceBy(file, countedTextsJob, { delimiter, index }, ([found, counts]) => { for (let at = 0; at < found.length; at++) { const known = rows.get(found[at]); if (known !== undefined || rows.size < MOST_TEXTS) rows.set(found[at], (known ?? 0) + counts[at]); } });
  rows.delete("");
  const pages = readPages(rows), step = pageStep(pages), texts = new Set(rows.keys()), kinds = new Set([...texts].map(step));
  return kinds.size < 2 || kinds.size > MOST_STEPS * 2 || kinds.size * 2 > texts.size ? null : { reading: { varying: new Set(), mail: false, first: [], pages }, texts, kinds };
}

/** Names a place has at least for a step to be read without them, and the part of the steps that may be left. */
const NAMED_AT = 3, FEWER_STEPS = 2 / 3;
/** How a column's texts are read: what changes in them, whether they are subjects of mails, and some that tell what they are about. */
interface StepReading { varying: ReadonlySet<string>; /** Round LM-C221: the people and firms they name. */ names?: Names; mail: boolean; first: readonly string[]; /** Round OP: how addresses of pages are read. */ pages?: PagesRead; /** Round LM-C333: the step and the place of each text that names one. */ places?: ReadonlyMap<string, readonly [string, string]> }
function stepReader({ varying, names, mail, first, pages, places }: StepReading) {
  if (places) return { about: null, named: (text: string) => places.get(text.trim())?.[1] ?? "", steps: (text: string) => places.get(text.trim())?.[0] ?? text.trim() };
  if (pages) return { about: null, named: null, steps: eachOnce(pageStep(pages)) };
  // "Order … received" of a mail about order 4711 is what was done with it.
  const about = aboutTexts(first), told = names ? unnamed({ varying, names }) : stepsBy(varying);
  return { about, named: names?.only ? namesIn(names) : null, steps: eachOnce(about && mail ? (text: string) => told(text).replace(/^\p{L}+\.? …[\s:,–-]*(?=\p{L}{3})/u, "") : told) };
}
const stepColumnsJob = tableJob("step columns", ({ delimiter, index, column, aboutColumn, namedColumn, reading }: { delimiter: string; index: number; column: string; aboutColumn: string; namedColumn: string; reading: StepReading }) => {
  const { about, named, steps } = stepReader(reading);
  // Round NE: both of a text are looked up as one.
  const added = eachOnce((said: string) => [said.trim() ? steps(said) : "", ...(about ? [about(said)] : []), ...(named ? [named(said)] : [])]);
  return (piece) => {
    const records = new CellRows(piece, delimiter, [index]);
    while (records.next()) {
      if (records.index > 0 && records.single) records.keep();
      else records.insert(records.index === 0 ? [column, ...(about ? [aboutColumn] : []), ...(named ? [namedColumn] : [])] : added(records.cell(0) ?? ""));
    }
    return records.written();
  };
});

/** Round LM-C333: the table with the few places that its steps name in a column of their own, or null. */
async function fileWithPlacesApart(file: File, delimiter: string, names: readonly string[], rows: readonly string[][]): Promise<File | null> {
  // Read again once its date and time are joined, the table has them already.
  if (names.some((name) => /\((?:step|place)(?: \d+)?\)$/.test(name))) return null;
  const { activityColumn, caseColumn } = guessCsvRoles(names, rows), step = names.indexOf(activityColumn ?? ""), id = names.indexOf(caseColumn ?? "");
  // The first rows say whether there are any, so that not every table is read to its end.
  if (step < 0 || id < 0 || !placesInTexts(new Set(rows.map((row) => (row[step] ?? "").trim()).filter(Boolean)), names, rows, { id, step })) return null;
  const texts = new Set(await differentTexts(file, delimiter, step)), places = placesInTexts(texts, names, rows, { id, step });
  return places && withStepColumn(file, delimiter, names, step, { reading: { varying: new Set(), mail: false, first: [], places }, texts, kinds: new Set([...texts].map((text) => places.get(text)?.[0] ?? text)) });
}

/** Whether the columns are an event log's own, "Case ID" and "Activity", with activities that come back. */
function namesItsSteps(names: readonly string[], rows: ReadonlyArray<readonly string[]>): boolean {
  const at = (pattern: RegExp) => names.findIndex((name) => pattern.test(name.trim())), activity = at(/^(activity|concept:name)$/i);
  if (activity < 0 || at(/^(case[ _-]?id|case:concept:name)$/i) < 0) return false;
  const said = rows.map((row) => (row[activity] ?? "").trim()).filter(Boolean), different = new Set(said).size;
  return different > 1 && different * 3 <= said.length;
}

/** Where in a file further rows are looked at, and how much of it. */
const LATER_AT = 0.6, LATER_BYTES = 1 << 16;
/** Some rows of the second half of a table: whole ones, with as many cells as it has columns. */
async function laterRows(file: File, delimiter: string, width: number): Promise<string[][]> {
  const from = Math.floor(file.size * LATER_AT), text = await file.slice(from, from + LATER_BYTES).text(), start = text.indexOf("\n") + 1;
  return start ? csvRecords(text.slice(start), from + LATER_BYTES < file.size, SAMPLE_ROWS).map((record) => csvHeaderNames(record, delimiter)).filter((row) => row.length === width) : [];
}

/**
 * Round LM-C336: whether a column's sentences say again what the change on their row was: "Hana Mori changed "Status" from "rev" to "apr" on Shot SQ040_4980"
 * beside its old and its new value. Its steps were "Hana Mori changed … from … to …", which told who did it a second time.
 */
function tellsChanges(names: readonly string[], rows: readonly string[][], index: number): boolean {
  // By the old value alone: the new one stands under its field's name once the history is read as one of changes.
  const old = names.findIndex(oldValueColumn), told = old < 0 || old === index ? [] : rows.filter((row) => (row[old] ?? "").trim() && (row[index] ?? "").trim());
  return told.length >= 20 && told.filter((row) => row[index].includes(row[old].trim())).length >= told.length * 0.9;
}

/** The table with a column of its texts' steps beside them, or null for one whose texts are steps as they are. */
export async function fileWithStepTexts(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, SAMPLE_ROWS), delimiter = delimiterForHeader(file.name, header, lines) ?? ",";
  const names = csvHeaderNames(header, delimiter), rows = lines.map((row) => csvHeaderNames(row, delimiter));
  // Round LM-C228: a log that names its cases and activities has its steps; an issue's subject beside them is no step.
  // Round LM-C325: nor is an envelope's beside whoever has to sign it.
  if (namesItsSteps(names, rows) || names.includes(MESSAGE_COLUMN) || signerRoles(names, rows)) return null;
  const pagesAt = pagesColumn(names, rows), found = pagesAt < 0 ? null : await pagesReading(file, delimiter, pagesAt);
  if (found) return withStepColumn(file, delimiter, names, pagesAt, found);
  const textsAt = (looked: readonly string[][]) => names.findIndex((name, at) => tellsSteps(name, looked.map((row) => (row[at] ?? "").trim()).filter(Boolean)));
  // Round LM-C315: a file sorted by time begins with the first steps of its cases, which say little: a parliament's bills are introduced and
  // read first; "passed House, Ayes 72, Nays 4" comes thousands of rows on, and each count of votes was a step of its own.
  let index = textsAt(rows);
  if (index < 0 && (truncated || lines.length >= SAMPLE_ROWS)) index = textsAt(await laterRows(file, delimiter, names.length));
  if (index < 0) { const naming = textsNaming(names, rows); const byPerson = naming && await fileWithoutPersons(file, delimiter, names, naming); if (byPerson) return byPerson;
    const placed = await fileWithPlacesApart(file, delimiter, names, rows); if (placed) return placed;
    const beside = textsNamingColumn(names, rows); return beside && await fileWithoutPersons(file, delimiter, names, beside, withoutEnd); }
  if (shortBeside(names, rows, index)) return null;
  if (tellsChanges(names, rows, index)) return null;
  // Every text decides what changes: a value may come back on the first rows only.
  const texts = new Set<string>();
  await eachPieceBy(file, textsJob, { delimiter, index }, (found) => {
    for (const text of found) { if (texts.size >= MOST_TEXTS) break; texts.add(text); }
    return texts.size < MOST_TEXTS;
  });
  texts.delete("");
  let reading: StepReading = { varying: varyingAmong(texts), mail: REPLY_OF.test(plain(names[index])), first: rows.map((row) => (row[index] ?? "").trim()).filter(Boolean) };
  let { steps } = stepReader(reading), kinds = new Set([...texts].map(steps));
  const tooMany = () => kinds.size > MOST_STEPS * 2 || kinds.size * 3 > texts.size;
  if (tooMany()) {
    reading = { ...reading, ...namedReading(texts) };
    ({ steps } = stepReader(reading)); kinds = new Set([...texts].map(steps));
    if (tooMany()) return null;
  } else {
    // Round LM-C330: names that are not too many still part one step in several: 420 bills were "Introduced by" one of eight members and "Referred to" one of
    // four committees, which made 200 ways of them and said nowhere that one committee sits on its bills. They stand in a column of their own.
    const without: StepReading = { ...reading, ...namedReading(texts, NAMED_AT) }, fewer = new Set([...texts].map(stepReader(without).steps));
    if (fewer.size > 1 && fewer.size <= FEWER_STEPS * kinds.size) { reading = without; kinds = fewer; }
  }
  return withStepColumn(file, delimiter, names, index, { reading, texts, kinds });
}

/** The table with the steps its texts are read as in a column beside them; null where they are the texts as they are. */
async function withStepColumn(file: File, delimiter: string, names: readonly string[], index: number, { reading, texts, kinds }: { reading: StepReading; texts: ReadonlySet<string>; kinds: ReadonlySet<string> }): Promise<File | null> {
  const { about, named, steps } = stepReader(reading);
  // Round LM-C359: read so before, as of a table whose dates were made its steps since.
  if (names[index + 1] === `${names[index].trim()} (step)`) return null;
  let column = `${names[index].trim()} (step)`;
  for (let n = 2; names.includes(column); n++) column = `${names[index].trim()} (step ${n})`;
  let aboutColumn = `${names[index].trim()} (id)`;
  for (let n = 2; names.includes(aboutColumn); n++) aboutColumn = `${names[index].trim()} (id ${n})`;
  const what = reading.places ? "place" : "name";
  let namedColumn = `${names[index].trim()} (${what})`;
  for (let n = 2; names.includes(namedColumn); n++) namedColumn = `${names[index].trim()} (${what} ${n})`;
  const changed = [...texts].find((text) => steps(text) !== text);
  if (changed === undefined) return null;
  const written = await fileRewrittenBy(file, stepColumnsJob, { delimiter, index, column, aboutColumn, namedColumn, reading });
  read.set(written, { index, name: names[index].trim(), column, ...(about ? { about: aboutColumn } : {}), ...(named ? { named: namedColumn } : {}), texts: texts.size, steps: kinds.size, example: [changed, steps(changed)], ...(reading.pages ? { pages: true as const } : {}) });
  return written;
}

/** What is said of a table read so, or null. */
export function stepTextsText(file: File | null | undefined): string | null {
  const found = stepTexts(file);
  if (!found) return null;
  const short = (text: string) => text.length > 90 ? `${text.slice(0, 89)}…` : text;
  if (found.pages) return `The ${found.texts.toLocaleString("en-US")} different addresses in “${found.name}” are of ${found.steps} kinds of page. “${found.column}” holds them without the numbers, names and searches that change in them: “${short(found.example[0])}” is “${short(found.example[1])}”.`;
  if (found.of) return `Some texts in “${found.name}” end with the “${found.of}” of their row, which made one step several. “${found.column}” holds them without it: “${short(found.example[0])}” is “${short(found.example[1])}”.`;
  return `The ${found.texts.toLocaleString("en-US")} different texts in “${found.name}” say ${found.steps} kind${found.steps === 1 ? "" : "s"} of step ${found.persons ? "and who did each" : "with changing values in them"}. “${found.column}” holds them without the ${found.persons ? "names" : "values"}: “${short(found.example[0])}” is “${short(found.example[1])}”.${found.about ? ` “${found.about}” holds the number most of them name.` : ""}${found.named ? ` “${found.named}” holds who or what they name.` : ""}`;
}
