// Round LM-C75: plain SQLite databases open as logs.
//
// A web application, a phone app or a home-made tracker keeps its records in a
// .db or .sqlite file, and only OCEL's own database layout opened: any other
// answered with an error about missing OCEL tables. The file is read in the
// browser: its schema says which tables there are, each table is a tree of
// pages with one record a row. The tables then open as the sheets of a
// workbook do: the one with the events, joined with those that describe them,
// or orders, deliveries and invoices put together step by step. An id that
// stands for a name ("status_id", "assigned_to") is shown as that name.
import { wholly, type Slices } from "./slices";
import { sheetLogScore, type WorkbookSheet } from "./xlsx-table";

const DAMAGED = "the database is damaged or was still being written when it was copied. Close the program that uses it, copy the file again and open the copy.";
/** Databases above this size are not read whole in the browser. */
export const SQLITE_LIMIT = 1 << 30;
/** Rows of all tables together that are read into the browser; past this only the table that looks most like a log is. */
export const SQLITE_ROWS = 1_000_000;
/** Rows of a table looked at to tell what it holds. */
const SAMPLE = 1000;

export interface SqliteColumn { name: string; type: string; primaryKey: number; fallback: string; stored: boolean; references?: { table: string; column?: string }; }
export interface DatabaseTable { name: string; columns: SqliteColumn[]; }
/** A database's tables and their rows, whatever holds them: a SQLite file, or a dump (sql-dump.ts). */
export interface TableSource {
  readonly tables: readonly DatabaseTable[];
  /** Names of its views, which only a database can compute. */
  readonly views: readonly string[];
  count(table: DatabaseTable): number;
  /** Rows as texts, in the order of `columnsOf`. */
  rows(table: DatabaseTable): Iterable<string[]>;
}
export interface SqliteTable extends DatabaseTable {
  root: number;
  /** The column that is another name for the row's number, or -1. */
  rowid: number;
  withoutRowid: boolean;
}

type Value = string | number | bigint | null;

const TEXT_ENCODINGS = ["utf-8", "utf-8", "utf-16le", "utf-16be"];

/** The words, names and brackets of a statement; quoted names without their quotes. */
function sqlTokens(sql: string): Array<{ text: string; quoted: boolean }> {
  const tokens: Array<{ text: string; quoted: boolean }> = [];
  const pattern = /--[^\n]*|\/\*[\s\S]*?\*\/|"((?:[^"]|"")*)"|`((?:[^`]|``)*)`|\[([^\]]*)\]|'((?:[^']|'')*)'|[\p{L}\p{N}_$.]+|[^\s]/gu;
  for (const match of sql.matchAll(pattern)) {
    if (match[0].startsWith("--") || match[0].startsWith("/*")) continue;
    const quoted = match[1]?.replace(/""/g, '"') ?? match[2]?.replace(/``/g, "`") ?? match[3] ?? match[4]?.replace(/''/g, "'");
    tokens.push(quoted === undefined ? { text: match[0], quoted: false } : { text: quoted, quoted: true });
  }
  return tokens;
}

const AFTER_TYPE = /^(auto_increment|identity|comment|character|constraint|primary|not|null|unique|check|default|collate|references|generated|as|on|autoincrement|deferrable)$/i;
const TABLE_CONSTRAINT = /^(constraint|primary|unique|check|foreign)$/i;

