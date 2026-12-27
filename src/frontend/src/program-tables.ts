// Round LM-C228: the tables of a program's database as program-logs.ts and record-histories.ts read them, and the log they make.
import type { Slices } from "./slices";

/** A table as whatever holds it gives it: a database's, a CSV file or a sheet. */
export interface ProgramTable { name: string; columns: readonly string[]; count: number; rows(): Iterable<readonly string[]>; }
export type Get = (column: string) => string;
export interface Step { step: string; time: string; who: string; start: string; order: number; /** What `Log.detail` says of this one. */ detail: string; }
export interface Case { label: string; about: string[]; steps: Step[]; }

/** The steps and persons that several programs share. */
export const ASSIGNED = "Assigned", CUSTOMER = "Customer", FROM_CUSTOMER = "Message from customer", REPLY = "Reply", INTERNAL = "Internal note";

const two = (n: number) => String(n).padStart(2, "0");
/** A time as written; seconds, thousandths or millionths since 1970 as a date; nothing for a date that says there is none. */
export function moment(value: string): string {
  if (!value || /^0000-00-00|^0+$/.test(value)) return "";
  if (!/^\d{9,17}(\.\d+)?$/.test(value)) return value;
  const number = Number(value), at = new Date(number > 1e14 ? number / 1000 : number > 1e11 ? number : number * 1000), part = at.getUTCMilliseconds();
  return `${at.getUTCFullYear()}-${two(at.getUTCMonth() + 1)}-${two(at.getUTCDate())} ${two(at.getUTCHours())}:${two(at.getUTCMinutes())}:${two(at.getUTCSeconds())}${part ? `.${String(part).padStart(3, "0")}` : ""}+00:00`;
}
export const seconds = (from: string, to: string) => Math.abs(Date.parse(to.replace(" ", "T")) - Date.parse(from.replace(" ", "T"))) / 1000;
/** "closed successful" as a step: "Closed successful". */
export const asStep = (name: string) => name && name === name.toLowerCase() ? name.charAt(0).toUpperCase() + name.slice(1) : name;
/** Odoo keeps a name in each language: {"en_US": "Won"}. */
export function spoken(name: string): string {
  if (!name.startsWith("{")) return name;
  try { const said = JSON.parse(name) as Record<string, unknown>, first = said.en_US ?? Object.values(said)[0]; return typeof first === "string" ? first : name; } catch { return name; }
}

/** A table's name without its file's ending, its database and what a tool adds as it saves it: "issues" for "public.issues_202506301422.csv". */
export const tableName = (name: string) => name.replace(/^.*[/\\]/, "").replace(/\.(csv|tsv|txt)(\.gz)?$/i, "").toLowerCase().replace(/(?:[ _-]*\(\d+\)|[ _-]+(?:export|copy|kopie)|[ _-]\d{4}-?\d\d-?\d\d(?:[ _-]?\d{4,6})?)+$/, "").replace(/^(?:[a-z\d_]+\.)+/, "");

/** The tables of one program among those there are, by the names its makers gave them, whatever stands before those ("wp_"). */
export class Tables {
  readonly used = new Set<ProgramTable>();
  constructor(private readonly byName: ReadonlyMap<string, ProgramTable>, private readonly prefix: string) {}
  /** The first of the tables `names` that has the columns. */
  find(names: string | readonly string[], columns: readonly string[] = []): ProgramTable | undefined {
    for (const name of typeof names === "string" ? [names] : names) {
      const table = this.byName.get(this.prefix + name);
      if (table && holds(table, columns)) return table;
    }
    return undefined;
  }
  has(names: string | readonly string[], ...columns: string[]): boolean { return this.find(names, columns) !== undefined; }
  /** What a table that is not there would be called here. */
  called(name: string): string { return this.prefix + name; }
  /** Each row of a table; nothing where it is not there. */
  *each(names: string | readonly string[], visit: (get: Get) => void): Slices<void> {
    const table = this.find(names);
    if (table) yield* this.rowsOf(table, visit);
  }
  /** Each row of the table whose name ends so, whatever stands before it. */
  *eachEnding(name: string, visit: (get: Get) => void): Slices<void> {
    const table = this.all().find((one) => tableName(one.name).endsWith(name));
    if (table) yield* this.rowsOf(table, visit);
  }
  all(): ProgramTable[] { return [...this.byName.values()]; }
  usedNames(): string[] { return [...this.used].map(({ name }) => name); }
  *rowsOf(table: ProgramTable, visit: (get: Get) => void): Slices<void> {
    this.used.add(table);
    const places = new Map(table.columns.map((name, at) => [name.trim().toLowerCase(), at]));
    let row: readonly string[] = [], done = 0;
    const get: Get = (column) => { const at = places.get(column), value = at === undefined ? "" : row[at] ?? ""; return value === "NULL" || value === "\\N" ? "" : value; };
    for (row of table.rows()) { visit(get); if (++done % 512 === 0) yield; }
  }
  /** What the numbers of a table stand for: `columns` of each row, those that say something, with a blank between them. */
  *names(names: string | readonly string[], key: string, ...columns: string[]): Slices<Map<string, string>> {
    const found = new Map<string, string>();
    yield* this.each(names, (get) => { const said = columns.map((column) => spoken(get(column).trim())).filter(Boolean).join(" "); if (said) found.set(get(key), said); });
    return found;
  }
}
export const holds = (table: ProgramTable, columns: readonly string[]) => { const names = new Set(table.columns.map((name) => name.trim().toLowerCase())); return columns.every((column) => names.has(column)); };

/** The cases and their steps as they are read. */
export class Log {
  readonly cases = new Map<string, Case>();
  /** Round LM-C229: a column told of each step by itself: which quiz, given to whom. */
  detail = "";
  constructor(readonly about: readonly string[]) {}
  open(id: string, label: string, about: readonly (string | undefined)[] = []): void { this.cases.set(id, { label: label || id, about: about.map((value) => value ?? ""), steps: [] }); }
  has(id: string): boolean { return this.cases.has(id); }
  add(id: string, step: string, time: string, who = "", start = "", order = 0, detail = ""): void {
    const at = moment(time), from = moment(start);
    if (step && (at || from)) this.cases.get(id)?.steps.push({ step, time: at, who, start: from, order, detail });
  }
}

export interface Reader {
  program: string;
  told: string;
  /** The columns told of each case, in the order `Log.open` is given them. */
  about: readonly string[];
  /** The tables without which there is no log, by the names they may have, each with columns only it has. The first tells what stands before the names. */
  needs: ReadonlyArray<readonly [names: string | readonly string[], ...columns: string[]]>;
  /** The table that names the steps, kept by number in the history. */
  steps?: string;
  read(tables: Tables, log: Log): Slices<void>;
}
