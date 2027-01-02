// Round LM-C370: tables R keeps in files of its own (.rds, .rda, .RData).
//
// Many who look at processes do so in R, with the packages of bupaR: its logs are saved with saveRDS() or save(). A log of
// bupaR says itself which of its columns is the case, the step, its time and who did it. The file is R's "serialization":
// one value after the other, each with its kind and its attributes. Written down in "R Internals", 1.8 and 1.10.
import { type DataColumn, type DataTable, type NamedRoles, clockText, dayText, looseText, numberText, zonedText } from "./data-tables";

/** What a file holds; `attributes` of a table are its columns' names and its classes. */
type RValue = { kind: number; values?: Int32Array | Float64Array | (string | null)[] | RValue[]; attributes: Map<string, RValue>; name?: string };
const NOTHING: RValue = { kind: 0, attributes: new Map() };
const NA = -(2 ** 31);
const DAMAGED = "this R file is damaged or ends in the middle. Save it in R once more with saveRDS(log, \"log.rds\"), and open that file.";
/** Kinds whose inside no table needs: functions, environments, pointers. */
class Unread extends Error {}

class RReader {
  private at = 0;
  private readonly view: DataView;
  private readonly met: RValue[] = [];
  private readonly western = new TextDecoder("windows-1252");
  private letters = this.western;
  private readonly loose = looseText((bytes) => this.letters.decode(bytes));
  constructor(private readonly bytes: Uint8Array) { this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length); }

  int(): number { const value = this.view.getInt32(this.at); this.at += 4; return value; }
  skip(count: number): void { this.at += count; }
  take(count: number): Uint8Array { if (count < 0 || this.at + count > this.bytes.length) throw new RangeError(DAMAGED); return this.bytes.subarray(this.at, this.at += count); }
  private length(): number { const size = this.int(); return size === -1 ? this.int() * 2 ** 32 + (this.int() >>> 0) : size; }

  /** Before the first value: how it is written, and which letters. */
  start(): void {
    const form = String.fromCharCode(...this.take(2));
    if (form !== "X\n") throw new Error(form === "A\n" ? "this R file is written as text (ascii = TRUE), which cannot be opened. Save it in R once more with saveRDS(log, \"log.rds\"), and open that file." : DAMAGED);
    const version = this.int();
    this.skip(8);
    if (version === 3) { const name = String.fromCharCode(...this.take(this.int())); try { this.letters = new TextDecoder(name); } catch { /* an unknown name */ } }
    else if (version !== 2) throw new Error(DAMAGED);
  }

  private known(value: RValue): RValue { this.met.push(value); return value; }

  private text(flags: number): string | null {
    const size = this.int();
    if (size < 0) return null;
    const bytes = this.take(size);
    // A text says itself when it is Latin-1 or UTF-8; any other is in the letters of the computer it was written on, UTF-8 on nearly all.
    return flags >> 12 & 4 ? this.western.decode(bytes) : this.loose(bytes);
  }

  value(): RValue { return this.item(this.int()); }

  private item(flags: number): RValue {
    const kind = flags & 255, tagged = (flags & 1 << 10) !== 0;
    const attributes = () => flags & 1 << 9 ? named(this.value()) : new Map<string, RValue>();
    switch (kind) {
      case 0: case 241: case 242: case 250: case 251: case 252: case 253: case 254: return NOTHING;
      case 1: { const symbol: RValue = { kind, attributes: new Map() }; this.int(); symbol.name = this.text(0) ?? "NA"; return this.known(symbol); }
      case 255: { const found = this.met[(flags >>> 8 || this.int()) - 1]; if (!found) throw new Error(DAMAGED); return found; }
      // A list of pairs: each has a name, a value and the next.
      case 2: case 5: case 6: case 17: {
        const list: RValue[] = [], names: (string | null)[] = [], own = attributes();
        for (let next = flags, first = true, tag = tagged; ; first = false) {
          if (!first) { const form = next & 255; if (next & 1 << 9) this.value(); if (form !== 2 && form !== 6) break; }
          names.push(tag ? this.value().name ?? null : null);
          list.push(this.value());
          next = this.int();
          if ((next & 255) === 254 || (next & 255) === 0) break;
          if ((next & 255) !== 2 && (next & 255) !== 6) { this.item(next); break; }
          tag = (next & 1 << 10) !== 0;
        }
        own.set("names", { kind: 16, values: names, attributes: new Map() });
        return { kind, values: list, attributes: own };
      }
      case 3: { attributes(); this.value(); this.value(); this.value(); return NOTHING; }
      case 4: { this.int(); const place = this.known({ kind, attributes: new Map() }); for (let part = 0; part < 4; part++) this.value(); return place; }
      case 7: case 8: this.take(this.int()); return NOTHING;
      case 9: return { kind, values: [this.text(flags)], attributes: new Map() };
      case 10: case 13: { const count = this.length(); this.room(count * 4); const values = new Int32Array(count); for (let row = 0; row < count; row++) values[row] = this.view.getInt32(this.at + row * 4); this.at += count * 4; return { kind, values, attributes: attributes() }; }
      case 14: { const count = this.length(); this.room(count * 8); const values = new Float64Array(count); for (let row = 0; row < count; row++) values[row] = this.view.getFloat64(this.at + row * 8); this.at += count * 8; return { kind, values, attributes: attributes() }; }
      case 15: { this.take(this.length() * 16); return { kind, attributes: attributes() }; }
      case 16: { const count = this.length(); this.room(count * 8); const values: (string | null)[] = []; for (let row = 0; row < count; row++) values.push(this.text(this.int())); return { kind, values, attributes: attributes() }; }
      case 19: case 20: { const count = this.length(); this.room(count * 4); const values: RValue[] = []; for (let row = 0; row < count; row++) values.push(this.value()); return { kind, values, attributes: attributes() }; }
      case 22: { const place = this.known({ kind, attributes: new Map() }); this.value(); this.value(); attributes(); return place; }
      case 23: { const place = this.known({ kind, attributes: new Map() }); attributes(); return place; }
      case 24: this.take(this.length()); attributes(); return NOTHING;
      case 25: attributes(); return NOTHING;
      case 247: case 248: case 249: { this.int(); for (let count = this.int(); count > 0; count--) this.text(this.int()); return this.known({ kind, attributes: new Map() }); }
      case 238: return this.short();
      default: throw new Unread();
    }
  }
  private room(size: number): void { if (!(size >= 0) || this.at + size > this.bytes.length) throw new RangeError(DAMAGED); }

  /** A column R kept in few words: numbers from one to a thousand, or those of another column not written as text yet. */
  private short(): RValue {
    const [form] = this.value().values as RValue[], state = this.value(), attributes = named(this.value()), name = form?.name ?? "";
    const parts = state.values as RValue[] | undefined;
    if (/^compact_(?:int|real)seq$/.test(name)) {
      const [count, first, step] = state.values as Float64Array, values = new Float64Array(count);
      for (let row = 0; row < count; row++) values[row] = first + row * step;
      return { kind: 14, values, attributes };
    }
    if (name === "deferred_string" && parts?.[0]) { const from = parts[0], own = from.values as Int32Array | Float64Array; return { kind: 16, values: Array.from(own, (value) => missing(value) ? null : numberText(value)), attributes }; }
    if (/^wrap_/.test(name) && parts?.[0]) return { ...parts[0], attributes: attributes.size ? attributes : parts[0].attributes };
    throw new Unread();
  }

  /** The values of a file of save(), until one comes that cannot be read. */
  *saved(): Generator<[string, RValue]> {
    for (let flags = this.int(); (flags & 255) === 2; flags = this.int()) {
      if (flags & 1 << 9) this.value();
      const name = flags & 1 << 10 ? this.value().name ?? "" : "";
      yield [name, this.value()];
    }
  }
}