/** The columns of a "CREATE TABLE" statement; `indexes`: one of a dump may list indexes among them, as MySQL's do. */
export function tableColumns(sql: string, indexes = false): { columns: SqliteColumn[]; rowid: number; withoutRowid: boolean } {
  // A name behind its schema's (public.orders, [dbo].[orders]) is its last part.
  const tokens: ReturnType<typeof sqlTokens> = [];
  for (const token of sqlTokens(sql)) {
    const before = tokens[tokens.length - 1];
    if (before && !before.quoted && before.text === "." && tokens.length > 1) tokens.splice(-2, 2, token);
    else tokens.push(!token.quoted && /^[\p{L}_].*\../u.test(token.text) ? { ...token, text: token.text.slice(token.text.lastIndexOf(".") + 1) } : token);
  }
  const open = tokens.findIndex((token) => !token.quoted && token.text === "(");
  const parts: Array<typeof tokens> = [[]];
  let depth = 1, at = open + 1;
  for (; open >= 0 && at < tokens.length; at++) {
    const { text, quoted } = tokens[at];
    if (!quoted && text === "(") depth++;
    if (!quoted && text === ")" && --depth === 0) break;
    if (!quoted && text === "," && depth === 1) parts.push([]); else parts[parts.length - 1].push(tokens[at]);
  }
  const withoutRowid = /without\s+rowid/i.test(tokens.slice(at + 1).map((token) => token.text).join(" "));
  const columns: SqliteColumn[] = [];
  const word = (part: typeof tokens, index: number) => part[index] && !part[index].quoted ? part[index].text.toLowerCase() : "";
  /** The names in brackets from `from` on. */
  const listed = (part: typeof tokens, from: number) => {
    const names: string[] = [];
    for (let i = from + 1; i < part.length && word(part, i) !== ")"; i++) if (word(part, i) !== "," && !/^(asc|desc|collate)$/.test(word(part, i))) names.push(part[i].text);
    return names;
  };
  const named = (name: string) => columns.find((column) => column.name.toLowerCase() === name.toLowerCase());
  for (const part of parts) {
    if (!part.length) continue;
    if (indexes && !part[0].quoted && /^(key|index|fulltext|spatial|exclude|period|like)$/i.test(part[0].text) && part.some((_, index) => index > 0 && word(part, index) === "(")
      && !/^(var)?char|^n?varchar|^(tiny|small|medium|big)?int|^decimal|^numeric$/i.test(part[1]?.text ?? "")) continue;
    if (!part[0].quoted && TABLE_CONSTRAINT.test(part[0].text)) {
      const start = word(part, 0) === "constraint" ? 2 : 0;
      if (word(part, start) === "primary") listed(part, start + 2).forEach((name, order) => { const column = named(name); if (column) column.primaryKey = order + 1; });
      if (word(part, start) === "foreign") {
        const own = listed(part, start + 2), to = part.findIndex((_, index) => word(part, index) === "references");
        const column = own.length === 1 && to > 0 ? named(own[0]) : undefined;
        if (column) column.references = { table: part[to + 1]?.text ?? "", ...(word(part, to + 2) === "(" && part[to + 3] ? { column: part[to + 3].text } : {}) };
      }
      continue;
    }
    let index = 1;
    const type: string[] = [];
    for (let inside = 0; index < part.length; index++) {
      if (!inside && !part[index].quoted && AFTER_TYPE.test(part[index].text)) break;
      if (word(part, index) === "(") inside++; else if (word(part, index) === ")") inside--;
      type.push(part[index].text);
    }
    const column: SqliteColumn = { name: part[0].text, type: type.join(" "), primaryKey: 0, fallback: "", stored: true };
    let generated = false, nested = 0;
    for (; index < part.length; index++) {
      const text = word(part, index);
      if (text === "(") { nested++; continue; }
      if (text === ")") { nested--; continue; }
      if (nested) continue;
      if (text === "primary") column.primaryKey = 1;
      else if (text === "default" && part[index + 1] && word(part, index + 1) !== "(") {
        const sign = /^[+-]$/.test(word(part, index + 1)) ? part[++index].text : "", value = part[index + 1];
        column.fallback = value && (value.quoted || !/^(null|current_timestamp|current_date|current_time)$/i.test(value.text)) ? `${sign === "-" ? "-" : ""}${value.text}` : "";
        index++;
      } else if (text === "references" && part[index + 1]) column.references = { table: part[index + 1].text, ...(word(part, index + 2) === "(" && part[index + 3] ? { column: part[index + 3].text } : {}) };
      else if (text === "as") generated = true;
      else if (text === "stored") generated = false;
    }
    column.stored = !generated;
    columns.push(column);
  }
  const keys = columns.filter((column) => column.primaryKey);
  return { columns, withoutRowid, rowid: !withoutRowid && keys.length === 1 && /^integer$/i.test(keys[0].type.trim()) ? columns.indexOf(keys[0]) : -1 };
}

