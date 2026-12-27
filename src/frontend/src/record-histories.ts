// Round LM-C228: the history an application keeps of its own records, whatever the application is about.
//
// Many offices run something built for them, and nobody knows its tables by name. But what it is built with keeps a history
// of the records in one of a few ways: Rails applications with PaperTrail or Audited, Laravel's with its activity log or
// auditing, Django's with simple-history or auditlog, Java's with Hibernate Envers. Such a table says "update" 2,500 times
// and what changed in a piece of JSON or YAML, or holds the whole record once more for each change. Its log had the steps
// "created" and "updated", or could not be opened at all. Here each record is a case, and its steps are the states it came
// to: the changes of its status, with who made them, and what the record's own table and those it points to say of it.
import { asStep, Log, moment, tableName, Tables, type Get, type ProgramTable } from "./program-tables";
import { cellRecord } from "./csv-json-cells";
import type { Slices } from "./slices";

export interface RecordHistory { program: string; history: ProgramTable; /** Its log, of the kind of record named or of the one whose status changes most, and the other kinds in it. */ read(kind?: string): Slices<RecordLog | null>; }
interface RecordLog { told: string; log: Log; main: string[]; used: string[]; kind: { kind: string; many: string }; others: Array<{ kind: string; many: string }>; }

/** One change of a record: what each of its fields was and is. */
interface Change { type: string; id: string; time: string; who: string; kind: "made" | "changed" | "gone"; fields: Fields; order: number; }
type Fields = Map<string, readonly [from: string, to: string]>;

interface Keeping {
  program: string;
  /** Its columns, and how its table is called where those are any table's. */
  columns: readonly string[];
  name?: RegExp;
  changes(tables: Tables, history: ProgramTable): Slices<Change[]>;
}

const text = (value: unknown): string => value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
const pairOf = (value: unknown): readonly [string, string] => Array.isArray(value) && value.length === 2 ? [text(value[0]), text(value[1])]
  : value && typeof value === "object" && ("old" in value || "new" in value) ? [text((value as { old?: unknown }).old), text((value as { new?: unknown }).new)] : ["", text(value)];
