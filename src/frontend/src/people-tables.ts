// Round LM-C224: a list of people beside tables that name them by number.
//
// A helpdesk's comments say who wrote them by an "author_id", its tickets by an "assignee_id" and a "requester_id", and
// all three are numbers of users.csv. No column is called after that table, so it was left out as one that names nobody,
// the numbers were read as amounts ("author id of 250 or more"), and nobody had done a step. A column that is named for
// a person and holds the numbers of such a list is given the names here.
import { idText, keyColumns, namesTheKey, tableStem, type KeyColumn, type ParsedTable } from "./lookup-join";
import { personNamed } from "./csv-column-guess";
import { plainName, withoutKeyMark } from "./table-calls";

/** What a table of people is called, by its last word ("app_users.csv", "Mitarbeiter"). */
const PEOPLE = /(user|employee|staff|agent|person|people|member|operator|technician|clerk|doctor|nurse|physician|provider|caregiver|driver|mitarbeiter|benutzer|anwender|personal|personen|techniker|utilisateur|employe|usuario|empleado|utente|medewerker|gebruiker|contact|assignee|worker|profile)$/;
const ID = /^(id|key|nr|no|number|code|uuid|guid|nummer)$|^id[a-z]{3}|[a-z](id|nr|no|key|number|nummer|code)$/;
const WHOLE_NAME = /^(?:(?:full|display|real|user|employee|agent|staff|person|member|complete|voll|anzeige)[ _-]?)?name$|^(?:nom|nombre|nome|naam|navn|namn)$/i;
const FIRST = /^(?:first|given|fore|vor)[ _-]?name$/i, LAST = /^(?:last|family|sur|nach)[ _-]?name$/i, LOGIN = /^(?:login|username|user[ _-]?name|e-?mail)$/i;
/** Who else of a case is told by number, beside those a column of people is usually named for. */
const PART_IN_IT = /(^|[^a-z])(requester|requestor|submitter|reporter|creator|opener|caller|author|owner|assignee|approver|reviewer|creat(?:ed|or)|clos(?:ed|er)|updat(?:ed|er)|resolv(?:ed|er)|chang(?:ed|er)|sender|recipient|actor|manager|lead|supervisor)([^a-z]|$)/;
/** Rows of a table read to tell which of its columns name people. */
const SAMPLE_ROWS = 5000;
/** The share of a column's values the list must hold. */
const HELD = 0.9;