/** A SQLite file: its tables, and the rows of each. */
export class SqliteFile implements TableSource {
  readonly tables: SqliteTable[] = [];
  /** Names of its views, which only SQLite itself can compute. */
  readonly views: string[] = [];
  private readonly view: DataView;
  private readonly pageSize: number;
  private readonly usable: number;
  private readonly pages: number;
  private readonly utf8: boolean;
  private readonly decoder: TextDecoder;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length < 100 || !isSqlite(bytes)) throw new Error("the file is not a SQLite database, or it is encrypted. Export the table with the log as CSV and open that file.");
    const size = this.view.getUint16(16);
    this.pageSize = size === 1 ? 65536 : size;
    this.usable = this.pageSize - bytes[20];
    if (this.pageSize < 512 || (this.pageSize & (this.pageSize - 1)) !== 0 || this.usable < 480) throw new Error(DAMAGED);
    this.pages = Math.floor(bytes.length / this.pageSize);
    const encoding = this.view.getUint32(56);
    this.utf8 = encoding < 2;
    this.decoder = new TextDecoder(TEXT_ENCODINGS[encoding] ?? "utf-8");
    // Tables full-text search and spatial indexes keep for themselves.
    const virtual: string[] = [], found: Array<{ name: string; root: number; sql: string }> = [];
    for (const [type, name, , root, sql] of this.records(1, false)) {
      if (type === "view") this.views.push(String(name));
      if (type !== "table" || typeof sql !== "string") continue;
      if (/^\s*create\s+virtual/i.test(sql)) virtual.push(`${String(name)}_`); else if (Number(root) > 0) found.push({ name: String(name), root: Number(root), sql });
    }
    for (const { name, root, sql } of found)
      if (!/^sqlite_/i.test(name) && !virtual.some((prefix) => name.startsWith(prefix))) this.tables.push({ name, root, ...tableColumns(sql) });
  }

  /** The pages with rows of the tree at `root`, in row order (an index tree has rows on its inner pages, too). */
  private *cells(root: number, index: boolean): Generator<number> {
    const { view, bytes, pageSize } = this;
    let visited = 0;
    const walk = function* (this: SqliteFile, page: number, depth: number): Generator<number> {
      if (page < 1 || page > this.pages || depth > 40 || ++visited > this.pages) throw new Error(DAMAGED);
      const start = (page - 1) * pageSize, header = page === 1 ? start + 100 : start, type = bytes[header], count = view.getUint16(header + 3);
      const inner = type === 5 || type === 2;
      if (type !== (index ? inner ? 2 : 10 : inner ? 5 : 13)) throw new Error(DAMAGED);
      const pointers = header + (inner ? 12 : 8);
      if (pointers + 2 * count > start + pageSize) throw new Error(DAMAGED);
      for (let i = 0; i < count; i++) {
        const cell = start + view.getUint16(pointers + 2 * i);
        if (cell + 4 > bytes.length) throw new Error(DAMAGED);
        if (!inner) { yield cell; continue; }
        yield* walk.call(this, view.getUint32(cell), depth + 1);
        if (index) yield cell + 4;
      }
      if (inner) yield* walk.call(this, view.getUint32(header + 8), depth + 1);
    };
    yield* walk.call(this, root, 0);
  }

  private at = 0;
  /** A number of 1 to 9 bytes at `this.at`, which moves past it (as a double: row numbers past 2^53 are not exact). */
  private varint(source: Uint8Array): number {
    let value = 0;
    for (let i = 0; i < 8; i++) {
      const byte = source[this.at++];
      value = value * 128 + (byte & 0x7f);
      if (byte < 0x80) return value;
    }
    return value * 256 + source[this.at++];
  }

  /** The bytes of a record: where they are in the file when it fits its page, gathered from its overflow pages otherwise. */
  private payload(size: number, index: boolean): Uint8Array {
    const { usable: U, bytes, view, pageSize } = this, start = this.at;
    const most = index ? Math.floor((U - 12) * 64 / 255) - 23 : U - 35;
    if (size <= most) return bytes.subarray(start, start + size);
    if (size > bytes.length) throw new Error(DAMAGED);
    const least = Math.floor((U - 12) * 32 / 255) - 23, kept = least + (size - least) % (U - 4), local = kept <= most ? kept : least;
    const out = new Uint8Array(size);
    out.set(bytes.subarray(start, start + local));
    for (let filled = local, page = view.getUint32(start + local); filled < size;) {
      if (page < 1 || page > this.pages) throw new Error(DAMAGED);
      const from = (page - 1) * pageSize, take = Math.min(U - 4, size - filled);
      out.set(bytes.subarray(from + 4, from + 4 + take), filled);
      filled += take;
      page = view.getUint32(from);
    }
    return out;
  }

  private text(source: Uint8Array, from: number, to: number): string {
    // Most values are short plain letters: read faster than a decoder call each.
    if (this.utf8 && to - from < 48) {
      let text = "", at = from;
      for (; at < to && source[at] < 0x80; at++) text += String.fromCharCode(source[at]);
      if (at === to) return text;
    }
    return this.decoder.decode(source.subarray(from, to));
  }

  /** Each row's values as stored; a table's row number is put where `rowid` says. */
  *records(root: number, index: boolean, rowid = -1): Generator<Value[]> {
    for (const cell of this.cells(root, index)) {
      this.at = cell;
      const size = this.varint(this.bytes), row = index ? 0 : this.varint(this.bytes), source = this.payload(size, index);
      const view = source.buffer === this.bytes.buffer ? this.view : new DataView(source.buffer), shift = source.buffer === this.bytes.buffer ? source.byteOffset - this.bytes.byteOffset : 0;
      this.at = 0;
      const head = this.varint(source), values: Value[] = [];
      let body = head;
      while (this.at < head) {
        const type = this.varint(source), at = body + shift;
        if (type >= 12) {
          const length = (type - (type & 1 ? 13 : 12)) / 2;
          values.push(type & 1 ? this.text(source, body, body + length) : null);
          body += length;
          continue;
        }
        const length = [0, 1, 2, 3, 4, 6, 8, 8, 0, 0, 0, 0][type];
        if (body + length > source.length) throw new Error(DAMAGED);
        switch (type) {
          case 1: values.push(view.getInt8(at)); break;
          case 2: values.push(view.getInt16(at)); break;
          case 3: values.push(view.getInt8(at) * 65536 + view.getUint16(at + 1)); break;
          case 4: values.push(view.getInt32(at)); break;
          case 5: values.push(view.getInt16(at) * 4294967296 + view.getUint32(at + 2)); break;
          case 6: { const wide = view.getBigInt64(at), number = Number(wide); values.push(Number.isSafeInteger(number) ? number : wide); break; }
          case 7: values.push(view.getFloat64(at)); break;
          case 8: values.push(0); break;
          case 9: values.push(1); break;
          default: values.push(null);
        }
        body += length;
      }
      if (rowid >= 0) values[rowid] = row;
      yield values;
    }
  }

  /** How many rows a table has, without reading them. */
  count(table: SqliteTable): number {
    let rows = 0;
    for (const _ of this.cells(table.root, table.withoutRowid)) rows++;
    return rows;
  }

  /** A table's rows as texts, in the order of `columnsOf`. */
  *rows(table: SqliteTable): Generator<string[]> {
    // Computed columns are not in the file; a table without row numbers stores its key first.
    const stored = table.columns.filter((column) => column.stored);
    const order = table.withoutRowid ? [...stored.filter((column) => column.primaryKey).sort((a, b) => a.primaryKey - b.primaryKey), ...stored.filter((column) => !column.primaryKey)] : stored;
    const places = stored.map((column) => order.indexOf(column)), rowid = table.rowid < 0 ? -1 : stored.indexOf(table.columns[table.rowid]);
    for (const values of this.records(table.root, table.withoutRowid, rowid))
      // A column added later is missing from the rows written before it.
      yield places.map((place, at) => place < values.length ? values[place] === null || values[place] === undefined ? "" : String(values[place]) : stored[at].fallback);
  }
}