const plainYaml = (value: string) => { const said = value.trim().replace(/^!\S+\s*/, ""); return /^(null|~|''|"")?$/.test(said) ? "" : /^(['"])(.*)\1$/.exec(said)?.[2] ?? said; };
/** What Rails writes as YAML: "status:", "- open", "- closed" for a change, "status: open" for a record. */
function yamlFields(value: string): Map<string, unknown> {
  const found = new Map<string, unknown>();
  let field = "";
  for (const line of value.split(/\r?\n/)) {
    const named = /^([A-Za-z_]\w*):(?:\s+(.*))?$/.exec(line), item = /^\s*-(?:\s+(.*))?$/.exec(line);
    if (named) { field = named[1]; found.set(field, plainYaml(named[2] ?? "")); }
    else if (item && field) { const before = found.get(field); found.set(field, [...(Array.isArray(before) ? before : []), plainYaml(item[1] ?? "")]); }
  }
  return found;
}
/** The fields of a piece of JSON or YAML, each with its value. */
function fieldsOf(value: string): Map<string, unknown> {
  if (!value.trim().startsWith("{")) return yamlFields(value);
  try { return new Map(Object.entries(JSON.parse(value) as Record<string, unknown>)); } catch { return new Map(); }
}
/** The same of JSON or of PostgreSQL's own key/value text. */
const rowFields = (value: string): Map<string, unknown> => new Map(Object.entries(cellRecord(value) ?? {}));
const pairs = (value: string): Fields => new Map([...fieldsOf(value)].map(([field, said]) => [field, pairOf(said)]));
/** What was and what is, each a piece of its own. */
function between(before: ReadonlyMap<string, unknown>, after: ReadonlyMap<string, unknown>): Fields {
  const found = new Map<string, readonly [string, string]>();
  for (const [field, said] of after) { const was = text(before.get(field)), is = text(said); if (was !== is) found.set(field, [was, is]); }
  return found;
}
const kindOf = (word: string): Change["kind"] => /^(create|created|0|\+|add|i|insert|inserted)$/i.test(word) ? "made" : /^(destroy|destroyed|d|delete|deleted|2|-)$/i.test(word) ? "gone" : "changed";

function* eachChange(tables: Tables, history: ProgramTable, change: (get: Get) => Omit<Change, "order">): Slices<Change[]> {
  const found: Change[] = [];
  yield* tables.rowsOf(history, (get) => { const one = change(get); if (one.id) found.push({ ...one, order: found.length }); });
  return found;
}
/** A record kept whole for each change: what differs from the time before. */
function* fromStates(tables: Tables, history: ProgramTable, own: ReadonlySet<string>, type: string, change: (get: Get) => Omit<Change, "order" | "fields" | "type">): Slices<Change[]> {
  const fields = history.columns.map((name) => name.trim().toLowerCase()).filter((name) => !own.has(name)), states: Array<{ change: Change; values: string[] }> = [];
  yield* tables.rowsOf(history, (get) => { const one = change(get); if (one.id) states.push({ change: { ...one, type, fields: new Map(), order: states.length }, values: fields.map(get) }); });
  const last = new Map<string, string[]>();
  for (const { change: one, values } of inOrder(states, ({ change: { time, order } }) => [time, order])) {
    const before = last.get(one.id);
    // A deleted record is kept empty by some.
    if (one.kind !== "gone") { one.fields = new Map(fields.flatMap((field, at) => values[at] !== (before?.[at] ?? "") ? [[field, [before?.[at] ?? "", values[at]]] as const] : [])); last.set(one.id, values); }
  }
  return states.map(({ change: one }) => one);
}
function inOrder<T>(items: readonly T[], by: (item: T) => readonly [time: string, order: number]): T[] {
  return [...items].sort((a, b) => { const [x, m] = by(a), [y, n] = by(b); return x < y ? -1 : x > y ? 1 : m - n; });
}

const KEEPINGS: readonly Keeping[] = [
  {
    program: "a Rails application with PaperTrail", columns: ["item_type", "item_id", "event", "created_at", "whodunnit"],
    *changes(tables, history) {
      const told = history.columns.some((name) => name.toLowerCase() === "object_changes"), before = new Map<Change, Map<string, unknown>>();
      const found = yield* eachChange(tables, history, (get) => ({ type: get("item_type"), id: get("item_id"), time: get("created_at"), who: get("whodunnit"), kind: kindOf(get("event")), fields: pairs(get("object_changes")) }));
      if (told && found.some(({ fields }) => fields.size > 0)) return found;
      // Older ones keep the record as it was before each change: what it became stands in the next one.
      yield* tables.rowsOf(history, (get) => { const one = found[before.size]; if (get("item_id")) before.set(one, fieldsOf(get("object"))); });
      const next = new Map<string, Map<string, unknown>>(), key = ({ type, id }: Change) => `${type} ${id}`;
      for (const one of inOrder(found, ({ time, order }) => [time, order]).reverse()) {
        const was = before.get(one)!, is = next.get(key(one));
        one.fields = is ? between(was, is) : new Map([...was].map(([field, said]) => [field, [text(said), NOW] as const]));
        if (was.size) next.set(key(one), was);
      }
      return found;
    },
  },
  {
    program: "a Rails application with Audited", columns: ["auditable_type", "auditable_id", "action", "audited_changes", "created_at"],
    changes: (tables, history) => eachChange(tables, history, (get) => ({ type: get("auditable_type"), id: get("auditable_id"), time: get("created_at"), who: get("user_id") || get("username"), kind: kindOf(get("action")), fields: pairs(get("audited_changes")) })),
  },
  {
    program: "a Laravel application with an audit trail", columns: ["auditable_type", "auditable_id", "event", "old_values", "new_values", "created_at"],
    changes: (tables, history) => eachChange(tables, history, (get) => ({ type: get("auditable_type"), id: get("auditable_id"), time: get("created_at"), who: get("user_id"), kind: kindOf(get("event")), fields: between(fieldsOf(get("old_values")), fieldsOf(get("new_values"))) })),
  },
  {
    program: "a Laravel application with an activity log", columns: ["subject_type", "subject_id", "description", "properties", "causer_id", "created_at"],
    changes: (tables, history) => eachChange(tables, history, (get) => {
      const said = fieldsOf(get("properties")), part = (name: string) => new Map(Object.entries((said.get(name) ?? {}) as Record<string, unknown>));
      return { type: get("subject_type"), id: get("subject_id"), time: get("created_at"), who: get("causer_id"), kind: kindOf(get("event") || get("description")), fields: between(part("old"), part("attributes")) };
    }),
  },
  {
    program: "a Django application with auditlog", columns: ["content_type_id", "object_pk", "action", "changes", "timestamp"],
    *changes(tables, history) {
      const kinds = new Map<string, string>();
      yield* tables.eachEnding("django_content_type", (get) => kinds.set(get("id"), `${get("app_label")}_${get("model")}`));
      return yield* eachChange(tables, history, (get) => ({ type: kinds.get(get("content_type_id")) ?? get("content_type_id"), id: get("object_pk"), time: get("timestamp"), who: get("actor_id"), kind: kindOf(get("action")), fields: pairs(get("changes")) }));
    },
  },
  {
    program: "a Django application with simple-history", columns: ["id", "history_id", "history_date", "history_type"],
    changes: (tables, history) => fromStates(tables, history, new Set(["id", "history_id", "history_date", "history_type", "history_change_reason", "history_user_id"]), tableName(history.name).replace("historical", ""),
      (get) => ({ id: get("id"), time: get("history_date"), who: get("history_user_id"), kind: kindOf(get("history_type")) })),
  },
  {
    program: "a Java application with Hibernate Envers", columns: ["id", "rev", "revtype"], name: /_aud$/,
    *changes(tables, history) {
      const at = new Map<string, string>(), by = new Map<string, string>();
      // What a revision is called differs, that it has a number and a time does not.
      for (const table of tables.all()) {
        const names = table.columns.map((name) => name.trim().toLowerCase()), number = names.find((name) => /^(rev|id|revision_?(id|number)?)$/.test(name)), time = names.find((name) => /^(revtstmp|timestamp|rev(ision)?_?(timestamp|date))$/.test(name));
        if (/rev/.test(tableName(table.name)) && number && time) { yield* tables.rowsOf(table, (get) => { at.set(get(number), get(time)); by.set(get(number), names.filter((name) => /user|author|modified_?by|changed_?by/.test(name)).map(get).find(Boolean) ?? ""); }); break; }
      }
      return yield* fromStates(tables, history, new Set(["id", "rev", "revtype", "revend", "revend_tstmp"]), tableName(history.name).replace(/_aud$/, ""), (get) => ({ id: get("id"), time: moment(at.get(get("rev")) ?? ""), who: by.get(get("rev")) ?? "", kind: kindOf(get("revtype")) }));
    },
  },
  // Round LM-C229: what a PostgreSQL database notes by itself, whatever writes to it.
  {
    program: "a Supabase database with audited tables", columns: ["record_id", "op", "ts", "table_name", "record", "old_record"],
    changes: (tables, history) => eachChange(tables, history, (get) => {
      const is = fieldsOf(get("record")), was = fieldsOf(get("old_record"));
      return { type: oneOf(get("table_name")), id: text(is.get("id") ?? was.get("id")) || get("record_id"), time: get("ts"), who: get("auth_uid"), kind: kindOf(get("op")), fields: between(was, is) };
    }),
  },
  {
    program: "a PostgreSQL database with an audit trigger", columns: ["table_name", "action_tstamp_tx", "action", "row_data", "changed_fields"],
    changes: (tables, history) => eachChange(tables, history, (get) => {
      // The row as it was, and what a change made of it; a new one as it is.
      const row = rowFields(get("row_data")), kind = kindOf(get("action")), changed = rowFields(get("changed_fields"));
      return { type: oneOf(get("table_name")), id: text(row.get("id")), time: get("action_tstamp_stm") || get("action_tstamp_tx"), who: get("session_user_name"), kind, fields: kind === "made" ? between(new Map(), row) : between(row, changed) };
    }),
  },
];
/** The state a record is in today, where its last change does not say which that is. */
const NOW = "\u0000now";

const STATUS = /(^|_)(status|state|stage|phase|workflow_step)(_?(id|code|name))?$|^(status|state|stage)[A-Z_]/i, PERSON = /(^|_)(assigned?(_?to)?|assignee|owner|handler|agent|technician|responsible)(_?(id|user|user_id))?$/i;
/** Fields that say nothing of what a record is about. */
const SILENT = /^(id|uuid|guid|lock_version|version|slug|position|remember_token|created_at|updated_at|deleted_at|created_on|updated_on|modified_at|created|updated|modified|date_created|date_updated|last_updated)$|password|token|secret|digest|(^|_)(path|url|html|json|description|body|comment|comments|notes?|metadata|settings|options|data)$/i;
const DATED = /(_at|_on|_date|_time|date|timestamp)$/i, DUE = /due|deadline|expected|planned|target|promised|required/i;
const MOST_ABOUT = 30, LONGEST = 100;

const snake = (name: string) => name.replace(/^.*(?:\\|::|\.|\/)/, "").replace(/([a-z\d])([A-Z])/g, "$1_$2").toLowerCase();
const plurals = (name: string) => [name, `${name}s`, `${name}es`, name.replace(/y$/, "ies"), ...(name.endsWith("person") ? [name.replace(/person$/, "people")] : [])];
/** "sales orders" of "sales order". */
export const severalOf = (one: string): string => one.replace(/([^aeiou])y$/, "$1ie").replace(/(ss|sh|ch|x)$/, "$1e").replace(/$/, "s");
/** What a kind of record is called: "purchase_request" and Django's "purchasing_purchaserequest", without its application's part. */
const recordWord = (keeping: Keeping, noun: string): string => words(/Django/.test(keeping.program) ? noun.replace(/^[a-z\d]+_(?=.)/, "") : noun);
/** "purchase_orders" as what one row of it is. */
const oneOf = (name: string) => name.replace(/ies$/i, "y").replace(/(ss|sh|ch|x)es$/i, "$1").replace(/([^suie])s$|(e)s$/i, "$1$2");
const words = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/_/g, " ").trim().toLowerCase();
const heading = (name: string) => { const said = words(name.replace(/_?id$/i, "") || name); return said.charAt(0).toUpperCase() + said.slice(1); };
/** "under_review" as a step: "Under review"; "IN_PROGRESS" likewise. */
const stateName = (value: string) => /^[A-Z][A-Z\d_ ]{3,}$/.test(value) || /^[a-z\d]+([_-][a-z\d]+)+$/.test(value) ? asStep(value.toLowerCase().replace(/[_-]/g, " ")) : asStep(value);
const NAMES = [["name"], ["title"], ["label"], ["full_name"], ["fullname"], ["display_name"], ["first_name", "last_name"], ["firstname", "lastname"], ["username"], ["user_name"], ["login"], ["email"]];
const PEOPLE = ["user", "account", "person", "employee", "staff", "member", "admin"];

/** The table of a kind of record, by the singular of its name: "purchase_requests" or "shop_purchaserequest" for "purchase_request". */
function tableOf(tables: Tables, name: string): ProgramTable | undefined {
  const wanted = plurals(name), plain = new Set(wanted.map((one) => one.replace(/_/g, ""))), all = tables.all();
  return all.find((table) => wanted.includes(tableName(table.name))) ?? all.find((table) => wanted.some((one) => tableName(table.name).endsWith(`_${one}`))) ?? all.find((table) => plain.has(tableName(table.name).replace(/_/g, "")) || [...plain].some((one) => tableName(table.name).endsWith(`_${one}`)));
}
/** What the numbers of a table's rows are called, by the first of its columns that names them; null where none does. */
function* namesIn(tables: Tables, table: ProgramTable | undefined): Slices<Map<string, string> | null> {
  const has = new Set(table?.columns.map((name) => name.trim().toLowerCase())), said = NAMES.filter((names) => names.every((name) => has.has(name)));
  if (!table || !has.has("id") || !said.length) return null;
  const found = new Map<string, string>();
  yield* tables.rowsOf(table, (get) => { const name = said.map((names) => names.map((one) => get(one).trim()).filter(Boolean).join(" ")).find(Boolean); if (name) found.set(get("id"), name); });
  return found;
}
/** The accounts of an application, by whatever it calls them. */
function* peopleOf(tables: Tables): Slices<Map<string, string>> {
  for (const name of PEOPLE) { const found = yield* namesIn(tables, tableOf(tables, name)); if (found?.size) return found; }
  return new Map();
}

/** The histories kept in the tables, the longest first. */
export function recordHistories(tables: readonly ProgramTable[]): RecordHistory[] {
  const byName = new Map(tables.map((table) => [tableName(table.name), table])), keeps = (keeping: Keeping) => tables.filter((table) => {
    const names = new Set(table.columns.map((name) => name.trim().toLowerCase()));
    return keeping.columns.every((column) => names.has(column)) && (!keeping.name || keeping.name.test(tableName(table.name)));
  });
  for (const keeping of KEEPINGS) {
    // Of several records' histories, each a table of its own, the longest with a status.
    const kept = keeps(keeping), histories = kept.filter((table) => kept.length === 1 || table.columns.some((name) => STATUS.test(name))).sort((a, b) => b.count - a.count);
    if (histories.length) return histories.map((history) => ({ program: keeping.program, history, read: (kind) => readHistory(new Tables(byName, ""), keeping, history, kind) }));
  }
  return [];
}

function* readHistory(tables: Tables, keeping: Keeping, history: ProgramTable, wanted?: string): Slices<RecordLog | null> {
  const changes = yield* keeping.changes(tables, history);
  yield;
  // The kind of record whose status changes most often, and that field.
  const moves = new Map<string, { type: string; field: string; times: number; states: Set<string> }>();
  for (const { type, kind, fields } of changes) if (kind !== "gone") for (const [field, [from, to]] of fields) if (to && from !== to && STATUS.test(field) && !DATED.test(field)) {
    const key = `${type}\u0000${field}`;
    let one = moves.get(key);
    if (!one) moves.set(key, one = { type, field, times: 0, states: new Set() });
    if (kind === "changed") one.times++;
    one.states.add(to);
  }
  const processes = [...moves.values()].filter(({ times, states }) => times > 1 && states.size > 1).sort((a, b) => b.times - a.times), kindOfRecord = (of: string) => { const kind = recordWord(keeping, snake(of)); return { kind, many: severalOf(kind) }; };
  const main = wanted === undefined ? processes[0] : processes.find((one) => kindOfRecord(one.type).kind === wanted);
  if (!main) return null;
  const { type, field } = main, noun = snake(type), record = tableOf(tables, noun), people = yield* peopleOf(tables), person = (id: string) => people.get(id) ?? id;
  // Django puts the name of the application's part before it: "purchasing_request".
  const singular = /Django/.test(keeping.program) ? recordWord(keeping, noun) : words(record ? plurals(noun).includes(tableName(record.name)) || tableName(record.name).endsWith(`_${noun}`) ? noun : tableName(record.name) : noun);
  // "status_id" is a number whose word stands in a table of its own.
  const states = /_id$/i.test(field) ? yield* namesIn(tables, tableOf(tables, field.replace(/_id$/i, "").toLowerCase()) ?? tableOf(tables, `${noun}_${field.replace(/_id$/i, "").toLowerCase()}`)) : null;
  const state = (value: string) => states?.has(value) ? stateName(states.get(value)!) : /^\d+$/.test(value) ? `${heading(field)} ${value}` : stateName(value);

  // What the record's own table says of it, the numbers in it as the names they stand for.
  const about: Array<{ field: string; heading: string; names: Map<string, string> | null }> = [], now = new Map<string, string>(), labels = new Map<string, string>(), rows = new Map<string, string[]>();
  if (record) {
    const columns = record.columns.map((name) => name.trim().toLowerCase()), number = columns.find((name) => /(^|_)(number|no|reference|ref|code)$/.test(name) && !/_id$/.test(name));
    for (const name of columns) {
      if (SILENT.test(name) || name === field.toLowerCase() || DATED.test(name) && !DUE.test(name) || about.length >= MOST_ABOUT) continue;
      const other = /_id$/.test(name) ? tableOf(tables, name.replace(/_id$/, "")) : undefined, names = other && other !== record ? yield* namesIn(tables, other) : null;
      about.push({ field: name, heading: heading(name), names: names ?? (/_id$/.test(name) && (PERSON.test(name) || /(er|or|by|user|staff|employee)_id$/.test(name)) ? people : null) });
    }
    yield* tables.rowsOf(record, (get) => {
      const id = get("id");
      now.set(id, get(field.toLowerCase()));
      if (number && get(number)) labels.set(id, get(number));
      rows.set(id, about.map(({ field: name, names }) => { const value = get(name); return names?.get(value) ?? (value.length > LONGEST ? "" : value); }));
    });
  }
  const numbered = labels.size > 0 && labels.size === rows.size && new Set(labels.values()).size === rows.size, log = new Log(about.map(({ heading: said }) => said));
  for (const { type: of, id, time, who, kind, fields, order } of changes) {
    if (of !== type) continue;
    if (!log.has(id)) log.open(id, numbered ? labels.get(id) ?? "" : "", rows.get(id) ?? about.map(() => ""));
    const moved = fields.get(field), to = moved?.[1] === NOW ? now.get(id) ?? "" : moved?.[1] ?? "", handed = [...fields].some(([name, [, given]]) => PERSON.test(name) && given && given !== NOW);
    const step = kind === "made" ? `${asStep(singular)} created` : kind === "gone" ? `${asStep(singular)} deleted` : to && moved![0] !== to ? state(to) : handed ? "Assigned" : "";
    log.add(id, step, time, person(who), "", order);
  }
  const kind = kindOfRecord(type), others = [...new Set(processes.map((one) => one.type))].map(kindOfRecord).filter((one) => one.kind !== kind.kind);
  return { kind, others, told: `Each ${singular} is a case; its steps are when it was created and each change of its “${words(field.replace(/_id$/i, ""))}”.`, log, main: [...(record ? [record.name] : []), history.name], used: tables.usedNames() };
}
