// Round LM-C226: a list of codes beside tables that name them under many names.
//
// A hospital's data in the common model OMOP says everything by number: "visit_concept_id" 9201, "procedure_concept_id"
// 4336464, "gender_concept_id" 8532, and one list, concept.csv, has the words for all of them ("Inpatient Visit", "Coronary
// artery bypass graft"). No column is called "concept_id" alone, so the list was left out, or its own dates became the log. A
// column whose name ends with the name of such a list's key, and whose values the list holds, gets the words in place of the
// numbers here. A list called "d_labitems" says in the same way what each laboratory value was.
import { idText, keyColumns, tableStem, type KeyColumn, type ParsedTable } from "./lookup-join";
import { peopleList, whoseName } from "./people-tables";
import { keyWords, plainName } from "./table-calls";

const folded = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1_$2").toLowerCase().trim().replace(/[^a-z\d]+/g, "_");
/** A key of two words at least: "concept_id", "status_code", not a table's plain "id". */
const KEY = /^[a-z\d]+(?:_[a-z\d]+)*_(?:id|code|key|nr|no|number)$/;
const WORDS = /(?:^|_)(?:name|label|title|description|desc|text|bezeichnung|beschreibung|libelle|nombre|nome|naam)$/;
/** A list that says of itself that it is one of codes ("d_labitems", "lkp_status"). */
const LIST = /^(?:d|lkp|lookup|ref|codes?)_/;
const GROUP = /^(?:category|group|class|kind|type|kategorie|gruppe)$/;
/** The share of a column's numbers the list must hold; 0 stands for none. */
const HELD = 0.9;
/** The share of a list's rows with words of their own (a few stand twice in a hospital's list, an old number beside a new one). */
const OWN_WORDS = 0.8;
/** Different words at most to be read as steps. */
export const MOST_SAID = 30;

/** Rows a list with a plain "id" may have: the states, the places, the reasons a program keeps, not its customers. */
const SHORT = 200;
const PLAIN_ID = /^(?:id|code|key|nr)$/;

interface CodeList { key: KeyColumn; keyName: string; words: number }
/** The key of a table and its column of words, or null where it has none. */
function codeList(table: ParsedTable): CodeList | null {
  if (table.records) return null;
  const words = table.names.findIndex((name, at) => WORDS.test(folded(name)) && table.rows.filter((row) => /\p{L}{2}/u.test(row[at] ?? "")).length >= 0.8 * table.rows.length);
  // A log with an "event_id" and an "activity_name" says the same words again and again; a list says each once.
  if (words < 0 || new Set(table.rows.map((row) => (row[words] ?? "").trim())).size < OWN_WORDS * table.rows.length) return null;
  const key = keyColumns(table).find(({ index }) => index !== words && (KEY.test(folded(table.names[index])) || LIST.test(folded(table.name)) && /(?:id|code)$/.test(folded(table.names[index]))));
  if (key) return { key, keyName: table.names[key.index].trim(), words };
  // statuses.csv with "id" and "name", as the tables of a program are: "from_status_id" and "to_status_id" name its rows.
  const plain = table.rows.length > 1 && table.rows.length <= SHORT && !peopleList(table) ? keyColumns(table).find(({ index }) => index !== words && PLAIN_ID.test(folded(table.names[index]))) : undefined;
  const noun = plain ? folded((table.called ?? plainName(table.name)).replace(/^(?:d|lkp|lookup|ref|dim|dbo|public)[_.]/i, "")).replace(/ies$/, "y").replace(/(ss|us|x|ch|sh)es$/, "$1").replace(/([^sui])s$/, "$1") : "";
  return plain && /[a-z]{3}/.test(noun) ? { key: plain, keyName: `${noun}_${folded(table.names[plain.index])}`, words } : null;
}

/** Whether a table is such a list, `words` the column of its words: "concept_name" beside "concept_id" is no step that was done. */
export const listsCodes = (table: ParsedTable, words: string): boolean => { const list = codeList(table); return list !== null && table.names[list.words] === words; };

/**
 * Whether a table's column of codes says what each of its rows is, not what became of a case: "procedure_concept_id" of
 * procedure_occurrence, where another table (`others`: their columns) is the list with "concept_id".
 */
export function saysWhatRowsAre(table: string, column: string, others: readonly (readonly string[])[]): boolean {
  const said = folded(column);
  return others.some((names) => names.some((name) => { const key = folded(name); return KEY.test(key) && said.endsWith(`_${key}`) && tableStem(table).startsWith(said.slice(0, -key.length - 1).replace(/_/g, "")); }));
}

/** The column of words of a short list with a plain "id" and "name" and no other words, which says nothing by its own name once it stands in another table; else -1. */
export function bareWords(table: ParsedTable): number {
  const list = codeList(table);
  if (!list || !PLAIN_ID.test(folded(table.names[list.key.index])) || !/^(?:name|title|label|description)$/.test(folded(table.names[list.words]))) return -1;
  // A customer with a segment is more than a word for a number; an order of the states or the day each was made is not.
  const says = table.names.some((_, at) => at !== list.key.index && at !== list.words && table.rows.some((row) => /^[^\d]*\p{L}{2}/u.test((row[at] ?? "").trim())));
  return says ? -1 : list.words;
}