export const isSqlite = (bytes: Uint8Array): boolean => new TextDecoder("latin1").decode(bytes.subarray(0, 16)) === "SQLite format 3\0";
/** The names of a table's columns that are in the file. */
export const columnsOf = (table: DatabaseTable): string[] => table.columns.filter((column) => column.stored).map((column) => column.name);

/** An OCEL 2.0 database: its tables of event and object types. */
export const isOcelDatabase = (tables: readonly { name: string }[]): boolean => {
  const names = new Set(tables.map((table) => table.name.toLowerCase()));
  return names.has("event_map_type") || names.has("object_map_type") || names.has("event_object");
};

/** Tables a framework keeps for itself: when a migration ran is no step of a case. */
const HOUSEKEEPING = /^(sqlite_\w+|django_(migrations|session|content_type|site|admin_log)|auth_(permission|group|group_permissions|user_groups|user_user_permissions)|alembic_version|schema_migrations|schema_version|ar_internal_metadata|flyway_schema_history|databasechangelog(lock)?|_prisma_migrations|__efmigrationshistory|knex_migrations(_lock)?|migrations|sequelizemeta|sessions?|android_metadata|room_master_table|z_(metadata|modelcache|primarykey))$/i;

/**
 * Round LM-C83: passwords and the keys of a sign-in. An export of a database holds them beside the names of its users, and
 * a log made of it went on with them into its table, its exports and saved analyses.
 */
