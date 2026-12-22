// Round LM-C75: database dumps (.sql) open as logs.
//
// mysqldump, pg_dump, phpMyAdmin, SQL Server's "Generate Scripts" and SQLite's
// .dump write a database as text: how each table is made, then its rows as
// INSERT statements or, from PostgreSQL, as COPY blocks. The tables are read
// out of it and open as those of a SQLite file do. What else a dump says
// (settings, indexes, procedures) is passed over.
import type { DatabaseTable, TableSource } from "./sqlite-tables";
import { tableColumns } from "./sqlite-tables";
import type { Slices } from "./slices";

/** Dumps above this size are longer than a browser's text may be. */
export const DUMP_LIMIT = 400 << 20;

const ESCAPED: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "" };
const NAME = String.raw`(?:"(?:[^"]|"")*"|\x60(?:[^\x60]|\x60\x60)*\x60|\[[^\]]*\]|[\p{L}\p{N}_$#]+)`;
const FULL_NAME = String.raw`${NAME}(?:\s*\.\s*${NAME})*`;
const CREATE = new RegExp(String.raw`create\s+(?:(?:global|local|temporary|temp|unlogged|column|row)\s+)*table\s+(?:if\s+not\s+exists\s+)?(${FULL_NAME})\s*(?=\()`, "iuy");
const INSERT = new RegExp(String.raw`(?:insert|replace)\s+(?:(?:ignore|low_priority|delayed|or\s+\w+)\s+)*(?:into\s+)?(${FULL_NAME})\s*(?:\(([^()]*)\)\s*)?(?:overriding\s+\w+\s+value\s+)?values?\s*(?=\()`, "iuy");
const COPY = new RegExp(String.raw`copy\s+(${FULL_NAME})\s*(?:\(([^()]*)\)\s*)?from\s+stdin[^;\n]*;?[^\n]*\n`, "iuy");
const ALTER = new RegExp(String.raw`alter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?(${FULL_NAME})`, "iuy");
const PRIMARY = new RegExp(String.raw`primary\s+key\s*(?:clustered\s*|nonclustered\s*|using\s+\w+\s*)?\(\s*(${NAME})\s*(?:asc|desc)?\s*\)`, "iu");
const FOREIGN = new RegExp(String.raw`foreign\s+key\s*\(\s*(${NAME})\s*\)\s*references\s+(${FULL_NAME})`, "giu");