/** Whether nearly all of a column's numbers are in the list, and at least one is. */
function holds({ key }: CodeList, table: ParsedTable, at: number): boolean {
  let filled = 0, held = 0;
  for (const row of table.rows) { const id = idText(row[at]); if (!id || id === "0") continue; filled++; if (key.ids.has(id)) held++; }
  return held > 0 && held >= HELD * filled;
}

/** A list's words by its code, and which columns of the events hold such codes under names that end with its key's; null where none do. */
export function codesOfEvents(names: readonly string[], rows: readonly string[][], table: ParsedTable): { keyName: string; words: ReadonlyMap<string, string>; columns: number[] } | null {
  const list = codeList(table);
  if (!list) return null;
  const ending = `_${folded(list.keyName)}`, events: ParsedTable = { name: "", names: [...names], rows: rows as string[][] };
  const columns = names.flatMap((name, index) => keyWords(name).endsWith(ending) && keyWords(name).length > ending.length && holds(list, events, index) ? [index] : []);
  return columns.length ? { keyName: table.names[list.key.index].trim(), words: new Map([...list.key.ids].map(([id, row]) => [id, (table.rows[row][list.words] ?? "").trim() || id])), columns } : null;
}

/** The columns of numbers that hold the words of `list` instead. */
export interface NamedCodes { list: string; columns: string[] }

/** The tables with a list's words in place of its codes, those lists taken out, and in which columns the words stand. */
export function withNamesOfCodes(tables: readonly ParsedTable[]): { tables: ParsedTable[]; named: NamedCodes[] } {
  const named: NamedCodes[] = [];
  let out = [...tables];
  for (const table of tables) {
    const list = codeList(table);
    if (!list) continue;
    const ending = `_${folded(list.keyName)}`, word = (row: readonly string[], at: number) => { const id = idText(row[at]), found = list.key.ids.get(id); return found === undefined ? row[at] ?? "" : table.rows[found][list.words]?.trim() || id; };
    const columns: string[] = [];
    // "status_id" alone is joined with all that the list says of it (see planLookups).
    let several = false;
    const written = out.map((other) => {
      if (other === table || other.records) return other;
      const at = other.names.flatMap((name, index) => `_${keyWords(name)}`.endsWith(ending) && holds(list, other, index) ? [index] : []);
      if (!at.length) return other;
      several ||= at.some((index) => keyWords(other.names[index]).length > ending.length);
      const names = other.names.map((name, index) => { const words = whoseName(name); return at.includes(index) && !other.names.some((one, place) => place !== index && folded(one) === folded(words)) ? words : name; });
      columns.push(...at.map((index) => names[index].trim()));
      // "procedure_concept_id" of procedure_occurrence: what each row is.
      const own = at.find((index) => tableStem(other.name).startsWith(folded(other.names[index]).slice(0, -ending.length).replace(/_/g, "")));
      return { ...other, names, rows: other.rows.map((row) => { const copy = [...row]; for (const index of at) copy[index] = word(row, index); return copy; }), ...(own === undefined || other.said ? {} : { said: names[own] }) };
    });
    if (several) { out = written.filter((other) => other !== table); named.push({ list: table.name, columns: [...new Set(columns)] }); continue; }
    if (LIST.test(folded(table.name))) out = out.map((other) => other === table || other.said ? other : saidByList(other, table, list));
  }
  return { tables: named.length || out.some((table, at) => table !== tables[at]) ? out : [...tables], named };
}

/** A table whose rows name one of a list by the list's own key ("itemid" of the laboratory's values): with what each is, by its name, or by its group where there are many. */
function saidByList(table: ParsedTable, of: ParsedTable, list: CodeList): ParsedTable {
  const at = table.records ? -1 : table.names.findIndex((name) => folded(name) === folded(list.keyName));
  if (at < 0 || keyColumns(table).some(({ index }) => index === at) || !holds(list, table, at)) return table;
  const free = ["Kind", "What it is", "Kind (list)"].find((name) => !table.names.includes(name));
  for (const words of [list.words, of.names.findIndex((name) => GROUP.test(folded(name)))]) {
    if (words < 0 || !free) continue;
    const said = table.rows.map((row) => { const found = list.key.ids.get(idText(row[at])); return found === undefined ? "" : (of.rows[found][words] ?? "").trim(); });
    const kinds = new Set(said.filter(Boolean)).size;
    if (kinds > 1 && kinds <= MOST_SAID && said.filter(Boolean).length >= HELD * said.length) return { ...table, names: [...table.names, free], rows: table.rows.map((row, index) => [...table.names.map((_, place) => row[place] ?? ""), said[index]]), said: free };
  }
  return table;
}