const SECRET = /^(user_?)?((hashed|encrypted|crypted)_?)?(password|passwd|pwd)(_?(hash|digest|salt|hashed))?$|^salt$|^(access|refresh|id|session|remember|remember_me|auth|authentication|csrf|(password_?)?reset(_password)?|confirmation|activation)_?token$|^(api|private|secret)_?key$|^(api|client|otp|totp|two_factor|2fa)_?secret$|^(two_factor|2fa)_?recovery_?codes$/i;
/** Tables of how users sign in (better-auth's, NextAuth's, Laravel's, Rails'): each account's steps were taken for a case, not the ticket's. */
const SIGN_IN = /^((user|auth|oauth|personal)_?)?((access|refresh|reset|verification|password_?reset)_?)?(accounts?|sessions?|credentials?|tokens?|verifications?|identit(y|ies)|logins?|password_?resets?|authenticators?|passkeys?)$/i;
const SIGN_IN_KEY = /token|password|expire|provider/i;
const isSignIn = (table: DatabaseTable): boolean => SIGN_IN.test(table.name) && table.columns.some((column) => SECRET.test(column.name) || /^token$/i.test(column.name) || /^(identifier|provider_?id)$/i.test(column.name)) && table.columns.filter((column) => SIGN_IN_KEY.test(column.name)).length > 1;