const folded = (name: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().trim();

export interface PeopleList { key: KeyColumn; keyName: string; names: ReadonlyMap<string, string>; /** The columns the names were read from. */ parts: readonly number[] }

const known = new WeakMap<ParsedTable, PeopleList | null>();
/** The people a table lists by a number of theirs, or null: its key and each one's name, two of one name told apart by their numbers. */
export function peopleList(table: ParsedTable): PeopleList | null {
  const found = known.get(table);
  if (found !== undefined) return found;
  const list = listed(table);
  known.set(table, list);
  return list;
}
function listed(table: ParsedTable): PeopleList | null {
  if (table.records || !PEOPLE.test(tableStem(plainName(table.name)))) return null;
  const key = keyColumns(table).find(({ index }) => ID.test(folded(table.names[index]).replace(/[^a-z0-9]/g, "")));
  if (!key) return null;
  const at = (said: RegExp) => table.names.findIndex((name, index) => index !== key.index && said.test(name.trim()));
  const whole = at(WHOLE_NAME), first = at(FIRST), last = at(LAST), login = at(LOGIN);
  const parts = whole >= 0 ? [whole] : first >= 0 && last >= 0 ? [first, last] : login >= 0 ? [login] : last >= 0 ? [last] : [];
  if (!parts.length) return null;
  const texts = table.rows.map((row) => parts.map((index) => (row[index] ?? "").trim()).filter(Boolean).join(" ")), times = new Map<string, number>();
  for (const text of texts) times.set(text, (times.get(text) ?? 0) + 1);
  const names = new Map<string, string>();
  for (const [id, row] of key.ids) { const text = texts[row]; if (text) names.set(id, times.get(text)! > 1 ? `${text} (${id})` : text); }
  return names.size > 1 && names.size >= key.ids.size * 0.5 ? { key, keyName: table.names[key.index].trim(), names, parts } : null;
}

/** What a column of people's numbers is called once it holds their names: "author" for "author_id", "Assignee" for "AssigneeId". */
export const whoseName = (column: string): string => withoutKeyMark(column).replace(/^(?:id[ _-]+|id(?=[A-Z][a-z]))/, "").replace(/([ _-]+(?:id|ID|key|nr|no|number|code|uuid)|(?<=[a-z])(?:Id|ID|Key|Nr|No|Uuid))$/, "") || column.trim();

/** Those who do the steps, by the name of their list: a loan's clerk, not the user or the member it may be for. */
const STAFF = /(employee|staff|agent|operator|technician|clerk|doctor|nurse|physician|caregiver|driver|worker|mitarbeiter|techniker|personal|empleado|medewerker)$/;
/**
 * A table's columns that name people of the list by number under a name of their own ("author_id"; not "user_id", which names the list).
 * Round LM-C227: with `steps`, where each table's rows are steps, "clerk_id" beside the clerks as well: the documents' clerk and
 * the decisions' were two columns, of which one was taken for who did the steps of both.
 */
export function columnsOfPeople(names: readonly string[], rows: readonly string[][], list: ParsedTable, people: PeopleList, steps = false): number[] {
  return names.flatMap((name, index) => {
    const said = folded(name);
    if (!said || namesTheKey(name, people.keyName, list) && !(steps && STAFF.test(tableStem(plainName(list.name)))) || !(personNamed(name) || personNamed(whoseName(name)) || PART_IN_IT.test(said))) return [];
    let filled = 0, held = 0;
    const distinct = new Set<string>();
    for (let row = 0; row < rows.length && row < SAMPLE_ROWS; row += 1) {
      const id = idText(rows[row][index]);
      if (!id) continue;
      filled += 1;
      if (people.names.has(id)) { held += 1; distinct.add(id); }
    }
    return filled > 0 && distinct.size > 1 && held >= filled * HELD ? [index] : [];
  });
}

/** The columns of numbers ("author_id") that hold the names of the people of `list` instead. */
export interface NamedPeople { list: string; columns: string[] }

/** When a row of a list was written or last touched: it says nothing of the thing itself. */
export const ROW_STAMP = /^(?:row[ _-]?)?(?:creat|updat|modifi|insert|chang|delet|load|import|sync)(?:ed|ion)?[ _-]?(?:at|on|date|time|timestamp|datetime)$/;
/** What a list says of its people, by the names that now stand for their numbers: their role or team, not when each row was written. */
export function saidOfPeople(table: ParsedTable): ParsedTable {
  const people = peopleList(table);
  if (!people) return table;
  const kept = table.names.flatMap((name, index) => index === people.key.index || people.parts.includes(index) || ROW_STAMP.test(folded(name)) ? [] : [index]);
  return { ...table, names: ["name", ...kept.map((index) => table.names[index])], rows: table.rows.map((row) => [people.names.get(idText(row[people.key.index])) ?? "", ...kept.map((index) => row[index] ?? "")]) };
}

/** The tables with the names of a list's people in place of their numbers, and in which columns. */
export function withNamesOfPeople(tables: readonly ParsedTable[]): { tables: ParsedTable[]; named: NamedPeople[] } {
  const named: NamedPeople[] = [];
  let out = [...tables];
  // Round LM-C228: "employee_id" is a number of the employees, whoever else has numbers that low: a company's orders were
  // sold by its customers' contacts. A column that names nobody's list is the staff's before it is a contact's.
  const lists = tables.flatMap((list) => { const people = peopleList(list); return people ? [{ list, people }] : []; }), staff = ({ list }: { list: ParsedTable }) => STAFF.test(tableStem(plainName(list.name))) ? 0 : /contact$/.test(tableStem(plainName(list.name))) ? 2 : 1;
  for (const { list, people } of lists.sort((a, b) => staff(a) - staff(b))) {
    const theirs = (name: string) => !namesTheKey(name, people.keyName, list) && lists.some((other) => other.list !== list && namesTheKey(name, other.people.keyName, other.list));
    const columns = new Set<string>();
    out = out.map((table) => {
      if (table.records || table.name === list.name) return table;
      const at = columnsOfPeople(table.names, table.rows, list, people, true).filter((index) => !theirs(table.names[index]));
      if (!at.length) return table;
      const names = table.names.map((name, index) => { const who = whoseName(name); return at.includes(index) && !table.names.some((other, place) => place !== index && folded(other) === folded(who)) ? who : name; });
      for (const index of at) columns.add(table.names[index].trim());
      return { ...table, names, rows: table.rows.map((row) => { const copy = [...row]; for (const index of at) copy[index] = people.names.get(idText(row[index])) ?? row[index]; return copy; }) };
    });
    if (columns.size) named.push({ list: list.name, columns: [...columns] });
  }
  return { tables: named.length ? out : [...tables], named };
}