const missing = (value: number) => value === NA || Number.isNaN(value);
function named(list: RValue): Map<string, RValue> {
  const names = list.attributes.get("names")?.values as (string | null)[] | undefined, out = new Map<string, RValue>();
  (list.values as RValue[] | undefined)?.forEach((value, at) => { const name = names?.[at]; if (name) out.set(name, value); });
  return out;
}
const words = (value: RValue | undefined): string[] => value?.kind === 16 ? (value.values as (string | null)[]).map((text) => text ?? "") : value?.name !== undefined ? [value.name] : [];
const classes = (value: RValue): string[] => words(value.attributes.get("class"));

/** What each row of a column holds; null for one of no plain values. */
function cells(column: RValue): ((row: number) => string) | null {
  const kinds = classes(column), { kind, values } = column;
  if (!values) return null;
  if (kind === 16) { const texts = values as (string | null)[]; return (row) => texts[row] ?? ""; }
  if (kind === 19) {
    // A list a row, such as the tags of a ticket.
    const each = (values as RValue[]).map((value) => value.kind === 0 ? () => "" : value.attributes.has("names") || kinds.length && !kinds.includes("AsIs") && !kinds.some((one) => /list_of/.test(one)) ? null : cells(value));
    if (each.some((one) => one === null)) return null;
    return (row) => { const own = (values as RValue[])[row]; return Array.from({ length: own.values?.length ?? 0 }, (_, at) => each[row]!(at)).join(", "); };
  }
  if (kind !== 10 && kind !== 13 && kind !== 14) return null;
  const numbers = values as Int32Array | Float64Array, has = (row: number) => !missing(numbers[row]);
  const levels = column.attributes.get("levels");
  if (kinds.includes("factor") && levels) { const names = words(levels); return (row) => names[numbers[row] - 1] ?? ""; }
  if (kinds.includes("integer64")) {
    const bits = new BigInt64Array(numbers.buffer, numbers.byteOffset, numbers.length), none = -(2n ** 63n);
    return (row) => bits[row] === none ? "" : bits[row].toString();
  }
  if (kinds.includes("Date")) return (row) => has(row) ? dayText(numbers[row]) : "";
  if (kinds.includes("POSIXct")) { const text = zonedText(words(column.attributes.get("tzone"))[0] ?? ""); return (row) => has(row) ? text(Math.round(numbers[row] * 1e6) / 1e3) : ""; }
  if (kinds.includes("hms") || kinds.includes("ITime")) return (row) => has(row) ? clockText(numbers[row]) : "";
  if (kind === 10) return (row) => has(row) ? numbers[row] ? "TRUE" : "FALSE" : "";
  // Haven keeps the words of SPSS and Stata beside their codes.
  const labels = column.attributes.get("labels"), named = labels && kinds.some((one) => /labelled/.test(one)) ? new Map(Array.from((labels.values ?? []) as Float64Array, (value, at) => [value, words(labels.attributes.get("names"))[at]])) : null;
  return (row) => has(row) ? named?.get(numbers[row]) ?? numberText(numbers[row]) : "";
}