const DATED = /date|time/i, DATED_NAME = /(^|_|[a-z])(at|on|date|time|timestamp|datum|zeit)$/i, NUMBER = /^-?\d+(\.\d+)?$/;
const two = (n: number) => String(n).padStart(2, "0");
const isoTime = (ms: number): string => {
  const date = new Date(ms), part = date.getUTCMilliseconds();
  return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())} ${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}${part ? `.${String(part).padStart(3, "0")}` : ""}+00:00`;
};
/** SQLite has no type for times: many programs store them as Unix seconds or milliseconds, or as Julian days. */
export function numberedTimes(name: string, type: string, sample: readonly string[]): ((value: string) => string) | null {
  if (!DATED.test(type) && !DATED_NAME.test(name)) return null;
  const numbers = sample.filter((value) => value !== "" && value !== "0");
  if (!numbers.length || !numbers.every((value) => NUMBER.test(value))) return null;
  const within = (low: number, high: number) => numbers.every((value) => Number(value) >= low && Number(value) <= high);
  // From 1990 to 2100, in each unit.
  const unit = within(6.3e8, 4.1e9) ? 1000 : within(6.3e11, 4.1e12) ? 1 : within(6.3e14, 4.1e15) ? 0.001 : 0;
  const read = unit ? (value: number) => Math.round(value * unit) : /date|time/i.test(type) && within(2447892, 2488070) ? (value: number) => Math.round((value - 2440587.5) * 86_400_000) : null;
  return read && ((value) => value === "" || value === "0" || !NUMBER.test(value) ? "" : isoTime(read(Number(value))));
}

interface Loaded { table: DatabaseTable; names: string[]; rows: string[][]; }

const NAMING = [/^(name|title|label|bezeichnung|titel|nom|nombre|naam)$/i, /^(full|display|short)_?name$/i, /_?(name|title|label)$/i, /^(username|login|user_?name|e?_?mail|code|description|value|text)$/i];
/** When a row was written or last seen: a table of names may have these and still be one. */
const KEPT_DATE = /^(created|updated|modified|changed|deleted|inserted|last_?\w*|date_?joined|joined|registered|since|valid|active)(_?(at|on|date|time|from|to|login|seen|by))?$/i;
/** The largest table whose ids are replaced by its names. */
const NAMES_TABLE = 20_000;

/** The names a table's ids stand for (its id column's index, and the name of each row), if it is a table of names. */
function namesOf({ table, names, rows }: Loaded): { key: number; shown: string[]; column: string[] } | null {
  if (!rows.length || rows.length > NAMES_TABLE) return null;
  const stored = table.columns.filter((column) => column.stored), keys = stored.filter((column) => column.primaryKey).length;
  // Round LM-C86: a table made without naming its key ("CREATE TABLE statuses (id int, name varchar(30))") goes by its "id" or "status_id", another one on every row.
  const own = [/^id$/i, new RegExp(`^${singular(plain(unmarked(table.name)))}(id|key|no|nr)$`, "i")].map((named) => stored.findIndex((column) => named.test(column.name) || named.test(plain(column.name)))).find((at) => at >= 0) ?? -1;
  const key = keys ? stored.findIndex((column) => column.primaryKey === 1) : own >= 0 && new Set(rows.map((row) => row[own])).size === rows.length ? own : -1;
  if (key < 0 || keys > 1) return null;
  // A table with dates of its own (orders, tickets) holds things that happen, not names.
  const sample = rows.slice(0, SAMPLE);
  if (stored.some((column, at) => !KEPT_DATE.test(column.name) && (DATED.test(column.type) || sample.every((row) => /^(\d{4}-\d\d-\d\d.*)?$/.test(row[at])) && sample.some((row) => row[at])))) return null;
  if (sample.some((row) => !/^\d+$/.test(row[key]) && !/^[0-9a-f-]{32,36}$/i.test(row[key]))) return null;
  const told = (values: string[]) => { const kinds = new Set(values); return kinds.size === values.length && !kinds.has("") && !values.every((value) => NUMBER.test(value)); };
  const first = names.findIndex((name) => /^first_?name$/i.test(name)), last = names.findIndex((name) => /^(last_?name|surname)$/i.test(name));
  for (const [place, naming] of NAMING.entries()) {
    if (place === 2 && first >= 0 && last >= 0) {
      const shown = rows.map((row) => `${row[first]} ${row[last]}`.trim());
      if (told(shown)) return { key, shown, column: [names[first], names[last]] };
    }
    for (const [at, name] of names.entries()) {
      if (at === key || !naming.test(name) || place === 2 && (at === first || at === last)) continue;
      const shown = rows.map((row) => row[at].trim());
      if (told(shown)) return { key, shown, column: [name] };
    }
  }
  return null;
}

/** "tblStatus", "tbl_status": without the word for a table. */
const unmarked = (name: string) => name.replace(/^tbl_?(?=\p{L})/iu, "");
const plain = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const singular = (word: string) => word.replace(/ies$/, "y").replace(/(ss|tus|x|ch|sh)es$/, "$1").replace(/([^s])s$/, "$1");

/** Every id that stands for a row of a table of names shown as that name: "status_id" 3 as "status" "Approved". The meanings, by table and column. */
function showNames(tables: Loaded[]): { meanings: Map<Loaded, Array<ReadonlyMap<string, string> | undefined>>; naming: DatabaseTable[] } {
  const meanings = new Map<Loaded, Array<ReadonlyMap<string, string> | undefined>>();
  const byName = new Map(tables.map((loaded) => [loaded.table.name.toLowerCase(), loaded]));
  const known = new Map(tables.map((loaded) => [loaded, namesOf(loaded)] as const));
  const used = new Map<Loaded, string>();
  const called = ({ table }: Loaded) => [table.name, table.name.replace(/^[^_]+_/, ""), unmarked(table.name)].map((name) => singular(plain(name)));
  for (const loaded of tables) {
    const stored = loaded.table.columns.filter((column) => column.stored);
    stored.forEach((column, at) => {
      const declared = column.references && byName.get(column.references.table.toLowerCase());
      // Without a declared reference: "status_id" for the table "status", "statuses" or "app_status".
      const word = /^(.+?)_?id$/i.exec(column.name)?.[1];
      const target = declared ?? (word && !column.primaryKey ? tables.find((other) => other !== loaded && known.get(other) && called(other).includes(singular(plain(word))))
        // Round LM-C226: "from_status_id" and "to_status_id" of a ticket's history, both for the table "statuses".
        ?? tables.find((other) => other !== loaded && known.get(other) && called(other).includes(singular(plain(/[a-z\d]_([^_]+)$/i.exec(word)?.[1] ?? /[a-z\d]([A-Z][a-z]+)$/.exec(word)?.[1] ?? "")))) : undefined);
      const names = target && target !== loaded ? known.get(target) : null;
      if (!target || !names || column.primaryKey) return;
      const shown = new Map(target.rows.map((row, index) => [row[names.key], names.shown[index]]));
      const filled = loaded.rows.filter((row) => row[at] !== "");
      if (!filled.length || filled.filter((row) => shown.has(row[at])).length < 0.95 * filled.length) return;
      for (const row of loaded.rows) row[at] = shown.get(row[at]) ?? row[at];
      const own = meanings.get(loaded) ?? [];
      own[at] = shown;
      meanings.set(loaded, own);
      const short = column.name.replace(/_?id$/i, "");
      if (short && !loaded.names.some((name, index) => index !== at && plain(name) === plain(short))) loaded.names[at] = short;
      if (!used.has(target) || plain(singular(plain(target.table.name))).endsWith(plain(loaded.names[at]))) used.set(target, loaded.names[at]);
    });
  }
  // The table of names itself is told by its names from here on, so that its other columns still join.
  for (const [target, column] of used) {
    const { key, shown, column: from } = known.get(target)!;
    const gone = new Set(from.map((name) => target.names.indexOf(name)).filter((at) => at !== key));
    target.rows.forEach((row, index) => { row[key] = shown[index]; });
    target.names[key] = column;
    const keep = target.names.map((_, at) => at).filter((at) => !gone.has(at) && !KEPT_DATE.test(target.names[at]) && !/^(password|passwd|password_hash|is_superuser|is_staff|is_active)$/i.test(target.names[at]));
    target.rows = target.rows.map((row) => keep.map((at) => row[at]));
    target.names = keep.map((at) => target.names[at]);
  }
  return { meanings, naming: [...used.keys()].map(({ table }) => table) };
}

/** The words every table's name starts with ("shop_order", "shop_payment"): the application's, not the table's. */
function sharedPrefix(names: readonly string[]): string {
  const first = /^([^_]+_)/.exec(names[0] ?? "")?.[1];
  return first && names.length > 1 && names.every((name) => name.startsWith(first) && name.length > first.length) ? first : "";
}

export interface SqliteSheets {
  /** The tables read, as the sheets of a workbook. */
  sheets: WorkbookSheet[];
  /** A log too large to be read beside other tables: written out as CSV, piece by piece. */
  large?: { name: string; rows: number; parts: string[] };
  /** The tables of names whose ids are shown as those names. */
  naming: string[];
  /** The tables not read, for their size or because one was asked for. */
  others: Array<{ name: string; rows: number }>;
  /** Round LM-C83: the columns of passwords and sign-in keys left out. */
  secret: string[];
}

const cell = (text: string) => /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text;

/** The tables that are not a framework's own, and those with rows by the name they are shown and picked by. */
export function countedTables(file: TableSource) {
  const kept = file.tables.filter((table) => !HOUSEKEEPING.test(table.name) && !isSignIn(table)), prefix = sharedPrefix(kept.map((table) => table.name).filter((name) => name !== "auth_user"));
  // Round LM-C370: Access's tables are often called "tblOrders", to be told from its queries and forms.
  const own = (name: string) => prefix && name.startsWith(prefix) ? name.slice(prefix.length) : unmarked(name), taken = new Map<string, number>();
  for (const { name } of kept) taken.set(own(name), (taken.get(own(name)) ?? 0) + 1);
  const shownName = (table: DatabaseTable) => taken.get(own(table.name)) === 1 ? own(table.name) : table.name;
  return { kept, shownName, counted: kept.map((table) => ({ table, name: shownName(table), rows: file.count(table) })).filter(({ rows }) => rows > 0) };
}

/** The tables of a database as the sheets of a workbook; null for an OCEL 2.0 database. `only` reads that table alone. */
export const sqliteSheets = (data: ArrayBuffer, only?: string, most?: number): SqliteSheets | null => wholly(sqliteSheetsSlices(data, only, most));
export const sqliteSheetsSlices = (data: ArrayBuffer, only?: string, most?: number): Slices<SqliteSheets | null> => databaseSheets(new SqliteFile(new Uint8Array(data)), only, most);
/** The same of any database's tables. */
export function* databaseSheets(file: TableSource, only?: string, most = SQLITE_ROWS): Slices<SqliteSheets | null> {
  if (isOcelDatabase(file.tables)) return null;
  const known = new Set(file.tables.map((table) => table.name.toLowerCase()));
  if (known.has("urls") && known.has("visits") || known.has("moz_places")) throw new Error("this is a browser's history. Open it under Tools, “Acquire source data”, as a Chrome or Firefox history database.");
  const { kept, shownName, counted } = countedTables(file);
  if (!counted.length) throw new Error(kept.length
    ? "the tables of this database are empty. If the program using it is still open, its last changes may be in a file of the same name ending in “-wal”: close that program and open the database again."
    : `this database holds no tables${file.views.length ? ", only views. Export the view with the log as CSV and open that file" : ""}.`);
  type Counted = typeof counted[number];
  const secret = new Set<string>();
  const timesOf = (table: DatabaseTable, sample: readonly string[][]) => table.columns.filter((column) => column.stored).map((column, at) => numberedTimes(column.name, column.type, sample.map((row) => row[at])));
  const load = function* ({ table }: Counted): Slices<Loaded> {
    const rows: string[][] = [];
    for (const row of file.rows(table)) if (rows.push(row) % 256 === 0) yield;
    const step = Math.max(1, Math.floor(rows.length / SAMPLE)), sample: string[][] = [];
    for (let row = 0; row < rows.length; row += step) sample.push(rows[row]);
    timesOf(table, sample).forEach((times, at) => { if (times) for (const row of rows) row[at] = times(row[at]); });
    // A column nothing was ever written to says nothing of a case.
    const filled = columnsOf(table).map((name, at) => {
      const has = rows.some((row) => row[at] !== "");
      if (has && SECRET.test(name)) secret.add(name);
      return has && !SECRET.test(name);
    });
    return { table: { ...table, columns: table.columns.filter((column) => column.stored).filter((_, at) => filled[at]) }, names: columnsOf(table).filter((_, at) => filled[at]), rows: filled.every(Boolean) ? rows : rows.map((row) => row.filter((_, at) => filled[at])) };
  };
  const loadAll = function* (tables: readonly Counted[]): Slices<Loaded[]> { const loaded: Loaded[] = []; for (const table of tables) loaded.push(yield* load(table)); return loaded; };
  const head = ({ table }: Counted) => { const rows: string[][] = []; for (const row of file.rows(table)) if (rows.push(row) >= SAMPLE) break; return rows; };
  let chosen = only === undefined ? counted : counted.filter(({ name }) => name === only);
  if (chosen.reduce((sum, { rows }) => sum + rows, 0) > most) {
    // Too much to hold side by side: the table that looks most like a log, with the names its ids stand for.
    const score = (counted: Counted) => {
      const rows = head(counted), times = timesOf(counted.table, rows);
      return [...sheetLogScore([columnsOf(counted.table), ...rows.map((row) => row.map((value, at) => times[at]?.(value) ?? value))]).slice(0, 2), counted.rows];
    };
    chosen = [chosen.map((counted) => ({ counted, score: score(counted) })).reduce((best, next) => { const at = next.score.findIndex((value, index) => value !== best.score[index]); return at >= 0 && next.score[at] > best.score[at] ? next : best; }).counted];
  }
  const others = counted.filter((table) => !chosen.includes(table)).map(({ name, rows }) => ({ name, rows }));
  const names = yield* loadAll(counted.filter((table) => !chosen.includes(table) && table.rows <= NAMES_TABLE));
  if (chosen[0].rows > most) {
    const [{ table, name, rows }] = chosen, sample = head(chosen[0]), times = timesOf(table, sample);
    const loaded: Loaded = { table, names: columnsOf(table), rows: sample }, found = showNames([loaded, ...names]), meanings = found.meanings.get(loaded) ?? [];
    const open = loaded.names.map((column) => !SECRET.test(column));
    for (const [at, shown] of open.entries()) if (!shown) secret.add(loaded.names[at]);
    const parts = [`${loaded.names.filter((_, at) => open[at]).map(cell).join(",")}\n`];
    let lines: string[] = [];
    const flush = () => { if (lines.length) parts.push(`${lines.join("\n")}\n`); lines = []; };
    for (const row of file.rows(table)) {
      lines.push(row.map((value, at) => cell(times[at]?.(value) ?? meanings[at]?.get(value) ?? value)).filter((_, at) => open[at]).join(","));
      if (lines.length >= 5_000) { flush(); yield; }
    }
    flush();
    return { sheets: [], large: { name, rows, parts }, naming: found.naming.map(shownName), others, secret: [...secret] };
  }
  const loaded = yield* loadAll(chosen);
  const { naming } = showNames([...loaded, ...names]);
  // A table that held nothing but the names shown has no more to add.
  return { sheets: loaded.filter(({ table, names }) => names.length > 1 || !naming.some((other) => other.name === table.name)).map(({ table, names, rows }) => ({ name: shownName(table), hidden: false, rows: [names, ...rows] })), naming: naming.map(shownName), others, secret: [...secret] };
}
