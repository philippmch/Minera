// Round LM-C321: codes that say by how they begin what they are, as a column of their own.
//
//   Warennummer 85171200, 85423190, 84713000      Diagnosis J18.9, J44.1, I21.4      Zip 10453, 10458, 11201
//
// Of a customs agent's 600 declarations a third of those for chapter 85 were inspected and 4% of the others, and nothing said so: each of 500
// goods codes stands alone, as each diagnosis, postal code or account does. What the first digits stand for is the same everywhere such
// codes are used, so they stand beside the code ("85…") and are found, filtered and compared like any other column.
import { csvDataRows, csvHeaderLine, csvHeaderNames, delimiterForHeader } from "./app-logic";
import { CellRows } from "./csv-cells";
import { rowsAcross } from "./rows-across";
import { tableJob } from "./table-jobs";
import { fileRewrittenBy } from "./table-work";

const words = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\d]+/gu, " ").trim().toLowerCase();
const named = (list: string) => new RegExp(`(?:^| )(?:${list})(?: |$)`);
/** The names of columns whose codes are built so. Not every number: a customer's, an order's or a telephone's says nothing by its first digits. */
const POSTAL = named("zip|zip ?code|zip ?5|post(?:al)? ?code|plz|postleitzahl|code postal|codigo postal|codice postale|postnummer|cap");
const GOODS = named("hs|hs ?code|hts|htsus|taric|tariff(?: (?:code|no|number|heading))?|commodity ?(?:code|number)|harmoni[sz]ed ?(?:code|system)?|cn ?code|customs code|warennummer|warentarifnummer|zolltarifnummer|statistische warennummer|code sh|partida arancelaria|goederencode|stawn|cpv|cpv ?codes?|unspsc|naics|naics ?code|sic ?code|nace|nace ?code");
const DIAGNOSIS = named("icd|icd ?(?:9|10|11)?(?: (?:cm|gm))?(?: ?code)?|(?:\\w+ )?diagnos[ei]s?(?: ?codes?)?|(?:principal|primary|main|admission|discharge) dx|dx|dx ?code|hauptdiagnose|diagnostic|diagnostico|diagnosi|cie ?10");
const ACCOUNT = named("g l account|gl ?account|gl ?code|general ledger account|hkont|saknr|sachkonto|kostenart|cost element|kostenstelle|kostl|cost cent(?:er|re)|konto|compte|cuenta contable|grootboekrekening");

/** Round LM-C327: a place by its letter: the stands "C1" to "C24" lie on one pier, the bins "A-12-03" in one aisle. Told one by one, four of 72 stands had a wait of 10 minutes, the others 3, where all of pier C have. */
const PLACE = named("(?:\\w+ )?(?:stands?|gates?|bays?|bins?|slots?|aisles?|shelf|rack|room|berth|dock|desk|stall|pitch|cell|bed)(?: ?(?:no|nr|number|id|code|location|name))?|(?:storage|bin|shelf|rack|warehouse|pick(?:ing)?|putaway|stock) ?(?:location|position|place|bin)|lgpla|(?:source|destination) (?:location|bin)|(?:stell|lager|park|liege) ?platz|regal|tor|raum|zimmer|emplacement|quai|salle|chambre|ubicacion|muelle|posizione|stanza|locatie|magazijnlocatie");
/** An airline by the first two signs of its flights. */
const FLIGHT = named("flight|flight ?(?:no|nr|number|id|code)|flug|flugnummer|flugnr|vuelo|vol|volo|vlucht|vluchtnummer");
/** How a column's codes are cut: digits of one length (with the zeros a spreadsheet took from them), the three signs of a diagnosis, or the letters of a British postcode or of a place, and the two signs of an airline. */
export interface CodeGroup { at: number; kind: "digits" | "signs" | "letters" | "place" | "flight"; first: number; length?: number }

const DIGITS = /^\d{4,10}(?:\.0)?$/, ICD = /^[A-TV-Z]\d[\dA-Z](?:\.?[\dA-Z]{1,4})?$/i, BRITISH = /^[A-Z]{1,2}\d[\dA-Z]? ?\d[A-Z]{2}$/i;
const PLACED = /^([A-Z]{1,3})[-. ]?\d{1,4}(?:[-./ ]?(?:\d{1,4}|[A-Z]))*$/i, FLOWN = /^([A-Z]{2}|[A-Z]\d|\d[A-Z]) ?\d{1,4}[A-Z]?(?:$|[/ ])/i;
const NOTHING = /^(?:n\/?a|null|none|nan|unknown|unbekannt|-+|\?)?$/i;
/** Rows a table has at least with such a code, how many different ones, how many groups at most and how many codes each has at least on average. */
const ROWS = 30, CODES = 15, PLACES = 8, MOST_GROUPS = 25, EACH = 3, MOST_COLUMNS = 3;
/** The part of the codes that must be written as such, and of those the part that must have the same length. */
const WRITTEN = 0.9, SAME_LENGTH = 0.8;

export const groupColumn = (name: string): string => `${name.trim()} group`;
/** A column made here: its values say nothing of which case or step a row is of. */
export const isGroupColumn = (name: string, names: readonly string[]): boolean => name.endsWith(" group") && names.some((other) => groupColumn(other) === name);