const bare = (name: string) => /^["`[]/.test(name) ? name.slice(1, -1).replace(/""/g, '"').replace(/``/g, "`") : name;
/** A name without its database or schema: "orders" for `shop`.`orders` or public.orders. */
const tableName = (name: string) => bare(name.match(new RegExp(NAME, "gu"))?.pop() ?? name);
const listed = (names: string | undefined) => names?.match(new RegExp(NAME, "gu"))?.map(bare);

interface DumpTable extends DatabaseTable { rows: string[][]; }

/** The tables of a dump with their rows. */
export function* readDump(text: string): Slices<TableSource> {
  const tables = new Map<string, DumpTable>(), backslashes = /^[^\n]*(mysql|mariadb|phpmyadmin)/im.test(text.slice(0, 4096)) || /`/.test(text.slice(0, 1 << 16));
  // SQL Server's scripts write a statement a line, often without ";", and GO between batches.
  const lines = /^\s*go\s*$/im.test(text.slice(0, 1 << 16)) || /\[dbo\]\s*\./i.test(text.slice(0, 1 << 16));
  const tableOf = (name: string, columns?: readonly string[]): DumpTable => {
    const key = tableName(name).toLowerCase();
    let table = tables.get(key);
    // Rows alone, without how their table is made.
    if (!table) tables.set(key, table = { name: tableName(name), columns: (columns ?? []).map((column) => ({ name: column, type: "", primaryKey: 0, fallback: "", stored: true })), rows: [] });
    return table;
  };
  let at = 0;
  const end = text.length;
  /** Past the quoted text that starts at `at`; its text when it is wanted. */
  const quoted = (wanted: boolean): string => {
    const quote = text[at], closing = quote === "[" ? "]" : quote;
    let out = "", from = ++at;
    for (; at < end; at++) {
      const code = text[at];
      if (code === "\\" && quote === "'" && backslashes) {
        if (wanted) out += text.slice(from, at) + (ESCAPED[text[at + 1]] ?? text[at + 1] ?? "");
        from = ++at + 1;
      } else if (code === closing) {
        if (text[at + 1] !== closing || closing === "]") break;
        if (wanted) out += text.slice(from, at + 1);
        from = ++at + 1;
      }
    }
    if (wanted) out += text.slice(from, at);
    at++;
    return out;
  };
  /** Past a comment that starts at `at`, if one does. */
  const comment = (): boolean => {
    if (text.startsWith("--", at) || text[at] === "#" && backslashes) { const line = text.indexOf("\n", at); at = line < 0 ? end : line + 1; return true; }
    if (!text.startsWith("/*", at)) return false;
    // MySQL runs what is in /*!40000 ... */; there are only settings in it.
    const close = text.indexOf("*/", at + 2);
    at = close < 0 ? end : close + 2;
    return true;
  };
  /** Past a bracket and all in it, from its opening one. */
  const brackets = () => {
    for (let depth = 0; at < end;) {
      const code = text[at];
      if (code === "'" || code === '"' || code === "`") { quoted(false); continue; }
      if ((code === "-" || code === "/") && comment()) continue;
      at++;
      if (code === "(") depth++; else if (code === ")" && --depth === 0) return;
    }
  };
  /** To the end of the statement: its ";", or in SQL Server's scripts the next line that starts one (`whole`: only GO on a line of its own). */
  const finish = (whole = false) => {
    while (at < end) {
      const code = text[at];
      if (code === ";" && !whole) { at++; return; }
      if (code === "'" || code === '"' || code === "`") { quoted(false); continue; }
      if (code === "$") {
        // A function's body: $$ ... $$ or $body$ ... $body$.
        const tag = /^\$\w*\$/.exec(text.slice(at, at + 64))?.[0], close = tag ? text.indexOf(tag, at + tag.length) : -1;
        at = tag && close >= 0 ? close + tag.length : at + 1;
        continue;
      }
      if ((code === "-" || code === "/" || code === "#") && comment()) continue;
      if (lines && code === "\n" && (/^\n\s*go\s*(\r?\n|$)/i.test(text.slice(at, at + 16)) || !whole && /^\n\s*(insert|create|alter|set|use|update|print|exec)\b/i.test(text.slice(at, at + 24)))) { at++; return; }
      at++;
    }
  };
  /** The values in brackets at `at`: a text, a number, or the text a function is given (CAST(N'2025-03-01' AS date)). */
  const values = (): string[] => {
    const row: string[] = [];
    at++;
    while (at < end) {
      let value: string | null = null, plain = "", depth = 0, from = at;
      for (; at < end; ) {
        const code = text[at];
        if (code === "'") {
          plain += text.slice(from, at);
          const said = quoted(true);
          value ??= said;
          from = at;
        } else if (code === "(") { depth++; at++; }
        else if (code === ")" && depth) { depth--; at++; }
        else if (!depth && (code === "," || code === ")")) break;
        else at++;
      }
      plain = (plain + text.slice(from, at)).trim();
      row.push(value !== null ? /^(x|0x|_binary)$/i.test(plain) && value.includes("\0") ? "" : value : /^(null|default)$/i.test(plain) || /^0x[0-9a-f]+$/i.test(plain) ? "" : /^(true|false)$/i.test(plain) ? plain.toLowerCase() : plain);
      if (text[at++] === ")") break;
    }
    return row;
  };
  const add = (table: DumpTable, names: readonly string[] | undefined, row: string[]) => {
    if (!table.columns.length) table.columns = row.map((_, index) => ({ name: `column ${index + 1}`, type: "", primaryKey: 0, fallback: "", stored: true }));
    if (!names) { table.rows.push(table.columns.map((_, index) => row[index] ?? "")); return; }
    const out = table.columns.map(() => "");
    names.forEach((name, index) => { const place = table.columns.findIndex((column) => column.name.toLowerCase() === name.toLowerCase()); if (place >= 0) out[place] = row[index] ?? ""; });
    table.rows.push(out);
  };
  const matched = (pattern: RegExp) => { pattern.lastIndex = at; return pattern.exec(text); };
  let steps = 0;
  while (at < end) {
    if (++steps % 64 === 0) yield;
    if (/\s|;/.test(text[at])) { at++; continue; }
    if (comment()) continue;
    let found: RegExpExecArray | null;
    const letter = text[at].toLowerCase();
    if (letter === "c" && (found = matched(CREATE))) {
      const from = at;
      at = CREATE.lastIndex;
      brackets();
      const { columns } = tableColumns(text.slice(from, at), true), name = tableName(found[1]);
      for (const column of columns) if (column.references) column.references = { ...column.references, table: tableName(column.references.table) };
      if (!tables.has(name.toLowerCase())) tables.set(name.toLowerCase(), { name, columns, rows: [] });
      finish();
    } else if (letter === "c" && (found = matched(COPY))) {
      const names = listed(found[2]), table = tableOf(found[1], names);
      at = COPY.lastIndex;
      while (at < end) {
        let line = text.indexOf("\n", at);
        if (line < 0) line = end;
        const row = text.slice(at, line).replace(/\r$/, "");
        at = line + 1;
        if (row === "\\.") break;
        add(table, names, row.split("\t").map((cell) => cell === "\\N" ? "" : cell.includes("\\") ? cell.replace(/\\(.)/g, (_, mark: string) => ESCAPED[mark] ?? mark) : cell));
        if (table.rows.length % 256 === 0) yield;
      }
    } else if ((letter === "i" || letter === "r") && (found = matched(INSERT))) {
      const names = listed(found[2]), table = tableOf(found[1], names);
      at = INSERT.lastIndex;
      while (at < end) {
        add(table, names, values());
        if (table.rows.length % 256 === 0) yield;
        while (at < end && (/\s/.test(text[at]) || comment())) if (/\s/.test(text[at] ?? "")) at++;
        if (text[at] !== ",") break;
        at++;
        while (at < end && text[at] !== "(") at++;
      }
      if (!lines || text[at] === ";") finish();
    } else if (letter === "a" && (found = matched(ALTER))) {
      const from = at;
      finish();
      const said = text.slice(from, at), table = tables.get(tableName(found[1]).toLowerCase()), named = (name: string) => table?.columns.find((column) => column.name.toLowerCase() === bare(name).toLowerCase());
      const key = PRIMARY.exec(said), own = key && named(key[1]);
      if (own) own.primaryKey = 1;
      for (const [, column, target] of said.matchAll(FOREIGN)) { const owner = named(column); if (owner) owner.references = { table: tableName(target) }; }
    } else if (letter === "d" && /^delimiter\s+[^;\s]|^delimiter\s+;\S/i.test(text.slice(at, at + 24))) {
      // The procedures of a MySQL dump, up to where ";" ends a statement again: what they insert are no rows of it.
      const close = /^delimiter\s+;\s*$/gim;
      close.lastIndex = at + 9;
      at = close.exec(text) ? close.lastIndex : end;
    } else finish(lines && /^create\s+(or\s+alter\s+)?(proc|procedure|trigger|function|view)\b/i.test(text.slice(at, at + 48)));
  }
  const all = [...tables.values()];
  return { tables: all, views: [], count: (table) => (table as DumpTable).rows.length, rows: (table) => (table as DumpTable).rows };
}