const isTable = (value: RValue): boolean => value.kind === 19 && classes(value).includes("data.frame");
/** A table with its columns; `roles`: as bupaR's logs say them. */
function table(value: RValue, name: string): DataTable {
  const names = words(value.attributes.get("names")), columns: DataColumn[] = [], skipped: string[] = [], held = value.values as RValue[];
  // How many rows it has stands at its rows' names: none and the count, or a name each.
  const called = value.attributes.get("row.names"), rows = called?.kind === 16 ? called.values!.length : called?.values?.length === 2 && missing(Number(called.values[0])) ? Math.abs(Number(called.values[1])) : called?.values?.length ?? 0;
  held.forEach((column, at) => {
    const label = names[at] || `V${at + 1}`, own = column.attributes.has("dim") || column.values?.length !== rows ? null : cells(column);
    // bupaR's number of each row, which only it needs.
    if (label === ".order") return;
    if (own) columns.push({ name: label, at: own }); else skipped.push(label);
  });
  const said = (key: string) => { const column = words(value.attributes.get(key))[0]; return column && columns.some((one) => one.name === column) ? column : undefined; };
  const roles: NamedRoles = { caseColumn: said("case_id"), activityColumn: said("activity_id"), timestampColumn: said("timestamp"), resourceColumn: said("resource_id"), lifecycleColumn: said("lifecycle_id") };
  return { name, rows, columns, skipped, ...(roles.caseColumn && roles.activityColumn && roles.timestampColumn ? { roles } : {}) };
}

/** The tables in a file of saveRDS() or save(), unpacked; a list of tables gives each. */
export function rTables(bytes: Uint8Array, name: string): DataTable[] {
  const reader = new RReader(bytes), tables: DataTable[] = [];
  const add = (value: RValue, called: string) => {
    if (isTable(value)) tables.push(table(value, called));
    else if (value.kind === 19 && !classes(value).length) { const names = words(value.attributes.get("names")); (value.values as RValue[]).forEach((one, at) => { if (isTable(one)) tables.push(table(one, names[at] || `${called} ${at + 1}`)); }); }
  };
  try {
    if (/^RD[XAB][23]\n$/.test(String.fromCharCode(...bytes.subarray(0, 5)))) {
      if (bytes[2] !== 0x58) throw new Error("this R file is written as text (ascii = TRUE), which cannot be opened. Save it in R once more with saveRDS(log, \"log.rds\"), and open that file.");
      reader.skip(5); reader.start();
      for (const [called, value] of reader.saved()) add(value, called);
    } else { reader.start(); add(reader.value(), name); }
  } catch (cause) {
    if (cause instanceof RangeError) throw new Error(DAMAGED);
    // A function or a fitted model beside the tables: what came before it is read.
    if (!(cause instanceof Unread)) throw cause;
    if (!tables.length) throw new Error("this R file begins with something that is no table (a function or a model). Save the table alone with saveRDS(log, \"log.rds\"), and open that file.");
  }
  if (!tables.length) throw new Error("this R file holds no data frame. Save the log's table with saveRDS(log, \"log.rds\"), and open that file.");
  return tables;
}