/** The beginning of a code; empty for a cell that is none. */
export function codeGroup(cell: string, { kind, first, length = 0 }: Pick<CodeGroup, "kind" | "first" | "length">): string {
  const text = cell.trim().toUpperCase();
  if (kind === "letters") return BRITISH.test(text) ? `${/^[A-Z]+/.exec(text)![0]}…` : "";
  if (kind === "place" || kind === "flight") { const begins = (kind === "place" ? PLACED : FLOWN).exec(text)?.[1]; return begins ? `${begins}…` : ""; }
  if (kind === "signs") return ICD.test(text) ? `${text.slice(0, first)}…` : "";
  if (!DIGITS.test(text)) return "";
  const digits = text.replace(/\.0$/, ""), whole = digits.length === length - 1 ? `0${digits}` : digits;
  return whole.length === length ? `${whole.slice(0, first)}…` : "";
}

/** Whether a column is called for such codes: only then more of a table is looked at than its first rows. */
const codesNamed = (name: string) => { const own = words(name); return [POSTAL, GOODS, DIAGNOSIS, ACCOUNT, PLACE, FLIGHT].some((names) => names.test(own)); };

/** The columns with such codes, and how each is grouped: by as many signs as leave a few codes in each group. */
export function codeGroups(names: readonly string[], rows: readonly (readonly string[])[]): CodeGroup[] {
  return names.flatMap((name, at): CodeGroup[] => {
    const own = words(name), postal = POSTAL.test(own), goods = GOODS.test(own), diagnosis = DIAGNOSIS.test(own), place = PLACE.test(own), flight = FLIGHT.test(own);
    if (!postal && !goods && !diagnosis && !place && !flight && !ACCOUNT.test(own) || names.includes(groupColumn(name))) return [];
    const cells = rows.map((row) => (row[at] ?? "").trim()).filter((cell) => !NOTHING.test(cell)), codes = new Set(cells);
    if (cells.length < ROWS || codes.size < (place ? PLACES : CODES)) return [];
    const most = (test: RegExp) => cells.filter((cell) => test.test(cell)).length >= WRITTEN * cells.length;
    const tries: Omit<CodeGroup, "at">[] = [];
    if (postal && most(BRITISH)) tries.push({ kind: "letters", first: 2 });
    else if (diagnosis && most(ICD)) tries.push({ kind: "signs", first: 3 }, { kind: "signs", first: 1 });
    else if (place || flight) { const kind = place ? "place" as const : "flight" as const; if (most(place ? PLACED : FLOWN)) tries.push({ kind, first: 0 }); }
    else if (!diagnosis && most(DIGITS)) {
      const lengths = cells.filter((cell) => DIGITS.test(cell)).map((cell) => cell.replace(/\.0$/, "").length), length = Math.max(...lengths);
      if (lengths.filter((own) => own === length).length < SAME_LENGTH * lengths.length || lengths.some((own) => own < length - 1)) return [];
      // The chapter of goods; elsewhere as much as still brings codes together.
      for (let first = goods ? 2 : length - 1; first > (goods ? 1 : 0); first--) tries.push({ kind: "digits", first, length });
    }
    const found = tries.find((group) => { const groups = new Set([...codes].map((code) => codeGroup(code, group))); groups.delete(""); return groups.size > 1 && groups.size <= MOST_GROUPS && codes.size >= EACH * groups.size; });
    return found ? [{ at, ...found }] : [];
  }).slice(0, MOST_COLUMNS);
}

const read = new WeakMap<File, string>();
export function keepCodeGroups(from: File, to: File): void { const found = read.get(from); if (found) read.set(to, found); }
/** What is said of a table read so, or null. */
export const codeGroupsText = (file: File | null | undefined): string | null => (file && read.get(file)) ?? null;

const groupsJob = tableJob("code groups", ({ delimiter, groups, width }: { delimiter: string; groups: readonly CodeGroup[]; width: number }) => (text) => {
  const at = groups.map((group) => group.at), order = [...new Set([...at, width - 1])].sort((a, b) => a - b), rows = new CellRows(text, delimiter, order), last = order.indexOf(width - 1);
  const cell = (index: number) => rows.cell(order.indexOf(at[index])) ?? "";
  while (rows.next()) {
    if (rows.index === 0) { rows.insert(at.map((_, index) => groupColumn(cell(index)))); continue; }
    const own = groups.map((group, index) => codeGroup(cell(index), group));
    // A remark between the rows stays as it is; a row that goes on past the header keeps its cells in their places.
    if (rows.single && width > 1 || rows.cell(last) === undefined && !own.some(Boolean)) rows.keep(); else rows.insert(own);
  }
  return rows.written();
});

/** The table with a column for how its codes begin; null for one that has none. */
export async function fileWithCodeGroups(file: File, sample: string, truncated: boolean): Promise<File | null> {
  const header = csvHeaderLine(sample);
  if (!header) return null;
  const lines = csvDataRows(sample, truncated, 400), delimiter = delimiterForHeader(file.name, header, lines) ?? ",", names = csvHeaderNames(header, delimiter);
  if (!names.some(codesNamed)) return null;
  // Round LM-C322: a table sorted by its codes has one chapter in its first rows: those from all over it are asked.
  const groups = codeGroups(names, [...lines.map((line) => csvHeaderNames(line, delimiter)), ...lines.length < 400 && !truncated ? [] : await rowsAcross(file, delimiter, names.length)]);
  if (!groups.length) return null;
  const written = await fileRewrittenBy(file, groupsJob, { delimiter, groups, width: names.length }), columns = groups.map(({ at }) => `“${groupColumn(names[at])}”`);
  read.set(written, `${columns.join(" and ")} ${columns.length === 1 ? "is" : "are"} added: how each code begins, as codes that begin alike belong together.`);
  return written;
}
