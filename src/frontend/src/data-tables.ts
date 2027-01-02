// Round LM-C370: tables as programs for statistics keep them (R, SPSS, Stata, dBase, Python's Feather): by columns, each of a kind.
import type { DatabaseTable, TableSource } from "./sqlite-tables";

/** The columns a file itself names as the case, the step, its time, who did it and whether it began or ended. */
export interface NamedRoles { caseColumn?: string; activityColumn?: string; timestampColumn?: string; resourceColumn?: string; lifecycleColumn?: string; }
export interface DataColumn { name: string; /** What a row holds, as text; "" for nothing. */ at(row: number): string; }
export interface DataTable { name: string; rows: number; columns: DataColumn[]; /** Columns that hold no plain values. */ skipped: string[]; roles?: NamedRoles; }

/** Several such tables as those of a database. */
export const tableSource = (tables: readonly DataTable[]): TableSource => {
  const of = new Map<DatabaseTable, DataTable>(tables.map((table) => [{ name: table.name, columns: table.columns.map(({ name }) => ({ name, type: "", primaryKey: 0, fallback: "", stored: true })) }, table]));
  return { tables: [...of.keys()], views: [], count: (table) => of.get(table)!.rows, *rows(table) { yield* tableRows(of.get(table)!); } };
};
export function* tableRows(table: DataTable): Generator<string[]> { for (let row = 0; row < table.rows; row++) yield table.columns.map((column) => column.at(row)); }

const two = (value: number) => String(value).padStart(2, "0");
/** "2025-03-04" of a number of days since 1 January 1970. */
export function dayText(days: number): string {
  const date = new Date(Math.floor(days) * 86_400_000);
  return Number.isNaN(date.getTime()) ? "" : `${String(date.getUTCFullYear()).padStart(4, "0")}-${two(date.getUTCMonth() + 1)}-${two(date.getUTCDate())}`;
}
/** "08:05:30", or "08:05:30.25", of seconds since midnight (more than a day in hours). */
export function clockText(seconds: number): string {
  const sign = seconds < 0 ? "-" : "", ms = Math.round(Math.abs(seconds) * 1000), whole = Math.floor(ms / 1000), part = ms % 1000;
  return Number.isFinite(ms) ? `${sign}${two(Math.floor(whole / 3600))}:${two(Math.floor(whole / 60) % 60)}:${two(whole % 60)}${part ? `.${String(part).padStart(3, "0")}` : ""}` : "";
}
/** "2025-03-04 08:05:30" of milliseconds since 1970, as a clock without a zone shows them. */
export function timeText(ms: number): string {
  const whole = Math.round(ms), day = Math.floor(whole / 86_400_000);
  return Number.isFinite(whole) ? `${dayText(day)} ${clockText((whole - day * 86_400_000) / 1000)}` : "";
}
/** A column of points in time: days where none has a time of day. */
export const timesOrDays = (ms: (row: number) => number | null, rows: number, zone = ""): ((row: number) => string) => {
  let days = zone === "";
  for (let row = 0; days && row < rows; row++) { const value = ms(row); if (value !== null && Math.round(value) % 86_400_000 !== 0) days = false; }
  return (row) => { const value = ms(row); return value === null ? "" : days ? dayText(Math.round(value) / 86_400_000) : `${timeText(value)}${zone}`; };
};
/** Points in time in a zone a file names, with what it is off from UTC. */
export function zonedText(zone: string): (ms: number) => string {
  const utc = (ms: number) => `${timeText(ms)}+00:00`;
  if (/^(?:|utc|gmt|etc\/(?:utc|gmt)|z)$/i.test(zone)) return utc;
  let parts: Intl.DateTimeFormat;
  try { parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }); } catch { return utc; }
  // A zone's offset changes on the hour at most: asked once for each quarter of an hour.
  const offsets = new Map<number, number>(), quarter = 900_000;
  const offset = (ms: number) => {
    const key = Math.floor(ms / quarter);
    let found = offsets.get(key);
    if (found === undefined) {
      const at = Object.fromEntries(parts.formatToParts(key * quarter).map(({ type, value }) => [type, Number(value)]));
      offsets.set(key, found = Math.round((Date.UTC(at.year, at.month - 1, at.day, at.hour, at.minute, at.second) - key * quarter) / 60_000));
    }
    return found;
  };
  return (ms) => { if (!Number.isFinite(ms)) return ""; const off = offset(ms), size = Math.abs(off); return `${timeText(ms + off * 60_000)}${off < 0 ? "-" : "+"}${two(Math.floor(size / 60))}:${two(size % 60)}`; };
}
/** Milliseconds between 1 January 1970 and the first day of SPSS (14 October 1582) and of Stata (1 January 1960). */
export const SPSS_START = -12_219_379_200_000, STATA_START = -315_619_200_000;
/** A whole number without the ".0" and the exponent a table would not have. */
export const numberText = (value: number): string => Number.isInteger(value) && Math.abs(value) < 1e21 ? BigInt(value).toString() : String(value);

/** Texts in letters a file does not name: UTF-8 where they are that, else those of `other`. */
export function looseText(other: (bytes: Uint8Array) => string): (bytes: Uint8Array) => string {
  const strict = new TextDecoder("utf-8", { fatal: true });
  return (bytes) => {
    if (bytes.length < 48) { let text = "", at = 0; for (; at < bytes.length && bytes[at] < 128; at++) text += String.fromCharCode(bytes[at]); if (at === bytes.length) return text; }
    try { return strict.decode(bytes); } catch { return other(bytes); }
  };
}
